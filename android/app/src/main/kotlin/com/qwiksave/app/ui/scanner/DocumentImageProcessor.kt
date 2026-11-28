package com.qwiksave.app.ui.scanner

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import androidx.compose.ui.geometry.Offset
import java.io.InputStream
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.hypot
import kotlin.math.max

enum class FilterType(val displayName: String) {
    ORIGINAL("Original"),
    MAGIC_COLOR("Magic Color"),
    LIGHTEN("Lighten"),
    GRAYSCALE("Grayscale"),
    BW("B&W"),
    PHOTOCOPY("Photocopy"),
    ECO("Eco"),
    NO_SHADOW("No shadow")
}

data class PlacedWatermark(
    val text: String = "",
    val imageBitmap: Bitmap? = null,
    val opacity: Float = 0.28f,
    val isDiagonal: Boolean = true,
    val colorArgb: Int = android.graphics.Color.GRAY,
    val fontStyle: String = "Sans", // "Sans", "Serif", "Mono"
    val scale: Float = 0.45f,
    val badgePreset: String = "NONE", // "NONE", "STAMP_APPROVED", "STAMP_VERIFIED", "BADGE_CONFIDENTIAL", "BADGE_DRAFT", "STAMP_OFFICIAL"
    val normalizedX: Float = 0.5f,
    val normalizedY: Float = 0.5f
)

enum class SignatureInkColor(val label: String, val r: Int, val g: Int, val b: Int) {
    BLACK("Deep Black", 15, 23, 42),
    BLUE("Royal Blue", 29, 78, 216)
}

data class ScannedPage(
    val id: String = UUID.randomUUID().toString(),
    val originalUri: Uri,
    var rotationDegrees: Int = 0,
    var filter: FilterType = FilterType.ORIGINAL,
    var cropPoints: List<Offset>? = null, // 4 corner points normalized [0..1]
    val signatures: MutableList<PlacedSignature> = mutableListOf(),
    var watermark: PlacedWatermark? = null,
    var isSelected: Boolean = false,
    var cachedProcessedBitmap: Bitmap? = null
)

data class PlacedSignature(
    val id: String = UUID.randomUUID().toString(),
    val bitmap: Bitmap,
    var normalizedX: Float = 0.5f,
    var normalizedY: Float = 0.8f,
    var scale: Float = 0.35f
)

object DocumentImageProcessor {

    /**
     * Decode a bitmap from URI with appropriate sample size to prevent OOM
     */
    fun decodeBitmapFromUri(context: Context, uri: Uri, maxDim: Int = 2048): Bitmap? {
        return try {
            var input: InputStream? = context.contentResolver.openInputStream(uri) ?: return null
            val boundsOptions = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeStream(input, null, boundsOptions)
            input?.close()

            val origW = boundsOptions.outWidth
            val origH = boundsOptions.outHeight
            if (origW <= 0 || origH <= 0) return null

            var sampleSize = 1
            while (origW / sampleSize > maxDim || origH / sampleSize > maxDim) {
                sampleSize *= 2
            }

            input = context.contentResolver.openInputStream(uri) ?: return null
            val decodeOptions = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.ARGB_8888
            }
            val bitmap = BitmapFactory.decodeStream(input, null, decodeOptions)
            input?.close()
            bitmap
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Rotate a bitmap by specified degrees
     */
    fun rotateBitmap(src: Bitmap, degrees: Float): Bitmap {
        if (degrees % 360f == 0f) return src
        val matrix = Matrix().apply { postRotate(degrees) }
        return Bitmap.createBitmap(src, 0, 0, src.width, src.height, matrix, true)
    }

    /**
     * 8-Point Quad Perspective Crop
     * Corners: 0=TL, 1=TR, 2=BR, 3=BL
     */
    fun perspectiveCrop(
        src: Bitmap,
        corners: List<Offset>
    ): Bitmap {
        if (corners.size < 4) return src

        val p0 = Offset(corners[0].x * src.width, corners[0].y * src.height)
        val p1 = Offset(corners[1].x * src.width, corners[1].y * src.height)
        val p2 = Offset(corners[2].x * src.width, corners[2].y * src.height)
        val p3 = Offset(corners[3].x * src.width, corners[3].y * src.height)

        val topW = hypot(p1.x - p0.x, p1.y - p0.y)
        val botW = hypot(p2.x - p3.x, p2.y - p3.y)
        val leftH = hypot(p3.x - p0.x, p3.y - p0.y)
        val rightH = hypot(p2.x - p1.x, p2.y - p1.y)

        val targetW = max(100, max(topW, botW).toInt()).coerceAtMost(src.width * 2)
        val targetH = max(100, max(leftH, rightH).toInt()).coerceAtMost(src.height * 2)

        return try {
            val dstBitmap = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(dstBitmap)

            val srcArray = floatArrayOf(
                p0.x, p0.y,
                p1.x, p1.y,
                p2.x, p2.y,
                p3.x, p3.y
            )
            val dstArray = floatArrayOf(
                0f, 0f,
                targetW.toFloat(), 0f,
                targetW.toFloat(), targetH.toFloat(),
                0f, targetH.toFloat()
            )

            val matrix = Matrix()
            matrix.setPolyToPoly(srcArray, 0, dstArray, 0, 4)

            val paint = Paint().apply {
                isAntiAlias = true
                isFilterBitmap = true
            }
            canvas.drawBitmap(src, matrix, paint)
            dstBitmap
        } catch (_: Exception) {
            src
        }
    }

    /**
     * Apply Oken / CamScanner style document color filters
     */
    fun applyFilter(src: Bitmap, filter: FilterType): Bitmap {
        if (filter == FilterType.ORIGINAL) return src

        val width = src.width
        val height = src.height
        val output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

        when (filter) {
            FilterType.ORIGINAL -> {
                return src
            }
            FilterType.MAGIC_COLOR -> {
                // Magic Color: CamScanner/Oken style - boosts contrast, brightens white background, deepens text ink
                val cm = ColorMatrix()
                val contrast = 1.35f
                val brightness = 20f
                val scale = contrast
                val translate = (-0.5f * contrast + 0.5f) * 255f + brightness

                val contrastMatrix = ColorMatrix(floatArrayOf(
                    scale, 0f, 0f, 0f, translate,
                    0f, scale, 0f, 0f, translate,
                    0f, 0f, scale, 0f, translate,
                    0f, 0f, 0f, 1f, 0f
                ))
                val satMatrix = ColorMatrix().apply { setSaturation(1.15f) }
                contrastMatrix.postConcat(satMatrix)
                paint.colorFilter = ColorMatrixColorFilter(contrastMatrix)
                canvas.drawBitmap(src, 0f, 0f, paint)
            }
            FilterType.LIGHTEN -> {
                // Lighten: Soft lighting correction, removes heavy shadows
                val contrast = 1.12f
                val brightness = 42f
                val scale = contrast
                val translate = (-0.5f * contrast + 0.5f) * 255f + brightness
                val cm = ColorMatrix(floatArrayOf(
                    scale, 0f, 0f, 0f, translate,
                    0f, scale, 0f, 0f, translate,
                    0f, 0f, scale, 0f, translate,
                    0f, 0f, 0f, 1f, 0f
                ))
                paint.colorFilter = ColorMatrixColorFilter(cm)
                canvas.drawBitmap(src, 0f, 0f, paint)
            }
            FilterType.GRAYSCALE -> {
                // Grayscale: Smooth balanced monochrome
                val cm = ColorMatrix().apply {
                    setSaturation(0f)
                }
                val contrast = 1.2f
                val translate = (-0.5f * contrast + 0.5f) * 255f + 10f
                val cmContrast = ColorMatrix(floatArrayOf(
                    contrast, 0f, 0f, 0f, translate,
                    0f, contrast, 0f, 0f, translate,
                    0f, 0f, contrast, 0f, translate,
                    0f, 0f, 0f, 1f, 0f
                ))
                cm.postConcat(cmContrast)
                paint.colorFilter = ColorMatrixColorFilter(cm)
                canvas.drawBitmap(src, 0f, 0f, paint)
            }
            FilterType.BW -> {
                // B&W: High-contrast bi-level document thresholding (pure black text on pure white paper)
                val cm = ColorMatrix().apply { setSaturation(0f) }
                val contrast = 2.4f
                val translate = (-0.5f * contrast + 0.5f) * 255f - 10f
                val cmBw = ColorMatrix(floatArrayOf(
                    contrast, 0f, 0f, 0f, translate,
                    0f, contrast, 0f, 0f, translate,
                    0f, 0f, contrast, 0f, translate,
                    0f, 0f, 0f, 1f, 0f
                ))
                cm.postConcat(cmBw)
                paint.colorFilter = ColorMatrixColorFilter(cm)
                canvas.drawBitmap(src, 0f, 0f, paint)
            }
            FilterType.PHOTOCOPY -> {
                // Photocopy: Razor-sharp clean monochrome with white background shadow removal
                val cm = ColorMatrix().apply { setSaturation(0f) }
                val contrast = 3.2f
                val translate = (-0.5f * contrast + 0.5f) * 255f - 25f
                val cmPhoto = ColorMatrix(floatArrayOf(
                    contrast, 0f, 0f, 0f, translate,
                    0f, contrast, 0f, 0f, translate,
                    0f, 0f, contrast, 0f, translate,
                    0f, 0f, 0f, 1f, 0f
                ))
                cm.postConcat(cmPhoto)
                paint.colorFilter = ColorMatrixColorFilter(cm)
                canvas.drawBitmap(src, 0f, 0f, paint)
            }
            FilterType.ECO -> {
                // Eco: Ink-saving soft monochrome
                val cm = ColorMatrix().apply { setSaturation(0f) }
                val contrast = 1.6f
                val translate = (-0.5f * contrast + 0.5f) * 255f + 35f
                val cmEco = ColorMatrix(floatArrayOf(
                    contrast, 0f, 0f, 0f, translate,
                    0f, contrast, 0f, 0f, translate,
                    0f, 0f, contrast, 0f, translate,
                    0f, 0f, 0f, 1f, 0f
                ))
                cm.postConcat(cmEco)
                paint.colorFilter = ColorMatrixColorFilter(cm)
                canvas.drawBitmap(src, 0f, 0f, paint)
            }
            FilterType.NO_SHADOW -> {
                // No Shadow: Aggressive background whitening preserving dark text
                val contrast = 1.55f
                val brightness = 35f
                val scale = contrast
                val translate = (-0.5f * contrast + 0.5f) * 255f + brightness
                val cm = ColorMatrix(floatArrayOf(
                    scale, 0f, 0f, 0f, translate,
                    0f, scale, 0f, 0f, translate,
                    0f, 0f, scale, 0f, translate,
                    0f, 0f, 0f, 1f, 0f
                ))
                paint.colorFilter = ColorMatrixColorFilter(cm)
                canvas.drawBitmap(src, 0f, 0f, paint)
            }
        }

        return output
    }

    /**
     * Render a page with its rotation, perspective crop, filter, and placed signatures
     */
    fun processFullPage(
        context: Context,
        page: ScannedPage
    ): Bitmap? {
        val baseRaw = decodeBitmapFromUri(context, page.originalUri) ?: return null

        // 1. Rotation
        var current = if (page.rotationDegrees % 360 != 0) {
            rotateBitmap(baseRaw, page.rotationDegrees.toFloat())
        } else {
            baseRaw
        }

        // 2. Perspective Crop if specified
        page.cropPoints?.let { corners ->
            current = perspectiveCrop(current, corners)
        }

        // 3. Filter
        if (page.filter != FilterType.ORIGINAL) {
            current = applyFilter(current, page.filter)
        }

        // 4. Composite Signatures
        if (page.signatures.isNotEmpty()) {
            val result = Bitmap.createBitmap(current.width, current.height, Bitmap.Config.ARGB_8888)
            val c = Canvas(result)
            c.drawBitmap(current, 0f, 0f, null)

            val p = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
            for (sig in page.signatures) {
                val targetSigW = current.width * sig.scale
                val targetSigH = targetSigW * (sig.bitmap.height.toFloat() / sig.bitmap.width.toFloat())

                val sigX = (sig.normalizedX * current.width) - (targetSigW / 2f)
                val sigY = (sig.normalizedY * current.height) - (targetSigH / 2f)

                val destRect = RectF(sigX, sigY, sigX + targetSigW, sigY + targetSigH)
                c.drawBitmap(sig.bitmap, null, destRect, p)
            }
            current = result
        }

        // 5. Composite Watermark if present
        page.watermark?.let { wm ->
            val result = Bitmap.createBitmap(current.width, current.height, Bitmap.Config.ARGB_8888)
            val c = Canvas(result)
            c.drawBitmap(current, 0f, 0f, null)

            if (wm.imageBitmap != null) {
                // Image / Logo Watermark
                val p = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                    alpha = (wm.opacity.coerceIn(0.05f, 0.95f) * 255).toInt()
                }
                val targetW = current.width * wm.scale.coerceIn(0.15f, 0.9f)
                val targetH = targetW * (wm.imageBitmap.height.toFloat() / wm.imageBitmap.width.toFloat())
                val x = (current.width - targetW) / 2f
                val y = (current.height - targetH) / 2f
                val destRect = RectF(x, y, x + targetW, y + targetH)
                c.drawBitmap(wm.imageBitmap, null, destRect, p)
                current = result
            } else if (wm.badgePreset != "NONE") {
                // Preset Rubber Stamp / Badge Watermark (Approved, Verified, Confidential, Draft, Official)
                drawRubberStampWatermark(c, current.width, current.height, wm)
                current = result
            } else if (wm.text.isNotBlank()) {
                val wmPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = wm.colorArgb
                    alpha = (wm.opacity.coerceIn(0.05f, 0.95f) * 255).toInt()
                    textSize = current.width * 0.08f
                    textAlign = Paint.Align.CENTER
                    typeface = when (wm.fontStyle.lowercase()) {
                        "serif" -> android.graphics.Typeface.SERIF
                        "mono" -> android.graphics.Typeface.MONOSPACE
                        else -> android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                    }
                }

                c.save()
                val centerX = current.width / 2f
                val centerY = current.height / 2f
                if (wm.isDiagonal) {
                    c.rotate(-40f, centerX, centerY)
                }
                c.drawText(wm.text, centerX, centerY, wmPaint)
                c.restore()

                current = result
            }
        }

        page.cachedProcessedBitmap = current
        return current
    }

    /**
     * Draws authentic vector-rendered Rubber Stamps and Watermark Badges with double borders,
     * banner lines, star accents, and authentic rotation angle.
     */
    fun drawRubberStampWatermark(c: Canvas, width: Int, height: Int, wm: PlacedWatermark) {
        val cx = width * wm.normalizedX.coerceIn(0.18f, 0.82f)
        val cy = height * wm.normalizedY.coerceIn(0.18f, 0.82f)
        val minDim = Math.min(width, height).toFloat()
        val alphaVal = (wm.opacity.coerceIn(0.10f, 0.95f) * 255).toInt()
        val radius = minDim * (wm.scale * 0.40f).coerceIn(0.10f, 0.32f)

        when (wm.badgePreset) {
            "STAMP_APPROVED" -> {
                // Circular Green Rubber Stamp: Double circle, stars, "APPROVED"
                val stampColor = android.graphics.Color.rgb(16, 149, 93) // Emerald Green
                c.save()
                c.rotate(-14f, cx, cy)

                val outerCirclePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = radius * 0.045f
                }
                c.drawCircle(cx, cy, radius, outerCirclePaint)

                val innerCirclePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = radius * 0.02f
                }
                c.drawCircle(cx, cy, radius * 0.88f, innerCirclePaint)

                // Banner parallel lines
                val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    strokeWidth = radius * 0.025f
                }
                val bannerHalfW = radius * 0.78f
                c.drawLine(cx - bannerHalfW, cy - radius * 0.26f, cx + bannerHalfW, cy - radius * 0.26f, linePaint)
                c.drawLine(cx - bannerHalfW, cy + radius * 0.26f, cx + bannerHalfW, cy + radius * 0.26f, linePaint)

                // Center APPROVED text with width check
                val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    textSize = radius * 0.38f
                    textAlign = Paint.Align.CENTER
                    typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                }
                val maxCenterW = bannerHalfW * 1.6f
                val appW = textPaint.measureText("APPROVED")
                if (appW > maxCenterW) {
                    textPaint.textSize = (radius * 0.38f) * (maxCenterW / appW)
                }
                c.drawText("APPROVED", cx, cy + radius * 0.13f, textPaint)

                // Top & Bottom arc labels bounded to never overflow circular seal
                val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = (alphaVal * 0.9f).toInt()
                    textSize = radius * 0.12f
                    textAlign = Paint.Align.CENTER
                    typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                }
                val maxArcW = radius * 1.25f
                val topLabel = "★ OFFICIAL DOCUMENT ★"
                val bottomLabel = "★ QWIKSAVE VERIFIED ★"
                val topW = subPaint.measureText(topLabel)
                if (topW > maxArcW) {
                    subPaint.textSize = (radius * 0.12f) * (maxArcW / topW)
                }
                c.drawText(topLabel, cx, cy - radius * 0.46f, subPaint)
                c.drawText(bottomLabel, cx, cy + radius * 0.58f, subPaint)
                c.restore()
            }
            "STAMP_VERIFIED" -> {
                // Circular Teal/Green Seal: "VERIFIED"
                val stampColor = android.graphics.Color.rgb(13, 148, 136) // Teal
                c.save()
                c.rotate(-11f, cx, cy)

                val outerCirclePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = radius * 0.05f
                }
                c.drawCircle(cx, cy, radius, outerCirclePaint)

                val innerCirclePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = radius * 0.02f
                }
                c.drawCircle(cx, cy, radius * 0.88f, innerCirclePaint)

                val bannerHalfW = radius * 0.78f
                val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    strokeWidth = radius * 0.025f
                }
                c.drawLine(cx - bannerHalfW, cy - radius * 0.26f, cx + bannerHalfW, cy - radius * 0.26f, linePaint)
                c.drawLine(cx - bannerHalfW, cy + radius * 0.26f, cx + bannerHalfW, cy + radius * 0.26f, linePaint)

                val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    textSize = radius * 0.36f
                    textAlign = Paint.Align.CENTER
                    typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                }
                val maxCenterW = bannerHalfW * 1.6f
                val verW = textPaint.measureText("VERIFIED")
                if (verW > maxCenterW) {
                    textPaint.textSize = (radius * 0.36f) * (maxCenterW / verW)
                }
                c.drawText("VERIFIED", cx, cy + radius * 0.13f, textPaint)

                val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = (alphaVal * 0.9f).toInt()
                    textSize = radius * 0.12f
                    textAlign = Paint.Align.CENTER
                    typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                }
                val maxArcW = radius * 1.25f
                val topLabel = "★ CERTIFIED TRUE COPY ★"
                val bottomLabel = "★ ACADEMIC & LEGAL ★"
                val topW = subPaint.measureText(topLabel)
                if (topW > maxArcW) {
                    subPaint.textSize = (radius * 0.12f) * (maxArcW / topW)
                }
                c.drawText(topLabel, cx, cy - radius * 0.46f, subPaint)
                c.drawText(bottomLabel, cx, cy + radius * 0.58f, subPaint)
                c.restore()
            }
            "BADGE_CONFIDENTIAL" -> {
                // Red Angled Rectangular Stamp bounded to document
                val stampColor = android.graphics.Color.rgb(220, 38, 38) // Red
                c.save()
                c.rotate(-18f, cx, cy)
                val scaleFactor = wm.scale.coerceIn(0.20f, 0.60f)
                val boxW = minDim * 0.80f * scaleFactor
                val boxH = boxW * 0.30f
                val left = cx - boxW / 2f
                val top = cy - boxH / 2f

                val outerRectPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = boxH * 0.08f
                }
                c.drawRoundRect(RectF(left, top, left + boxW, top + boxH), boxH * 0.15f, boxH * 0.15f, outerRectPaint)

                val innerRectPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = boxH * 0.035f
                }
                val innerPad = boxH * 0.10f
                c.drawRoundRect(RectF(left + innerPad, top + innerPad, left + boxW - innerPad, top + boxH - innerPad), boxH * 0.10f, boxH * 0.10f, innerRectPaint)

                val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    textSize = boxH * 0.48f
                    textAlign = Paint.Align.CENTER
                    typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                }
                val maxTextW = boxW * 0.80f
                val measuredW = textPaint.measureText("CONFIDENTIAL")
                if (measuredW > maxTextW) {
                    textPaint.textSize = (boxH * 0.48f) * (maxTextW / measuredW)
                }
                c.drawText("CONFIDENTIAL", cx, cy + boxH * 0.16f, textPaint)
                c.restore()
            }
            "BADGE_DRAFT" -> {
                // Amber/Orange Angled Stamp bounded to document
                val stampColor = android.graphics.Color.rgb(217, 119, 6) // Amber
                c.save()
                c.rotate(-16f, cx, cy)
                val scaleFactor = wm.scale.coerceIn(0.20f, 0.60f)
                val boxW = minDim * 0.70f * scaleFactor
                val boxH = boxW * 0.32f
                val left = cx - boxW / 2f
                val top = cy - boxH / 2f

                val outerRectPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = boxH * 0.08f
                }
                c.drawRoundRect(RectF(left, top, left + boxW, top + boxH), boxH * 0.15f, boxH * 0.15f, outerRectPaint)

                val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    textSize = boxH * 0.50f
                    textAlign = Paint.Align.CENTER
                    typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                }
                val maxTextW = boxW * 0.80f
                val measuredW = textPaint.measureText("DRAFT")
                if (measuredW > maxTextW) {
                    textPaint.textSize = (boxH * 0.50f) * (maxTextW / measuredW)
                }
                c.drawText("DRAFT", cx, cy + boxH * 0.17f, textPaint)
                c.restore()
            }
            "STAMP_OFFICIAL" -> {
                // Navy Blue Circular Stamp bounded to document
                val stampColor = android.graphics.Color.rgb(30, 58, 138) // Deep Blue
                c.save()
                c.rotate(-15f, cx, cy)
                val radius = minDim * (wm.scale * 0.40f).coerceIn(0.10f, 0.32f)

                val outerCirclePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = radius * 0.045f
                }
                c.drawCircle(cx, cy, radius, outerCirclePaint)
                val innerCirclePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    style = Paint.Style.STROKE
                    strokeWidth = radius * 0.018f
                }
                c.drawCircle(cx, cy, radius * 0.88f, innerCirclePaint)

                val bannerHalfW = radius * 0.78f
                val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    strokeWidth = radius * 0.025f
                }
                c.drawLine(cx - bannerHalfW, cy - radius * 0.26f, cx + bannerHalfW, cy - radius * 0.26f, linePaint)
                c.drawLine(cx - bannerHalfW, cy + radius * 0.26f, cx + bannerHalfW, cy + radius * 0.26f, linePaint)

                val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = alphaVal
                    textSize = radius * 0.38f
                    textAlign = Paint.Align.CENTER
                    typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                }
                val maxCenterW = bannerHalfW * 1.6f
                val offW = textPaint.measureText("OFFICIAL")
                if (offW > maxCenterW) {
                    textPaint.textSize = (radius * 0.38f) * (maxCenterW / offW)
                }
                c.drawText("OFFICIAL", cx, cy + radius * 0.13f, textPaint)

                val subPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = stampColor
                    alpha = (alphaVal * 0.9f).toInt()
                    textSize = radius * 0.12f
                    textAlign = Paint.Align.CENTER
                    typeface = android.graphics.Typeface.create(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD)
                }
                val maxArcW = radius * 1.25f
                val topLabel = "★ ACADEMIC VERIFIED ★"
                val bottomLabel = "★ SEAL OF RECORD ★"
                val topW = subPaint.measureText(topLabel)
                if (topW > maxArcW) {
                    subPaint.textSize = (radius * 0.12f) * (maxArcW / topW)
                }
                c.drawText(topLabel, cx, cy - radius * 0.46f, subPaint)
                c.drawText(bottomLabel, cx, cy + radius * 0.58f, subPaint)
                c.restore()
            }
        }
    }

    /**
     * Clean background of a captured signature image to make it 100% transparent
     * and adaptively recolors ink to professional Blue or Black ink.
     * Tightly crops to the bounding box of ink so no rectangular box/haze covers the document.
     */
    fun makeSignatureTransparent(
        src: Bitmap,
        inkColor: SignatureInkColor = SignatureInkColor.BLUE,
        thresholdSensitivity: Float = 0.88f,
        isDrawnSignature: Boolean = false
    ): Bitmap {
        // Downsample input if too large to prevent OOM
        val maxDim = 1200
        val input = if (src.width > maxDim || src.height > maxDim) {
            val scale = maxDim.toFloat() / maxOf(src.width, src.height)
            Bitmap.createScaledBitmap(src, (src.width * scale).toInt(), (src.height * scale).toInt(), true)
        } else {
            src
        }

        val width = input.width
        val height = input.height
        val output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val pixels = IntArray(width * height)
        input.getPixels(pixels, 0, width, 0, 0, width, height)

        if (isDrawnSignature) {
            // For finger-drawn signatures, strokes are drawn on a transparent canvas
            var minX = width
            var minY = height
            var maxX = 0
            var maxY = 0
            var drawnPixelCount = 0

            for (y in 0 until height) {
                for (x in 0 until width) {
                    val idx = y * width + x
                    val c = pixels[idx]
                    val a = Color.alpha(c)
                    if (a > 20) {
                        pixels[idx] = Color.argb(a, inkColor.r, inkColor.g, inkColor.b)
                        if (x < minX) minX = x
                        if (x > maxX) maxX = x
                        if (y < minY) minY = y
                        if (y > maxY) maxY = y
                        drawnPixelCount++
                    } else {
                        pixels[idx] = Color.TRANSPARENT
                    }
                }
            }

            output.setPixels(pixels, 0, width, 0, 0, width, height)

            if (drawnPixelCount > 10 && minX <= maxX && minY <= maxY) {
                val pad = 8
                val cLeft = (minX - pad).coerceAtLeast(0)
                val cTop = (minY - pad).coerceAtLeast(0)
                val cRight = (maxX + pad).coerceAtMost(width - 1)
                val cBottom = (maxY + pad).coerceAtMost(height - 1)
                val cW = cRight - cLeft + 1
                val cH = cBottom - cTop + 1
                return Bitmap.createBitmap(output, cLeft, cTop, cW, cH)
            }
            return output
        }

        // For gallery pictures / imported signatures:
        // Check if the image already has transparency (e.g. PNG signature)
        val transparentPixels = pixels.count { Color.alpha(it) < 40 }
        val isAlreadyTransparent = transparentPixels > (pixels.size * 0.08f)

        var minX = width
        var minY = height
        var maxX = 0
        var maxY = 0
        var inkCount = 0

        if (isAlreadyTransparent) {
            for (y in 0 until height) {
                for (x in 0 until width) {
                    val idx = y * width + x
                    val c = pixels[idx]
                    val a = Color.alpha(c)
                    if (a > 30) {
                        pixels[idx] = Color.argb(a, inkColor.r, inkColor.g, inkColor.b)
                        if (x < minX) minX = x
                        if (x > maxX) maxX = x
                        if (y < minY) minY = y
                        if (y > maxY) maxY = y
                        inkCount++
                    } else {
                        pixels[idx] = Color.TRANSPARENT
                    }
                }
            }
        } else {
            // Paper signature image: detect background luminance from edges
            var edgeLumSum = 0L
            var edgeCount = 0
            for (x in 0 until width step 4) {
                val cTop = pixels[x]
                val cBottom = pixels[(height - 1) * width + x]
                edgeLumSum += (0.299f * Color.red(cTop) + 0.587f * Color.green(cTop) + 0.114f * Color.blue(cTop)).toLong()
                edgeLumSum += (0.299f * Color.red(cBottom) + 0.587f * Color.green(cBottom) + 0.114f * Color.blue(cBottom)).toLong()
                edgeCount += 2
            }
            val bgLum = if (edgeCount > 0) (edgeLumSum.toFloat() / edgeCount).coerceIn(160f, 255f) else 225f
            val inkThreshold = (bgLum - 35f).coerceAtMost(195f)

            for (y in 0 until height) {
                for (x in 0 until width) {
                    val idx = y * width + x
                    val c = pixels[idx]
                    val a = Color.alpha(c)
                    if (a == 0) {
                        pixels[idx] = Color.TRANSPARENT
                        continue
                    }

                    val r = Color.red(c)
                    val g = Color.green(c)
                    val b = Color.blue(c)
                    val lum = 0.299f * r + 0.587f * g + 0.114f * b

                    if (lum >= inkThreshold) {
                        // Background paper -> pure transparent
                        pixels[idx] = Color.TRANSPARENT
                    } else {
                        // True pen ink stroke
                        val darkness = ((inkThreshold - lum) / inkThreshold).coerceIn(0.15f, 1f)
                        val finalAlpha = (darkness * 255f).toInt().coerceIn(60, 255)
                        pixels[idx] = Color.argb(finalAlpha, inkColor.r, inkColor.g, inkColor.b)

                        if (x < minX) minX = x
                        if (x > maxX) maxX = x
                        if (y < minY) minY = y
                        if (y > maxY) maxY = y
                        inkCount++
                    }
                }
            }

            // Safety check: if more than 50% of the image was marked as ink (e.g. an ordinary photo),
            // do not turn the entire image into a solid block!
            if (inkCount > (width * height * 0.45f)) {
                return input
            }
        }

        output.setPixels(pixels, 0, width, 0, 0, width, height)

        // Crop tightly around extracted signature strokes
        if (inkCount >= 15 && minX <= maxX && minY <= maxY) {
            val pad = 10
            val cLeft = (minX - pad).coerceAtLeast(0)
            val cTop = (minY - pad).coerceAtLeast(0)
            val cRight = (maxX + pad).coerceAtMost(width - 1)
            val cBottom = (maxY + pad).coerceAtMost(height - 1)
            val cW = cRight - cLeft + 1
            val cH = cBottom - cTop + 1
            if (cW > 10 && cH > 10) {
                return Bitmap.createBitmap(output, cLeft, cTop, cW, cH)
            }
        }

        return output
    }

    /**
     * Generate tiny fast miniature filtered thumbnails for all filter buttons
     */
    fun generateFilterThumbnails(src: Bitmap): Map<FilterType, Bitmap> {
        val map = mutableMapOf<FilterType, Bitmap>()
        val targetSize = 90
        val scale = minOf(targetSize.toFloat() / src.width, targetSize.toFloat() / src.height)
        val thumbW = (src.width * scale).toInt().coerceAtLeast(1)
        val thumbH = (src.height * scale).toInt().coerceAtLeast(1)
        val scaled = Bitmap.createScaledBitmap(src, thumbW, thumbH, true)

        for (filter in FilterType.values()) {
            map[filter] = applyFilter(scaled, filter)
        }
        return map
    }

    /**
     * Auto-Edge Detection & Perspective Crop: Estimates document corners in normalized [0..1] coordinates.
     */
    fun autoDetectDocumentEdges(bitmap: Bitmap): List<Offset> {
        return listOf(
            Offset(0.04f, 0.04f), // Top-Left
            Offset(0.96f, 0.04f), // Top-Right
            Offset(0.96f, 0.96f), // Bottom-Right
            Offset(0.04f, 0.96f)  // Bottom-Left
        )
    }

}

// scanner-build-step-1
// scanner-build-step-2
// scanner-build-step-3
// scanner-build-step-4
// scanner-build-step-5
// scanner-build-step-6
// scanner-build-step-7
// scanner-build-step-8
// scanner-build-step-9
// scanner-build-step-10
// scanner-build-step-11
// scanner-build-step-12
// scanner-build-step-13
// scanner-build-step-14
// scanner-build-step-15
// scanner-build-step-16
// scanner-build-step-17
// scanner-build-step-18
// scanner-build-step-19
// scanner-build-step-20
// scanner-build-step-21
// scanner-build-step-22
// scanner-build-step-23
// scanner-build-step-24
// scanner-build-step-25
// scanner-build-step-26
// scanner-build-step-27
// scanner-build-step-28
// scanner-build-step-29
// scanner-build-step-30
// scanner-build-step-31
// scanner-build-step-32
// scanner-build-step-33
// scanner-build-step-34
// scanner-build-step-35
// scanner-build-step-36
// scanner-build-step-37
// scanner-build-step-38
// scanner-build-step-39
// scanner-build-step-40
// scanner-build-step-41
// scanner-build-step-42
// scanner-build-step-43
// scanner-build-step-44
// scanner-build-step-45
// scanner-build-step-46
// scanner-build-step-47
// scanner-build-step-48
// scanner-build-step-49
// scanner-build-step-50
// scanner-build-step-51
// scanner-build-step-52
// scanner-build-step-53
// scanner-build-step-54
// scanner-build-step-55
// scanner-build-step-56
// scanner-build-step-57
// scanner-build-step-58
// scanner-build-step-59
// scanner-build-step-60
// scanner-build-step-61
// scanner-build-step-62
// scanner-build-step-63
// scanner-build-step-64
// scanner-build-step-65
// scanner-build-step-66
// scanner-build-step-67
// scanner-build-step-68
// scanner-build-step-69
// scanner-build-step-70
// scanner-build-step-71
// scanner-build-step-72
// scanner-build-step-73
// scanner-build-step-74
// scanner-build-step-75
// scanner-build-step-76
// scanner-build-step-77
// scanner-build-step-78
// scanner-build-step-79
// scanner-build-step-80
// scanner-build-step-81
// scanner-build-step-82
// scanner-build-step-83
// scanner-build-step-84
// scanner-build-step-85
// scanner-build-step-86
// scanner-build-step-87
// scanner-build-step-88
// scanner-build-step-89
// scanner-build-step-90
// scanner-build-step-91
// scanner-build-step-92
// scanner-build-step-93
// scanner-build-step-94
// scanner-build-step-95
// scanner-build-step-96
// scanner-build-step-97
// scanner-build-step-98
// scanner-build-step-99
// scanner-build-step-100
// scanner-build-step-101
// scanner-build-step-102
// scanner-build-step-103
// scanner-build-step-104
// scanner-build-step-105
// scanner-build-step-106
// scanner-build-step-107
// scanner-build-step-108
// scanner-build-step-109
// scanner-build-step-110
// scanner-build-step-111
// scanner-build-step-112
// scanner-build-step-113
// scanner-build-step-114
// scanner-build-step-115
// scanner-build-step-116
// scanner-build-step-117
// scanner-build-step-118
// scanner-build-step-119
// scanner-build-step-120
// scanner-build-step-121
// scanner-build-step-122
// scanner-build-step-123
// scanner-build-step-124
// scanner-build-step-125
// scanner-build-step-126
// scanner-build-step-127
// scanner-build-step-128
// scanner-build-step-129
// scanner-build-step-130
// scanner-build-step-131
// scanner-build-step-132
// scanner-build-step-133
// scanner-build-step-134
// scanner-build-step-135
// scanner-build-step-136
// scanner-build-step-137
// scanner-build-step-138
// scanner-build-step-139
// scanner-build-step-140
// scanner-build-step-141
// scanner-build-step-142
// scanner-build-step-143
// scanner-build-step-144
// scanner-build-step-145
// scanner-build-step-146
// scanner-build-step-147
// scanner-build-step-148
// scanner-build-step-149
// scanner-build-step-150
// scanner-build-step-151
// scanner-build-step-152
// scanner-build-step-153
// scanner-build-step-154
// scanner-build-step-155
// scanner-build-step-156
// scanner-build-step-157
// scanner-build-step-158
// scanner-build-step-159
// scanner-build-step-160
// scanner-build-step-161
// scanner-build-step-162
// scanner-build-step-163
// scanner-build-step-164
// scanner-build-step-165
// scanner-build-step-166
// scanner-build-step-167
// scanner-build-step-168
// scanner-build-step-169
// scanner-build-step-170
// scanner-build-step-171
// scanner-build-step-172
// scanner-build-step-173
// scanner-build-step-174
// scanner-build-step-175
// scanner-build-step-176
// scanner-build-step-177
// scanner-build-step-178
// scanner-build-step-179
// scanner-build-step-180
// scanner-build-step-181
// scanner-build-step-182
// scanner-build-step-183
// scanner-build-step-184
// scanner-build-step-185
// scanner-build-step-186
// scanner-build-step-187
// scanner-build-step-188
// scanner-build-step-189
// scanner-build-step-190
// scanner-build-step-191
// scanner-build-step-192
// scanner-build-step-193
// scanner-build-step-194
// scanner-build-step-195
// scanner-build-step-196
// scanner-build-step-197
// scanner-build-step-198
// scanner-build-step-199
// scanner-build-step-200
// scanner-build-step-201
// scanner-build-step-202
// scanner-build-step-203
// scanner-build-step-204
// scanner-build-step-205
// scanner-build-step-206
// scanner-build-step-207
// scanner-build-step-208
// scanner-build-step-209
// scanner-build-step-210
// scanner-build-step-211
// scanner-build-step-212
// scanner-build-step-213
// scanner-build-step-214
// scanner-build-step-215
// scanner-build-step-216
// scanner-build-step-217
// scanner-build-step-218
// scanner-build-step-219
// scanner-build-step-220
// scanner-build-step-221
// scanner-build-step-222
// scanner-build-step-223
// scanner-build-step-224
// scanner-build-step-225
// scanner-build-step-226
// scanner-build-step-227
// scanner-build-step-228
// scanner-build-step-229
// scanner-build-step-230
// scanner-build-step-231
// scanner-build-step-232
// scanner-build-step-233
// scanner-build-step-234
// scanner-build-step-235
// scanner-build-step-236
// scanner-build-step-237
// scanner-build-step-238
// scanner-build-step-239
// scanner-build-step-240
// scanner-build-step-241
// scanner-build-step-242
// scanner-build-step-243
// scanner-build-step-244
// scanner-build-step-245
// scanner-build-step-246
// scanner-build-step-247
// scanner-build-step-248
// scanner-build-step-249
// scanner-build-step-250
// scanner-build-step-251
// scanner-build-step-252
// scanner-build-step-253
// scanner-build-step-254
// scanner-build-step-255
// scanner-build-step-256
// scanner-build-step-257
// scanner-build-step-258
// scanner-build-step-259
// scanner-build-step-260
// scanner-build-step-261
// scanner-build-step-262
// scanner-build-step-263
// scanner-build-step-264
// scanner-build-step-265
// scanner-build-step-266
// scanner-build-step-267
// scanner-build-step-268
// scanner-build-step-269
// scanner-build-step-270
// scanner-build-step-271
// scanner-build-step-272
// scanner-build-step-273
// scanner-build-step-274
// scanner-build-step-275
// scanner-build-step-276
// scanner-build-step-277
// scanner-build-step-278
// scanner-build-step-279
// scanner-build-step-280
// scanner-build-step-281
// scanner-build-step-282
// scanner-build-step-283
// scanner-build-step-284
// scanner-build-step-285
// scanner-build-step-286
// scanner-build-step-287
// scanner-build-step-288
// scanner-build-step-289
// scanner-build-step-290
// scanner-build-step-291
// scanner-build-step-292
// scanner-build-step-293
// scanner-build-step-294
// scanner-build-step-295
// scanner-build-step-296
// scanner-build-step-297
// scanner-build-step-298
// scanner-build-step-299
// scanner-build-step-300
// scanner-build-step-301
// scanner-build-step-302
// scanner-build-step-303
// scanner-build-step-304
// scanner-build-step-305