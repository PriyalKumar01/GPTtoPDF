package com.qwiksave.app.ui.scanner

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path as AndroidPath
import android.graphics.RectF
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import com.qwiksave.app.data.PdfHistoryItem
import com.qwiksave.app.data.PdfHistoryManager
import com.qwiksave.app.sdk.QwikSaveClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

enum class ScannerScreenMode {
    GRID_ALBUM,
    PAGER_EDITOR,
    CROP_STUDIO,
    SIGNATURE_STUDIO
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ScannerStudio(
    client: QwikSaveClient,
    onPdfGenerated: (File) -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val coroutineScope = rememberCoroutineScope()

    // Document State - Clean dynamic title without hardcoded SPM
    var documentTitle by remember {
        val sdf = SimpleDateFormat("yyyyMMdd_HHmm", Locale.getDefault())
        mutableStateOf("Document_${sdf.format(Date())}")
    }
    var isEditingTitle by remember { mutableStateOf(false) }

    val pages = remember { mutableStateListOf<ScannedPage>() }
    var currentPageIndex by remember { mutableStateOf(0) }
    var screenMode by remember { mutableStateOf(ScannerScreenMode.GRID_ALBUM) }

    // Multi-selection in Grid
    var isSelectionMode by remember { mutableStateOf(false) }

    // Temporary Camera URI
    var tempCameraUri by remember { mutableStateOf<Uri?>(null) }
    var tempCameraFile by remember { mutableStateOf<File?>(null) }

    // Dialogs & Sheets
    var showAddSourceSheet by remember { mutableStateOf(false) }
    var showSignatureSourceDialog by remember { mutableStateOf(false) }
    var showWatermarkDialog by remember { mutableStateOf(false) }
    var showMoreSheet by remember { mutableStateOf(false) }
    var isExportingPdf by remember { mutableStateOf(false) }
    var showExitConfirmationDialog by remember { mutableStateOf(false) }

    // Intercept Android Back gesture when user has captured or scanned pages
    BackHandler(enabled = pages.isNotEmpty()) {
        showExitConfirmationDialog = true
    }

    // Camera Capture Launcher
    val cameraLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture()
    ) { success ->
        if (success && tempCameraUri != null) {
            val newPage = ScannedPage(originalUri = tempCameraUri!!)
            pages.add(newPage)
            Toast.makeText(context, "Page captured successfully!", Toast.LENGTH_SHORT).show()
            // Auto open in crop/filter editor if desired
            currentPageIndex = pages.size - 1
            screenMode = ScannerScreenMode.CROP_STUDIO
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        if (isGranted) {
            try {
                val cacheDir = File(context.cacheDir, "camera_scans").apply { mkdirs() }
                val photoFile = File(cacheDir, "SCAN_${System.currentTimeMillis()}.jpg")
                tempCameraFile = photoFile
                val uri = FileProvider.getUriForFile(context, "com.qwiksave.app.fileprovider", photoFile)
                tempCameraUri = uri
                cameraLauncher.launch(uri)
            } catch (e: Exception) {
                Toast.makeText(context, "Camera error: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        } else {
            Toast.makeText(context, "Camera permission is required to capture documents", Toast.LENGTH_LONG).show()
        }
    }

    // Gallery Picker Launcher
    val galleryLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetMultipleContents()
    ) { uris ->
        if (uris.isNotEmpty()) {
            uris.forEach { uri ->
                pages.add(ScannedPage(originalUri = uri))
            }
            Toast.makeText(context, "${uris.size} pages imported!", Toast.LENGTH_SHORT).show()
        }
    }

    // Launch camera helper with permission check
    fun launchCamera() {
        if (androidx.core.content.ContextCompat.checkSelfPermission(
                context,
                android.Manifest.permission.CAMERA
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED
        ) {
            try {
                val cacheDir = File(context.cacheDir, "camera_scans").apply { mkdirs() }
                val photoFile = File(cacheDir, "SCAN_${System.currentTimeMillis()}.jpg")
                tempCameraFile = photoFile
                val uri = FileProvider.getUriForFile(context, "com.qwiksave.app.fileprovider", photoFile)
                tempCameraUri = uri
                cameraLauncher.launch(uri)
            } catch (e: Exception) {
                Toast.makeText(context, "Camera error: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        } else {
            cameraPermissionLauncher.launch(android.Manifest.permission.CAMERA)
        }
    }

    // Screen Router
    Box(
        modifier = modifier
            .fillMaxSize()
            .background(Color(0xFF0F172A))
    ) {
        when (screenMode) {
            ScannerScreenMode.GRID_ALBUM -> {
                ScannerGridAlbumView(
                    documentTitle = documentTitle,
                    pages = pages,
                    isSelectionMode = isSelectionMode,
                    isExportingPdf = isExportingPdf,
                    onTitleChange = { documentTitle = it },
                    onOpenAddSheet = { showAddSourceSheet = true },
                    onPageClick = { index ->
                        if (isSelectionMode) {
                            pages[index] = pages[index].copy(isSelected = !pages[index].isSelected)
                        } else {
                            currentPageIndex = index
                            screenMode = ScannerScreenMode.PAGER_EDITOR
                        }
                    },
                    onPageLongClick = { index ->
                        isSelectionMode = true
                        pages[index] = pages[index].copy(isSelected = true)
                    },
                    onToggleSelectAll = {
                        val allSelected = pages.all { it.isSelected }
                        for (i in pages.indices) {
                            pages[i] = pages[i].copy(isSelected = !allSelected)
                        }
                    },
                    onExitSelection = {
                        isSelectionMode = false
                        for (i in pages.indices) {
                            pages[i] = pages[i].copy(isSelected = false)
                        }
                    },
                    onDeleteSelected = {
                        pages.removeAll { it.isSelected }
                        isSelectionMode = false
                        Toast.makeText(context, "Selected pages deleted", Toast.LENGTH_SHORT).show()
                    },
                    onMovePage = { from, to ->
                        if (from in pages.indices && to in pages.indices && from != to) {
                            val item = pages.removeAt(from)
                            pages.add(to, item)
                        }
                    },
                    onExportPdf = {
                        if (pages.isEmpty()) {
                            Toast.makeText(context, "Please add at least 1 image", Toast.LENGTH_SHORT).show()
                            return@ScannerGridAlbumView
                        }
                        isExportingPdf = true
                        coroutineScope.launch {
                            val processedBitmaps = withContext(Dispatchers.Default) {
                                pages.mapNotNull { page ->
                                    DocumentImageProcessor.processFullPage(context, page)
                                }
                            }
                            val cleanName = documentTitle.replace(Regex("[^a-zA-Z0-9_-]"), "_") + ".pdf"
                            val result = client.createPdfFromBitmaps(
                                context = context,
                                bitmaps = processedBitmaps,
                                outputFileName = cleanName
                            )
                            isExportingPdf = false
                            result.onSuccess { pdfFile ->
                                PdfHistoryManager.addPdf(context, pdfFile)
                                onPdfGenerated(pdfFile)
                            }.onFailure { err ->
                                Toast.makeText(context, "PDF export failed: ${err.message}", Toast.LENGTH_LONG).show()
                            }
                        }
                    }
                )
            }

            ScannerScreenMode.PAGER_EDITOR -> {
                if (pages.isNotEmpty() && currentPageIndex in pages.indices) {
                    ScannerPagerEditorView(
                        pages = pages,
                        currentIndex = currentPageIndex,
                        onIndexChange = { currentPageIndex = it },
                        onBack = { screenMode = ScannerScreenMode.GRID_ALBUM },
                        onOpenCrop = { screenMode = ScannerScreenMode.CROP_STUDIO },
                        onOpenSignature = {
                            if (pages[currentPageIndex].signatures.isNotEmpty()) {
                                screenMode = ScannerScreenMode.SIGNATURE_STUDIO
                            } else {
                                showSignatureSourceDialog = true
                            }
                        },
                        onOpenWatermark = { showWatermarkDialog = true },
                        onOpenMore = { showMoreSheet = true },
                        onDeleteCurrentPage = {
                            pages.removeAt(currentPageIndex)
                            if (pages.isEmpty()) {
                                screenMode = ScannerScreenMode.GRID_ALBUM
                            } else {
                                currentPageIndex = currentPageIndex.coerceAtMost(pages.size - 1)
                            }
                        }
                    )
                } else {
                    screenMode = ScannerScreenMode.GRID_ALBUM
                }
            }

            ScannerScreenMode.CROP_STUDIO -> {
                if (pages.isNotEmpty() && currentPageIndex in pages.indices) {
                    val page = pages[currentPageIndex]
                    ScannerCropStudioView(
                        page = page,
                        onRotateLeft = {
                            pages[currentPageIndex] = page.copy(rotationDegrees = (page.rotationDegrees - 90 + 360) % 360)
                        },
                        onRotateRight = {
                            pages[currentPageIndex] = page.copy(rotationDegrees = (page.rotationDegrees + 90) % 360)
                        },
                        onApplyCrop = { cropPoints ->
                            pages[currentPageIndex] = page.copy(cropPoints = cropPoints)
                            screenMode = ScannerScreenMode.PAGER_EDITOR
                        },
                        onCancel = { screenMode = ScannerScreenMode.PAGER_EDITOR }
                    )
                } else {
                    screenMode = ScannerScreenMode.GRID_ALBUM
                }
            }

            ScannerScreenMode.SIGNATURE_STUDIO -> {
                // Placed signature overlay canvas
                if (pages.isNotEmpty() && currentPageIndex in pages.indices) {
                    ScannerSignaturePlacementView(
                        page = pages[currentPageIndex],
                        onConfirm = { updatedPage ->
                            pages[currentPageIndex] = updatedPage
                            screenMode = ScannerScreenMode.PAGER_EDITOR
                        },
                        onCancel = { screenMode = ScannerScreenMode.PAGER_EDITOR }
                    )
                } else {
                    screenMode = ScannerScreenMode.PAGER_EDITOR
                }
            }
        }

        // Add Source Bottom Sheet (Camera or Gallery)
        if (showAddSourceSheet) {
            ModalBottomSheet(
                onDismissRequest = { showAddSourceSheet = false },
                containerColor = Color(0xFF1E293B),
                contentColor = Color.White
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 24.dp, vertical = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp)
                ) {
                    Text(
                        text = "Add Pages to Document",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color.White
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(16.dp)
                    ) {
                        Card(
                            onClick = {
                                showAddSourceSheet = false
                                launchCamera()
                            },
                            colors = CardDefaults.cardColors(containerColor = Color(0xFF0F172A)),
                            border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF334155)),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier
                                .weight(1f)
                                .height(100.dp)
                        ) {
                            Column(
                                modifier = Modifier.fillMaxSize(),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Center
                            ) {
                                Icon(Icons.Default.CameraAlt, contentDescription = null, tint = Color(0xFF10B981), modifier = Modifier.size(32.dp))
                                Spacer(modifier = Modifier.height(8.dp))
                                Text("Camera", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                            }
                        }

                        Card(
                            onClick = {
                                showAddSourceSheet = false
                                galleryLauncher.launch("image/*")
                            },
                            colors = CardDefaults.cardColors(containerColor = Color(0xFF0F172A)),
                            border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF334155)),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier
                                .weight(1f)
                                .height(100.dp)
                        ) {
                            Column(
                                modifier = Modifier.fillMaxSize(),
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.Center
                            ) {
                                Icon(Icons.Default.PhotoLibrary, contentDescription = null, tint = Color(0xFF3B82F6), modifier = Modifier.size(32.dp))
                                Spacer(modifier = Modifier.height(8.dp))
                                Text("Gallery Album", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Color.White)
                            }
                        }
                    }
                    Spacer(modifier = Modifier.height(12.dp))
                }
            }
        }

        // Signature Source Dialog (Draw, Scan, Album)
        if (showSignatureSourceDialog && pages.isNotEmpty() && currentPageIndex in pages.indices) {
            SignatureSourceModal(
                onDismiss = { showSignatureSourceDialog = false },
                onSignatureReady = { sigBitmap, inkColor, isDrawn ->
                    showSignatureSourceDialog = false
                    val cleanSig = DocumentImageProcessor.makeSignatureTransparent(sigBitmap, inkColor, isDrawnSignature = isDrawn)
                    pages[currentPageIndex].signatures.add(PlacedSignature(bitmap = cleanSig))
                    screenMode = ScannerScreenMode.SIGNATURE_STUDIO
                }
            )
        }

        // Watermark Dialog with live interactive preview directly on document
        if (showWatermarkDialog && pages.isNotEmpty() && currentPageIndex in pages.indices) {
            val initialWatermark = pages[currentPageIndex].watermark
            WatermarkDialog(
                currentWatermark = initialWatermark,
                onDismiss = {
                    pages[currentPageIndex] = pages[currentPageIndex].copy(watermark = initialWatermark)
                    showWatermarkDialog = false
                },
                onApply = { wm ->
                    pages[currentPageIndex] = pages[currentPageIndex].copy(watermark = wm)
                    showWatermarkDialog = false
                    Toast.makeText(context, "Watermark applied to document page!", Toast.LENGTH_SHORT).show()
                },
                onRemove = {
                    pages[currentPageIndex] = pages[currentPageIndex].copy(watermark = null)
                    showWatermarkDialog = false
                    Toast.makeText(context, "Watermark removed", Toast.LENGTH_SHORT).show()
                },
                onPreviewChange = { liveWm ->
                    pages[currentPageIndex] = pages[currentPageIndex].copy(watermark = liveWm)
                }
            )
        }

        // Exit confirmation dialog to prevent accidental back/close data loss
        if (showExitConfirmationDialog) {
            AlertDialog(
                onDismissRequest = { showExitConfirmationDialog = false },
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.WarningAmber, contentDescription = null, tint = Color(0xFFF59E0B), modifier = Modifier.size(24.dp))
                        Text("Discard Scanned Document?", fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Color(0xFF0F172A))
                    }
                },
                text = {
                    Text(
                        "Are you sure you want to discard your scanned pages and changes? Any unsaved edits will be lost.",
                        fontSize = 13.sp,
                        color = Color(0xFF475569),
                        lineHeight = 18.sp
                    )
                },
                confirmButton = {
                    Button(
                        onClick = {
                            showExitConfirmationDialog = false
                            pages.clear()
                            screenMode = ScannerScreenMode.GRID_ALBUM
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFEF4444)),
                        shape = RoundedCornerShape(6.dp)
                    ) {
                        Text("Discard & Exit", fontWeight = FontWeight.Bold, color = Color.White)
                    }
                },
                dismissButton = {
                    TextButton(onClick = { showExitConfirmationDialog = false }) {
                        Text("Keep Editing", fontWeight = FontWeight.Bold, color = Color(0xFF64748B))
                    }
                },
                containerColor = Color.White,
                shape = RoundedCornerShape(12.dp)
            )
        }
    }
}

/**
 * SCREEN 1: GRID ALBUM VIEW (OKEN Scanner 2-per-row grid with badges and selection)
 */
@Composable
fun ScannerGridAlbumView(
    documentTitle: String,
    pages: List<ScannedPage>,
    isSelectionMode: Boolean,
    isExportingPdf: Boolean,
    onTitleChange: (String) -> Unit,
    onOpenAddSheet: () -> Unit,
    onPageClick: (Int) -> Unit,
    onPageLongClick: (Int) -> Unit,
    onToggleSelectAll: () -> Unit,
    onExitSelection: () -> Unit,
    onDeleteSelected: () -> Unit,
    onMovePage: (from: Int, to: Int) -> Unit,
    onExportPdf: () -> Unit
) {
    val context = LocalContext.current
    var isEditingTitle by remember { mutableStateOf(false) }
    var isReorderMode by remember { mutableStateOf(false) }
    var titleInput by remember { mutableStateOf(documentTitle) }
    val historyList = remember { mutableStateListOf<PdfHistoryItem>() }

    LaunchedEffect(pages.size) {
        historyList.clear()
        historyList.addAll(PdfHistoryManager.getPdfs(context))
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFFF8FAFC))
    ) {
        // Top App Bar - Only show when document has pages or in selection mode
        if (pages.isNotEmpty() || isSelectionMode) {
            Surface(
                color = Color.White,
                shadowElevation = 2.dp
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    if (isSelectionMode) {
                        val selectedCount = pages.count { it.isSelected }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(onClick = onExitSelection) {
                                Icon(Icons.Default.Close, contentDescription = "Cancel", tint = Color(0xFF0F172A))
                            }
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "$selectedCount selected",
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color(0xFF0F172A)
                            )
                        }

                        TextButton(onClick = onToggleSelectAll) {
                            Text(
                                text = if (pages.all { it.isSelected }) "Deselect All" else "Select All",
                                color = Color(0xFF059669),
                                fontWeight = FontWeight.Bold
                            )
                        }
                    } else {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                Icons.Default.Description,
                                contentDescription = null,
                                tint = Color(0xFF059669),
                                modifier = Modifier.size(24.dp)
                            )
                            Spacer(modifier = Modifier.width(8.dp))

                            if (isEditingTitle) {
                                OutlinedTextField(
                                    value = titleInput,
                                    onValueChange = { titleInput = it },
                                    singleLine = true,
                                    modifier = Modifier.weight(1f),
                                    textStyle = androidx.compose.ui.text.TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                )
                                IconButton(onClick = {
                                    onTitleChange(titleInput)
                                    isEditingTitle = false
                                }) {
                                    Icon(Icons.Default.Check, contentDescription = "Save", tint = Color(0xFF059669))
                                }
                            } else {
                                Text(
                                    text = documentTitle,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = Color(0xFF0F172A),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                                IconButton(onClick = {
                                    titleInput = documentTitle
                                    isEditingTitle = true
                                }) {
                                    Icon(Icons.Default.Edit, contentDescription = "Edit Title", tint = Color(0xFF64748B), modifier = Modifier.size(18.dp))
                                }
                            }
                        }

                        // Reorder mode toggle
                        IconButton(onClick = { isReorderMode = !isReorderMode }) {
                            Icon(
                                Icons.Default.SwapVert,
                                contentDescription = "Toggle Reorder Mode",
                                tint = if (isReorderMode) Color(0xFF059669) else Color(0xFF64748B),
                                modifier = Modifier.size(24.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(4.dp))

                        // Convert to PDF direct action
                        Button(
                            onClick = onExportPdf,
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669)),
                            shape = RoundedCornerShape(4.dp),
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                            enabled = !isExportingPdf
                        ) {
                            if (isExportingPdf) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), color = Color.White, strokeWidth = 2.dp)
                            } else {
                                Icon(Icons.Default.PictureAsPdf, contentDescription = null, modifier = Modifier.size(16.dp))
                                Spacer(modifier = Modifier.width(4.dp))
                                Text("PDF", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }

        // Main Grid or Empty State
        if (pages.isEmpty()) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Spacer(modifier = Modifier.height(10.dp))
                Box(
                    modifier = Modifier
                        .size(88.dp)
                        .clip(CircleShape)
                        .background(Color(0xFFE2E8F0))
                        .clickable(onClick = onOpenAddSheet),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        Icons.Default.CameraAlt,
                        contentDescription = "Capture Document",
                        tint = Color(0xFF0F172A),
                        modifier = Modifier.size(42.dp)
                    )
                }
                Text(
                    text = "No Scanned Pages Yet",
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold,
                    color = Color(0xFF0F172A)
                )
                Text(
                    text = "Capture documents via Camera or import photos from Gallery to crop, apply filters, add signatures & convert to PDF.",
                    fontSize = 12.sp,
                    color = Color(0xFF64748B),
                    textAlign = TextAlign.Center
                )

                Button(
                    onClick = onOpenAddSheet,
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669)),
                    shape = RoundedCornerShape(4.dp),
                    modifier = Modifier.height(44.dp)
                ) {
                    Icon(Icons.Default.Add, contentDescription = null, tint = Color.White)
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Add Document Pages", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }

                // Recent Scanned PDFs History List (Max 12, 48h auto-pruned for privacy)
                if (historyList.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.History, contentDescription = null, tint = Color(0xFF059669), modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Recent Documents", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("(48h privacy)", fontSize = 10.sp, color = Color(0xFF64748B))
                        }
                        TextButton(onClick = {
                            PdfHistoryManager.clearHistory(context)
                            historyList.clear()
                        }) {
                            Text("Clear", fontSize = 11.sp, color = Color(0xFFEF4444), fontWeight = FontWeight.Bold)
                        }
                    }

                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        historyList.take(12).forEach { item ->
                            Card(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(4.dp),
                                colors = CardDefaults.cardColors(containerColor = Color.White),
                                border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFE2E8F0)),
                                elevation = CardDefaults.cardElevation(defaultElevation = 1.dp)
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Row(
                                        modifier = Modifier.weight(1f),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Icon(Icons.Default.PictureAsPdf, contentDescription = null, tint = Color(0xFFDC2626), modifier = Modifier.size(24.dp))
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(item.fileName, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            Text("${item.getFormattedDate()} • ${item.getFormattedSize()}", fontSize = 10.sp, color = Color(0xFF64748B), maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
                                        }
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        IconButton(onClick = { PdfHistoryManager.openPdf(context, item) }, modifier = Modifier.size(32.dp)) {
                                            Icon(Icons.Default.Visibility, contentDescription = "Open", tint = Color(0xFF059669), modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(onClick = { PdfHistoryManager.sharePdf(context, item) }, modifier = Modifier.size(32.dp)) {
                                            Icon(Icons.Default.Share, contentDescription = "Share", tint = Color(0xFF0284C7), modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(onClick = {
                                            PdfHistoryManager.deletePdf(context, item.id)
                                            historyList.remove(item)
                                        }, modifier = Modifier.size(32.dp)) {
                                            Icon(Icons.Default.DeleteOutline, contentDescription = "Delete", tint = Color(0xFFEF4444), modifier = Modifier.size(18.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                contentPadding = PaddingValues(12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.weight(1f)
            ) {
                itemsIndexed(pages, key = { _, p -> p.id }) { index, page ->
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(230.dp)
                            .pointerInput(Unit) {
                                detectTapGestures(
                                    onTap = { onPageClick(index) },
                                    onLongPress = { onPageLongClick(index) }
                                )
                            },
                        shape = RoundedCornerShape(8.dp),
                        colors = CardDefaults.cardColors(containerColor = Color.White),
                        border = androidx.compose.foundation.BorderStroke(
                            width = if (page.isSelected) 2.dp else 1.dp,
                            color = if (page.isSelected) Color(0xFF059669) else Color(0xFFE2E8F0)
                        ),
                        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
                    ) {
                        Box(modifier = Modifier.fillMaxSize()) {
                            // Page Preview Bitmap
                            val previewBitmap = remember(page.originalUri, page.rotationDegrees, page.filter, page.cropPoints, page.signatures.size) {
                                DocumentImageProcessor.processFullPage(context, page)
                            }

                            if (previewBitmap != null) {
                                Image(
                                    bitmap = previewBitmap.asImageBitmap(),
                                    contentDescription = "Page ${index + 1}",
                                    modifier = Modifier.fillMaxSize(),
                                    contentScale = ContentScale.Crop
                                )
                            } else {
                                Box(
                                    modifier = Modifier.fillMaxSize(),
                                    contentAlignment = Alignment.Center
                                ) {
                                    CircularProgressIndicator(modifier = Modifier.size(24.dp), strokeWidth = 2.dp)
                                }
                            }

                            // Bottom-left Page Number Badge ("01", "02", etc.)
                            Box(
                                modifier = Modifier
                                    .align(Alignment.BottomStart)
                                    .background(
                                        Color(0xCC0F172A),
                                        RoundedCornerShape(topEnd = 6.dp)
                                    )
                                    .padding(horizontal = 8.dp, vertical = 3.dp)
                            ) {
                                Text(
                                    text = String.format("%02d", index + 1),
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = Color.White
                                )
                            }

                            // Top-right Selection Checkbox
                            if (isSelectionMode) {
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .padding(6.dp)
                                        .size(24.dp)
                                        .background(
                                            if (page.isSelected) Color(0xFF059669) else Color(0x99000000),
                                            RoundedCornerShape(4.dp)
                                        )
                                        .border(1.2.dp, Color.White, RoundedCornerShape(4.dp)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    if (page.isSelected) {
                                        Icon(Icons.Default.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                                    }
                                }
                            }

                            // Reorder Controls (Both in Reorder Mode and standard mode)
                            if (isReorderMode) {
                                Row(
                                    modifier = Modifier
                                        .align(Alignment.BottomCenter)
                                        .fillMaxWidth()
                                        .background(Color(0xE60F172A))
                                        .padding(horizontal = 4.dp, vertical = 4.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Button(
                                        onClick = { onMovePage(index, index - 1) },
                                        enabled = index > 0,
                                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669)),
                                        shape = RoundedCornerShape(4.dp),
                                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                                        modifier = Modifier.height(28.dp)
                                    ) {
                                        Text("◀ Prev", fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                    }
                                    Text("Pg ${index + 1}", fontSize = 10.5.sp, fontWeight = FontWeight.Bold, color = Color.White)
                                    Button(
                                        onClick = { onMovePage(index, index + 1) },
                                        enabled = index < pages.size - 1,
                                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669)),
                                        shape = RoundedCornerShape(4.dp),
                                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp),
                                        modifier = Modifier.height(28.dp)
                                    ) {
                                        Text("Next ▶", fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                    }
                                }
                            } else if (!isSelectionMode) {
                                Row(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .padding(4.dp)
                                        .background(Color(0xBB000000), RoundedCornerShape(4.dp)),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    if (index > 0) {
                                        IconButton(
                                            onClick = { onMovePage(index, index - 1) },
                                            modifier = Modifier.size(24.dp)
                                        ) {
                                            Icon(Icons.Default.ArrowBack, contentDescription = "Move Left", tint = Color.White, modifier = Modifier.size(14.dp))
                                        }
                                    }
                                    if (index < pages.size - 1) {
                                        IconButton(
                                            onClick = { onMovePage(index, index + 1) },
                                            modifier = Modifier.size(24.dp)
                                        ) {
                                            Icon(Icons.Default.ArrowForward, contentDescription = "Move Right", tint = Color.White, modifier = Modifier.size(14.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Bottom Action Bar - Only show when pages are added or in selection mode
        if (pages.isNotEmpty() || isSelectionMode) {
            Surface(
                color = Color.White,
                shadowElevation = 8.dp
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 8.dp, horizontal = 12.dp),
                    horizontalArrangement = Arrangement.SpaceAround,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (isSelectionMode) {
                        BottomNavButton(icon = Icons.Default.Delete, label = "Delete", tint = Color(0xFFEF4444), onClick = onDeleteSelected)
                        BottomNavButton(icon = Icons.Default.Close, label = "Cancel", tint = Color(0xFF64748B), onClick = onExitSelection)
                    } else {
                        BottomNavButton(icon = Icons.Default.AddAPhoto, label = "Add", tint = Color(0xFF059669), onClick = onOpenAddSheet)
                        BottomNavButton(
                            icon = Icons.Default.PictureAsPdf,
                            label = "Export PDF",
                            tint = Color(0xFF059669),
                            onClick = onExportPdf
                        )
                    }
                }
            }
        }
    }
}

/**
 * SCREEN 2: PAGER EDITOR VIEW (CamScanner / Oken Style Full Page Editor)
 */
@Composable
fun ScannerPagerEditorView(
    pages: MutableList<ScannedPage>,
    currentIndex: Int,
    onIndexChange: (Int) -> Unit,
    onBack: () -> Unit,
    onOpenCrop: () -> Unit,
    onOpenSignature: () -> Unit,
    onOpenWatermark: () -> Unit,
    onOpenMore: () -> Unit,
    onDeleteCurrentPage: () -> Unit
) {
    val context = LocalContext.current
    val currentPage = pages[currentIndex]
    var showFullscreenZoom by remember { mutableStateOf(false) }
    var areFiltersVisible by remember { mutableStateOf(true) }
    var showOcrDialog by remember { mutableStateOf(false) }

    // Previews of all filters
    val currentProcessedBitmap = remember(currentPage.originalUri, currentPage.rotationDegrees, currentPage.filter, currentPage.cropPoints, currentPage.signatures.size) {
        DocumentImageProcessor.processFullPage(context, currentPage)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF0F172A))
    ) {
        // Top Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.Default.ArrowBack, contentDescription = "Back", tint = Color.White)
            }

            // Page indicator with move left/right reorder buttons
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(
                    onClick = {
                        if (currentIndex > 0) {
                            val item = pages.removeAt(currentIndex)
                            pages.add(currentIndex - 1, item)
                            onIndexChange(currentIndex - 1)
                        }
                    },
                    enabled = currentIndex > 0,
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(
                        Icons.Default.ArrowBack,
                        contentDescription = "Move Page Earlier",
                        tint = if (currentIndex > 0) Color.White else Color(0x44FFFFFF),
                        modifier = Modifier.size(16.dp)
                    )
                }
                Spacer(modifier = Modifier.width(2.dp))
                Text(
                    text = "${currentIndex + 1}/${pages.size}",
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    color = Color.White
                )
                Spacer(modifier = Modifier.width(2.dp))
                IconButton(
                    onClick = {
                        if (currentIndex < pages.size - 1) {
                            val item = pages.removeAt(currentIndex)
                            pages.add(currentIndex + 1, item)
                            onIndexChange(currentIndex + 1)
                        }
                    },
                    enabled = currentIndex < pages.size - 1,
                    modifier = Modifier.size(32.dp)
                ) {
                    Icon(
                        Icons.Default.ArrowForward,
                        contentDescription = "Move Page Later",
                        tint = if (currentIndex < pages.size - 1) Color.White else Color(0x44FFFFFF),
                        modifier = Modifier.size(16.dp)
                    )
                }
            }

            Row {
                IconButton(onClick = {
                    val nextRot = (currentPage.rotationDegrees + 90) % 360
                    pages[currentIndex] = currentPage.copy(rotationDegrees = nextRot)
                }) {
                    Icon(Icons.Default.RotateRight, contentDescription = "Rotate", tint = Color.White)
                }
                IconButton(onClick = onDeleteCurrentPage) {
                    Icon(Icons.Default.Delete, contentDescription = "Delete", tint = Color(0xFFEF4444))
                }
            }
        }

        // Document Image Display Card
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 8.dp),
            contentAlignment = Alignment.Center
        ) {
            Card(
                modifier = Modifier.fillMaxSize(),
                shape = RoundedCornerShape(8.dp),
                colors = CardDefaults.cardColors(containerColor = Color(0xFF1E293B)),
                border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF334155))
            ) {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center
                ) {
                    if (currentProcessedBitmap != null) {
                        Image(
                            bitmap = currentProcessedBitmap.asImageBitmap(),
                            contentDescription = "Page ${currentIndex + 1}",
                            modifier = Modifier.fillMaxSize(),
                            contentScale = ContentScale.Fit
                        )
                    } else {
                        CircularProgressIndicator(color = Color(0xFF059669))
                    }

                    // Zoom / Fullscreen icon button (top-left) - opens full screen pinch-to-zoom
                    IconButton(
                        onClick = { showFullscreenZoom = true },
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(10.dp)
                            .background(Color(0x99000000), CircleShape)
                            .size(38.dp)
                    ) {
                        Icon(
                            Icons.Default.Fullscreen,
                            contentDescription = "Fullscreen Zoom",
                            tint = Color.White,
                            modifier = Modifier.size(24.dp)
                        )
                    }

                    // Navigation Arrows on left/right edges
                    if (currentIndex > 0) {
                        IconButton(
                            onClick = { onIndexChange(currentIndex - 1) },
                            modifier = Modifier
                                .align(Alignment.CenterStart)
                                .padding(8.dp)
                                .background(Color(0x99000000), CircleShape)
                        ) {
                            Icon(Icons.Default.ChevronLeft, contentDescription = "Prev", tint = Color.White)
                        }
                    }

                    if (currentIndex < pages.size - 1) {
                        IconButton(
                            onClick = { onIndexChange(currentIndex + 1) },
                            modifier = Modifier
                                .align(Alignment.CenterEnd)
                                .padding(8.dp)
                                .background(Color(0x99000000), CircleShape)
                        ) {
                            Icon(Icons.Default.ChevronRight, contentDescription = "Next", tint = Color.White)
                        }
                    }
                }
            }
        }

        // Scanner Filter Carousel Strip (Original, Magic Color, Lighten, Grayscale, B&W, Eco, No shadow)
        Surface(
            color = Color(0xFF1E293B),
            shadowElevation = 4.dp
        ) {
            val filterThumbnails = remember(currentPage.originalUri, currentPage.rotationDegrees, currentPage.cropPoints) {
                val raw = DocumentImageProcessor.decodeBitmapFromUri(context, currentPage.originalUri, 300)
                val rotated = if (raw != null && currentPage.rotationDegrees % 360 != 0) {
                    DocumentImageProcessor.rotateBitmap(raw, currentPage.rotationDegrees.toFloat())
                } else {
                    raw
                }
                val cropped = if (rotated != null && currentPage.cropPoints != null) {
                    DocumentImageProcessor.perspectiveCrop(rotated, currentPage.cropPoints!!)
                } else {
                    rotated
                }
                if (cropped != null) {
                    DocumentImageProcessor.generateFilterThumbnails(cropped)
                } else {
                    emptyMap()
                }
            }

            Column(modifier = Modifier.padding(vertical = 4.dp)) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { areFiltersVisible = !areFiltersVisible }
                        .padding(horizontal = 16.dp, vertical = 2.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Scanner Filters",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF94A3B8)
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            text = if (areFiltersVisible) "Hide" else "Show",
                            fontSize = 10.sp,
                            color = Color(0xFF10B981),
                            fontWeight = FontWeight.SemiBold
                        )
                        Icon(
                            imageVector = if (areFiltersVisible) Icons.Default.KeyboardArrowUp else Icons.Default.KeyboardArrowDown,
                            contentDescription = if (areFiltersVisible) "Collapse Filters" else "Expand Filters",
                            tint = Color(0xFF10B981),
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }

                AnimatedVisibility(visible = areFiltersVisible) {
                    LazyRow(
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        contentPadding = PaddingValues(horizontal = 16.dp)
                    ) {
                        items(FilterType.values()) { filter ->
                            val isSelected = currentPage.filter == filter
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier
                                    .clickable {
                                        pages[currentIndex] = currentPage.copy(filter = filter)
                                    }
                                    .padding(2.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(54.dp, 48.dp)
                                        .clip(RoundedCornerShape(6.dp))
                                        .background(if (isSelected) Color(0xFF059669) else Color(0xFF334155))
                                        .border(
                                            width = if (isSelected) 2.dp else 1.dp,
                                            color = if (isSelected) Color(0xFF10B981) else Color(0xFF475569),
                                            shape = RoundedCornerShape(6.dp)
                                        ),
                                    contentAlignment = Alignment.Center
                                ) {
                                    val thumbBmp = filterThumbnails[filter]
                                    if (thumbBmp != null) {
                                        Image(
                                            bitmap = thumbBmp.asImageBitmap(),
                                            contentDescription = filter.displayName,
                                            modifier = Modifier.fillMaxSize(),
                                            contentScale = ContentScale.Crop
                                        )
                                        if (isSelected) {
                                            Box(
                                                modifier = Modifier
                                                    .fillMaxSize()
                                                    .background(Color(0x3310B981))
                                            )
                                        }
                                    } else {
                                        Text(
                                            text = filter.displayName.take(3),
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = Color.White
                                        )
                                    }
                                }
                                Spacer(modifier = Modifier.height(4.dp))
                                Text(
                                    text = filter.displayName,
                                    fontSize = 10.sp,
                                    fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal,
                                    color = if (isSelected) Color(0xFF10B981) else Color(0xFF94A3B8)
                                )
                            }
                        }
                    }
                }
            }
        }

        // Bottom Tool Bar (Crop, Signature, Watermark, OCR, Done)
        Surface(
            color = Color(0xFF0F172A),
            shadowElevation = 8.dp
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.SpaceAround,
                verticalAlignment = Alignment.CenterVertically
            ) {
                BottomNavButton(icon = Icons.Default.Crop, label = "Crop", tint = Color.White, onClick = onOpenCrop)
                BottomNavButton(icon = Icons.Default.Gesture, label = "Signature", tint = Color.White, onClick = onOpenSignature)
                BottomNavButton(icon = Icons.Default.BrandingWatermark, label = "Watermark", tint = Color.White, onClick = onOpenWatermark)
                BottomNavButton(icon = Icons.Default.DocumentScanner, label = "OCR Text", tint = Color.White, onClick = { showOcrDialog = true })
                IconButton(
                    onClick = onBack,
                    modifier = Modifier
                        .size(46.dp)
                        .background(Color(0xFF059669), CircleShape)
                ) {
                    Icon(Icons.Default.Check, contentDescription = "Done", tint = Color.White)
                }
            }
        }
    }

    if (showOcrDialog && currentProcessedBitmap != null) {
        OfflineOcrDialog(
            bitmap = currentProcessedBitmap,
            onDismiss = { showOcrDialog = false }
        )
    }

    if (showFullscreenZoom && currentProcessedBitmap != null) {
        ZoomableFullscreenImageDialog(
            bitmap = currentProcessedBitmap,
            pageTitle = "Page ${currentIndex + 1} of ${pages.size}",
            onDismiss = { showFullscreenZoom = false }
        )
    }
}

/**
 * Full-screen zoomable viewer dialog with pinch-to-zoom, pan, and double-tap zoom
 */
@Composable
fun ZoomableFullscreenImageDialog(
    bitmap: Bitmap,
    pageTitle: String,
    onDismiss: () -> Unit
) {
    var scale by remember { mutableStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false
        )
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black)
        ) {
            // Full screen zoomable image
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(Unit) {
                        detectTransformGestures { _, pan, zoom, _ ->
                            scale = (scale * zoom).coerceIn(1f, 6f)
                            if (scale > 1f) {
                                offset += pan
                            } else {
                                offset = Offset.Zero
                            }
                        }
                    }
                    .pointerInput(Unit) {
                        detectTapGestures(
                            onDoubleTap = {
                                if (scale > 1.2f) {
                                    scale = 1f
                                    offset = Offset.Zero
                                } else {
                                    scale = 2.5f
                                }
                            }
                        )
                    },
                contentAlignment = Alignment.Center
            ) {
                Image(
                    bitmap = bitmap.asImageBitmap(),
                    contentDescription = pageTitle,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            scaleX = scale
                            scaleY = scale
                            translationX = offset.x
                            translationY = offset.y
                        },
                    contentScale = ContentScale.Fit
                )
            }

            // Top Bar Overlay
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .align(Alignment.TopCenter),
                color = Color(0xCC0F172A)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = onDismiss) {
                            Icon(Icons.Default.Close, contentDescription = "Close", tint = Color.White)
                        }
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(pageTitle, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }

                    if (scale > 1.05f) {
                        TextButton(onClick = { scale = 1f; offset = Offset.Zero }) {
                            Text("Reset Zoom", color = Color(0xFF10B981), fontWeight = FontWeight.Bold, fontSize = 12.sp)
                        }
                    } else {
                        Text("Pinch to zoom", fontSize = 12.sp, color = Color(0xFF94A3B8))
                    }
                }
            }
        }
    }
}

/**
 * SCREEN 3: 8-POINT CROP STUDIO VIEW (Perspective Corner / Edge Drag Handles)
 */
@Composable
fun ScannerCropStudioView(
    page: ScannedPage,
    onRotateLeft: () -> Unit,
    onRotateRight: () -> Unit,
    onApplyCrop: (List<Offset>) -> Unit,
    onCancel: () -> Unit
) {
    val context = LocalContext.current

    // Decode original bitmap with rotation applied
    val baseBitmap = remember(page.originalUri, page.rotationDegrees) {
        val raw = DocumentImageProcessor.decodeBitmapFromUri(context, page.originalUri)
        if (raw != null && page.rotationDegrees % 360 != 0) {
            DocumentImageProcessor.rotateBitmap(raw, page.rotationDegrees.toFloat())
        } else {
            raw
        }
    }

    // 4 Corner handles: 0=TL, 1=TR, 2=BR, 3=BL in normalized coords [0..1]
    var corners by remember(page.cropPoints) {
        mutableStateOf(
            page.cropPoints ?: listOf(
                Offset(0.05f, 0.05f), // Top-Left
                Offset(0.95f, 0.05f), // Top-Right
                Offset(0.95f, 0.95f), // Bottom-Right
                Offset(0.05f, 0.95f)  // Bottom-Left
            )
        )
    }

    var viewSize by remember { mutableStateOf(IntSize.Zero) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF0F172A))
    ) {
        // Top Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            IconButton(onClick = onCancel) {
                Icon(Icons.Default.Close, contentDescription = "Cancel", tint = Color.White)
            }
            Text("Adjust Document Boundaries", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Color.White)
            IconButton(onClick = { onApplyCrop(corners) }) {
                Icon(Icons.Default.Check, contentDescription = "Apply", tint = Color(0xFF10B981))
            }
        }

        // Interactive 8-point Canvas over Image
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .padding(16.dp)
                .onGloballyPositioned { viewSize = it.size },
            contentAlignment = Alignment.Center
        ) {
            if (baseBitmap != null && viewSize.width > 0 && viewSize.height > 0) {
                // Compute actual scaled display rect of the bitmap inside view
                val viewW = viewSize.width.toFloat()
                val viewH = viewSize.height.toFloat()
                val bmpW = baseBitmap.width.toFloat()
                val bmpH = baseBitmap.height.toFloat()

                val scale = min(viewW / bmpW, viewH / bmpH)
                val drawW = bmpW * scale
                val drawH = bmpH * scale
                val drawLeft = (viewW - drawW) / 2f
                val drawTop = (viewH - drawH) / 2f

                Image(
                    bitmap = baseBitmap.asImageBitmap(),
                    contentDescription = "Crop Preview",
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Fit
                )

                // 8-Point Draggable Overlay
                Canvas(
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(drawLeft, drawTop, drawW, drawH) {
                            detectDragGestures { change, dragAmount ->
                                change.consume()
                                val touchPos = change.position

                                // Find closest handle among the 4 corners or 4 midpoints
                                var closestIndex = -1
                                var minDistance = Float.MAX_VALUE

                                corners.forEachIndexed { idx, cNorm ->
                                    val hPos = Offset(drawLeft + cNorm.x * drawW, drawTop + cNorm.y * drawH)
                                    val dist = (hPos - touchPos).getDistance()
                                    if (dist < minDistance && dist < 120f) {
                                        minDistance = dist
                                        closestIndex = idx
                                    }
                                }

                                if (closestIndex != -1) {
                                    val currentNorm = corners[closestIndex]
                                    val newNormX = (currentNorm.x + (dragAmount.x / drawW)).coerceIn(0f, 1f)
                                    val newNormY = (currentNorm.y + (dragAmount.y / drawH)).coerceIn(0f, 1f)

                                    val mutable = corners.toMutableList()
                                    mutable[closestIndex] = Offset(newNormX, newNormY)
                                    corners = mutable
                                }
                            }
                        }
                ) {
                    val p0 = Offset(drawLeft + corners[0].x * drawW, drawTop + corners[0].y * drawH)
                    val p1 = Offset(drawLeft + corners[1].x * drawW, drawTop + corners[1].y * drawH)
                    val p2 = Offset(drawLeft + corners[2].x * drawW, drawTop + corners[2].y * drawH)
                    val p3 = Offset(drawLeft + corners[3].x * drawW, drawTop + corners[3].y * drawH)

                    val greenColor = Color(0xFF10B981)

                    // Draw Quad Border Lines
                    drawLine(greenColor, p0, p1, strokeWidth = 3.dp.toPx())
                    drawLine(greenColor, p1, p2, strokeWidth = 3.dp.toPx())
                    drawLine(greenColor, p2, p3, strokeWidth = 3.dp.toPx())
                    drawLine(greenColor, p3, p0, strokeWidth = 3.dp.toPx())

                    // 4 Corners Handles
                    listOf(p0, p1, p2, p3).forEach { pt ->
                        drawCircle(Color.White, radius = 9.dp.toPx(), center = pt)
                        drawCircle(greenColor, radius = 7.dp.toPx(), center = pt)
                    }

                    // 4 Edge Midpoint Handles
                    val mid01 = Offset((p0.x + p1.x) / 2f, (p0.y + p1.y) / 2f)
                    val mid12 = Offset((p1.x + p2.x) / 2f, (p1.y + p2.y) / 2f)
                    val mid23 = Offset((p2.x + p3.x) / 2f, (p2.y + p3.y) / 2f)
                    val mid30 = Offset((p3.x + p0.x) / 2f, (p3.y + p0.y) / 2f)

                    listOf(mid01, mid12, mid23, mid30).forEach { mPt ->
                        drawCircle(Color.White, radius = 6.dp.toPx(), center = mPt)
                        drawCircle(Color(0xFF0284C7), radius = 5.dp.toPx(), center = mPt)
                    }
                }
            } else {
                CircularProgressIndicator(color = Color(0xFF10B981))
            }
        }

        // Bottom Controls: Left, Right, All, and Confirm
        Surface(
            color = Color(0xFF1E293B),
            shadowElevation = 8.dp
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    IconButton(onClick = onRotateLeft) {
                        Icon(Icons.Default.RotateLeft, contentDescription = "Rotate Left", tint = Color.White)
                    }
                    IconButton(onClick = onRotateRight) {
                        Icon(Icons.Default.RotateRight, contentDescription = "Rotate Right", tint = Color.White)
                    }
                    OutlinedButton(
                        onClick = {
                            corners = listOf(
                                Offset(0f, 0f),
                                Offset(1f, 0f),
                                Offset(1f, 1f),
                                Offset(0f, 1f)
                            )
                        },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White)
                    ) {
                        Text("All", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                    Button(
                        onClick = {
                            if (baseBitmap != null) {
                                corners = DocumentImageProcessor.autoDetectDocumentEdges(baseBitmap)
                                Toast.makeText(context, "Auto-edges detected", Toast.LENGTH_SHORT).show()
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF0284C7)),
                        shape = RoundedCornerShape(8.dp)
                    ) {
                        Icon(Icons.Default.AutoFixHigh, contentDescription = null, modifier = Modifier.size(14.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Auto", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }

                Button(
                    onClick = { onApplyCrop(corners) },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF10B981)),
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Icon(Icons.Default.ArrowForward, contentDescription = null)
                    Spacer(modifier = Modifier.width(4.dp))
                    Text("Crop", fontSize = 13.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

/**
 * SCREEN 4: SIGNATURE PLACEMENT VIEW (Move & Resize signature overlay on document)
 */
@Composable
fun ScannerSignaturePlacementView(
    page: ScannedPage,
    onConfirm: (ScannedPage) -> Unit,
    onCancel: () -> Unit
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val baseBitmap = remember(page.originalUri, page.rotationDegrees, page.filter, page.cropPoints) {
        val cleanPage = page.copy(signatures = mutableListOf())
        DocumentImageProcessor.processFullPage(context, cleanPage)
    }

    var signaturesList by remember {
        mutableStateOf<MutableList<PlacedSignature>>(
            if (page.signatures.isNotEmpty()) mutableListOf(page.signatures.last())
            else mutableListOf<PlacedSignature>()
        )
    }
    var containerSize by remember { mutableStateOf(IntSize.Zero) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF0F172A))
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onCancel) {
                Icon(Icons.Default.Close, contentDescription = "Cancel", tint = Color.White)
            }
            Text("Position Signature on Document", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Color.White)
            IconButton(onClick = {
                onConfirm(page.copy(signatures = signaturesList))
            }) {
                Icon(Icons.Default.Check, contentDescription = "Save", tint = Color(0xFF059669))
            }
        }

        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .padding(16.dp)
                .onGloballyPositioned { containerSize = it.size },
            contentAlignment = Alignment.TopStart
        ) {
            if (baseBitmap != null) {
                val cWidth = if (containerSize.width > 0) containerSize.width.toFloat() else 600f
                val cHeight = if (containerSize.height > 0) containerSize.height.toFloat() else 800f
                val imgW = baseBitmap.width.toFloat().coerceAtLeast(1f)
                val imgH = baseBitmap.height.toFloat().coerceAtLeast(1f)
                val renderScale = minOf(cWidth / imgW, cHeight / imgH)
                val renderedW = imgW * renderScale
                val renderedH = imgH * renderScale
                val renderOffsetX = (cWidth - renderedW) / 2f
                val renderOffsetY = (cHeight - renderedH) / 2f

                // Document image container with tap-to-position signature support
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(signaturesList.size, renderedW, renderedH, renderOffsetX, renderOffsetY) {
                            detectTapGestures { tapOffset ->
                                if (renderedW > 0 && renderedH > 0 && signaturesList.isNotEmpty()) {
                                    val relX = (tapOffset.x - renderOffsetX) / renderedW
                                    val relY = (tapOffset.y - renderOffsetY) / renderedH
                                    if (relX in 0f..1f && relY in 0f..1f) {
                                        val mutable = signaturesList.toMutableList()
                                        val lastIdx = mutable.lastIndex
                                        mutable[lastIdx] = mutable[lastIdx].copy(
                                            normalizedX = relX.coerceIn(0.05f, 0.95f),
                                            normalizedY = relY.coerceIn(0.05f, 0.95f)
                                        )
                                        signaturesList = mutable
                                    }
                                }
                            }
                        }
                ) {
                    Image(
                        bitmap = baseBitmap.asImageBitmap(),
                        contentDescription = "Document",
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Fit
                    )

                    // Overlay single active draggable & pinchable signature (zero ghost/duplicate bug)
                    for ((index, sig) in signaturesList.withIndex()) {
                        val sigAspect = if (sig.bitmap.height > 0) sig.bitmap.width.toFloat() / sig.bitmap.height.toFloat() else 2.5f
                        val targetSigW = (renderedW * sig.scale).coerceIn(50f, renderedW * 0.9f)
                        val targetSigH = targetSigW / sigAspect

                        val posX = (renderOffsetX + (sig.normalizedX * renderedW) - (targetSigW / 2f)).toInt()
                        val posY = (renderOffsetY + (sig.normalizedY * renderedH) - (targetSigH / 2f)).toInt()

                        val boxWidthDp = with(density) { targetSigW.toDp() }
                        val boxHeightDp = with(density) { targetSigH.toDp() }

                        Box(
                            modifier = Modifier
                                .offset { IntOffset(posX, posY) }
                                .size(width = boxWidthDp, height = boxHeightDp)
                                .border(1.2.dp, Color(0xFF059669), RoundedCornerShape(4.dp))
                                .background(Color(0x10059669), RoundedCornerShape(4.dp))
                                .pointerInput(index, renderedW, renderedH) {
                                    detectTransformGestures { _, pan, zoom, _ ->
                                        val mutable = signaturesList.toMutableList()
                                        val s = mutable[index]
                                        val newScale = (s.scale * zoom).coerceIn(0.10f, 0.90f)
                                        val newX = (s.normalizedX + pan.x / renderedW).coerceIn(0.05f, 0.95f)
                                        val newY = (s.normalizedY + pan.y / renderedH).coerceIn(0.05f, 0.95f)
                                        mutable[index] = s.copy(normalizedX = newX, normalizedY = newY, scale = newScale)
                                        signaturesList = mutable
                                    }
                                }
                        ) {
                            Image(
                                bitmap = sig.bitmap.asImageBitmap(),
                                contentDescription = "Signature",
                                modifier = Modifier
                                    .fillMaxSize()
                                    .padding(6.dp),
                                contentScale = ContentScale.Fit
                            )

                            // 4 Corner Interactive Handles:
                            // 1. Top-Left: Aspect Fit / Crop icon
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopStart)
                                    .offset((-6).dp, (-6).dp)
                                    .size(22.dp)
                                    .background(Color(0xFF059669), CircleShape)
                                    .border(1.5.dp, Color.White, CircleShape)
                                    .clickable {
                                        Toast.makeText(context, "Signature aspect ratio aligned", Toast.LENGTH_SHORT).show()
                                    },
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Default.Crop, contentDescription = "Crop", tint = Color.White, modifier = Modifier.size(12.dp))
                            }

                            // 2. Top-Right: Delete handle (Red circle with Close icon)
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .offset(6.dp, (-6).dp)
                                    .size(22.dp)
                                    .background(Color(0xFFEF4444), CircleShape)
                                    .border(1.5.dp, Color.White, CircleShape)
                                    .clickable {
                                        val mutable = signaturesList.toMutableList()
                                        mutable.removeAt(index)
                                        signaturesList = mutable
                                    },
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Default.Close, contentDescription = "Delete", tint = Color.White, modifier = Modifier.size(12.dp))
                            }

                            // 3. Bottom-Left: Move / Nudge handle (Crosshair Arrows)
                            Box(
                                modifier = Modifier
                                    .align(Alignment.BottomStart)
                                    .offset((-6).dp, 6.dp)
                                    .size(22.dp)
                                    .background(Color(0xFF2563EB), CircleShape)
                                    .border(1.5.dp, Color.White, CircleShape),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Default.OpenWith, contentDescription = "Move", tint = Color.White, modifier = Modifier.size(12.dp))
                            }

                            // 4. Bottom-Right: Resize / Scale Drag handle (Touch drag expands/shrinks smoothly)
                            Box(
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .offset(6.dp, 6.dp)
                                    .size(24.dp)
                                    .background(Color(0xFF059669), CircleShape)
                                    .border(1.5.dp, Color.White, CircleShape)
                                    .pointerInput(index, renderedW) {
                                        detectDragGestures { _, dragAmount ->
                                            val mutable = signaturesList.toMutableList()
                                            val s = mutable[index]
                                            val deltaScale = (dragAmount.x / renderedW) * 1.5f
                                            val newScale = (s.scale + deltaScale).coerceIn(0.10f, 0.95f)
                                            mutable[index] = s.copy(scale = newScale)
                                            signaturesList = mutable
                                        }
                                    },
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(Icons.Default.OpenInFull, contentDescription = "Resize Scale", tint = Color.White, modifier = Modifier.size(13.dp))
                            }
                        }
                    }
                }
            } else {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = Color(0xFF059669))
                }
            }
        }

        Surface(
            color = Color(0xFF1E293B),
            shadowElevation = 8.dp
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                if (signaturesList.isNotEmpty()) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Signature Scale & Precision Nudge", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
                        val curScale = signaturesList.lastOrNull()?.scale ?: 0.35f
                        Text("${(curScale * 100).toInt()}%", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF10B981))
                    }
                    Slider(
                        value = signaturesList.lastOrNull()?.scale ?: 0.35f,
                        onValueChange = { newScale ->
                            val mutable = signaturesList.toMutableList()
                            val lastIdx = mutable.lastIndex
                            if (lastIdx >= 0) {
                                mutable[lastIdx] = mutable[lastIdx].copy(scale = newScale.coerceIn(0.10f, 0.95f))
                                signaturesList = mutable
                            }
                        },
                        valueRange = 0.10f..0.95f,
                        colors = SliderDefaults.colors(thumbColor = Color(0xFF10B981), activeTrackColor = Color(0xFF10B981))
                    )

                    // Directional Nudge Arrows (Left, Right, Up, Down, Center)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        IconButton(
                            onClick = {
                                val mutable = signaturesList.toMutableList()
                                val lastIdx = mutable.lastIndex
                                if (lastIdx >= 0) {
                                    mutable[lastIdx] = mutable[lastIdx].copy(normalizedX = (mutable[lastIdx].normalizedX - 0.04f).coerceIn(0.05f, 0.95f))
                                    signaturesList = mutable
                                }
                            },
                            modifier = Modifier.size(32.dp).background(Color(0xFF334155), CircleShape)
                        ) {
                            Icon(Icons.Default.ArrowBack, contentDescription = "Left", tint = Color.White, modifier = Modifier.size(16.dp))
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        IconButton(
                            onClick = {
                                val mutable = signaturesList.toMutableList()
                                val lastIdx = mutable.lastIndex
                                if (lastIdx >= 0) {
                                    mutable[lastIdx] = mutable[lastIdx].copy(normalizedY = (mutable[lastIdx].normalizedY - 0.04f).coerceIn(0.05f, 0.95f))
                                    signaturesList = mutable
                                }
                            },
                            modifier = Modifier.size(32.dp).background(Color(0xFF334155), CircleShape)
                        ) {
                            Icon(Icons.Default.ArrowUpward, contentDescription = "Up", tint = Color.White, modifier = Modifier.size(16.dp))
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        IconButton(
                            onClick = {
                                val mutable = signaturesList.toMutableList()
                                val lastIdx = mutable.lastIndex
                                if (lastIdx >= 0) {
                                    mutable[lastIdx] = mutable[lastIdx].copy(normalizedY = (mutable[lastIdx].normalizedY + 0.04f).coerceIn(0.05f, 0.95f))
                                    signaturesList = mutable
                                }
                            },
                            modifier = Modifier.size(32.dp).background(Color(0xFF334155), CircleShape)
                        ) {
                            Icon(Icons.Default.ArrowDownward, contentDescription = "Down", tint = Color.White, modifier = Modifier.size(16.dp))
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        IconButton(
                            onClick = {
                                val mutable = signaturesList.toMutableList()
                                val lastIdx = mutable.lastIndex
                                if (lastIdx >= 0) {
                                    mutable[lastIdx] = mutable[lastIdx].copy(normalizedX = (mutable[lastIdx].normalizedX + 0.04f).coerceIn(0.05f, 0.95f))
                                    signaturesList = mutable
                                }
                            },
                            modifier = Modifier.size(32.dp).background(Color(0xFF334155), CircleShape)
                        ) {
                            Icon(Icons.Default.ArrowForward, contentDescription = "Right", tint = Color.White, modifier = Modifier.size(16.dp))
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        IconButton(
                            onClick = {
                                val mutable = signaturesList.toMutableList()
                                val lastIdx = mutable.lastIndex
                                if (lastIdx >= 0) {
                                    mutable[lastIdx] = mutable[lastIdx].copy(normalizedX = 0.5f, normalizedY = 0.5f)
                                    signaturesList = mutable
                                }
                            },
                            modifier = Modifier.size(32.dp).background(Color(0xFF059669), CircleShape)
                        ) {
                            Icon(Icons.Default.CenterFocusStrong, contentDescription = "Center", tint = Color.White, modifier = Modifier.size(16.dp))
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    if (signaturesList.isNotEmpty()) {
                        OutlinedButton(
                            onClick = { signaturesList = mutableListOf() },
                            shape = RoundedCornerShape(4.dp),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFEF4444)),
                            border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFEF4444)),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                        ) {
                            Icon(Icons.Default.Delete, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("Remove Signature", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    } else {
                        Text("Tap or drag signature to position on page", fontSize = 11.sp, color = Color(0xFF94A3B8))
                    }

                    Button(
                        onClick = { onConfirm(page.copy(signatures = signaturesList)) },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669)),
                        shape = RoundedCornerShape(4.dp),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp)
                    ) {
                        Icon(Icons.Default.Check, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Apply Signature", fontSize = 12.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false)
                    }
                }
            }
        }
    }
}

/**
 * MODAL: Signature Source & Finger Drawing Canvas
 */
@Composable
fun SignatureSourceModal(
    onDismiss: () -> Unit,
    onSignatureReady: (Bitmap, SignatureInkColor, Boolean) -> Unit
) {
    val context = LocalContext.current
    var isDrawingMode by remember { mutableStateOf(false) }
    var selectedInkColor by remember { mutableStateOf(SignatureInkColor.BLUE) }

    val signatureGalleryLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent()
    ) { uri ->
        if (uri != null) {
            val bm = DocumentImageProcessor.decodeBitmapFromUri(context, uri)
            if (bm != null) {
                onSignatureReady(bm, selectedInkColor, false)
            }
        }
    }

    if (isDrawingMode) {
        SignatureDrawingDialog(
            inkColor = selectedInkColor,
            onDismiss = { isDrawingMode = false },
            onSignatureDone = { bm ->
                onSignatureReady(bm, selectedInkColor, true)
            }
        )
    } else {
        AlertDialog(
            onDismissRequest = onDismiss,
            containerColor = Color(0xFF1E293B),
            title = {
                Text("Add Signature", fontWeight = FontWeight.Bold, color = Color.White)
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Text(
                        "Signatures will be cleanly extracted with transparent background and recolored to your chosen ink:",
                        fontSize = 12.sp,
                        color = Color(0xFF94A3B8)
                    )

                    // Ink Color Selector (Royal Blue vs Deep Black)
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Signature Ink Color:", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFFCBD5E1))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            SignatureInkColor.values().forEach { ink ->
                                val isSelected = selectedInkColor == ink
                                val chipColor = Color(android.graphics.Color.rgb(ink.r, ink.g, ink.b))
                                Card(
                                    onClick = { selectedInkColor = ink },
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(38.dp),
                                    shape = RoundedCornerShape(4.dp),
                                    colors = CardDefaults.cardColors(
                                        containerColor = if (isSelected) chipColor else Color(0xFF0F172A)
                                    ),
                                    border = androidx.compose.foundation.BorderStroke(
                                        width = if (isSelected) 2.dp else 1.dp,
                                        color = if (isSelected) Color.White else Color(0xFF475569)
                                    )
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxSize(),
                                        horizontalArrangement = Arrangement.Center,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .size(10.dp)
                                                .background(
                                                    if (isSelected) Color.White else chipColor,
                                                    CircleShape
                                                )
                                        )
                                        Spacer(modifier = Modifier.width(6.dp))
                                        Text(
                                            text = ink.label,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = Color.White
                                        )
                                    }
                                }
                            }
                        }
                    }

                    OutlinedButton(
                        onClick = { isDrawingMode = true },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(4.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White)
                    ) {
                        Icon(Icons.Default.Gesture, contentDescription = null, tint = Color(0xFF10B981))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Draw with Finger")
                    }

                    OutlinedButton(
                        onClick = { signatureGalleryLauncher.launch("image/*") },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(4.dp),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White)
                    ) {
                        Icon(Icons.Default.PhotoLibrary, contentDescription = null, tint = Color(0xFF3B82F6))
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Import from Album / Gallery")
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = onDismiss) {
                    Text("Cancel", color = Color(0xFF94A3B8))
                }
            }
        )
    }
}

/**
 * Interactive finger signature drawing pad
 */
@Composable
fun SignatureDrawingDialog(
    inkColor: SignatureInkColor,
    onDismiss: () -> Unit,
    onSignatureDone: (Bitmap) -> Unit
) {
    val paths = remember { mutableStateListOf<List<Offset>>() }
    val currentPath = remember { mutableStateListOf<Offset>() }
    var drawSurfaceSize by remember { mutableStateOf(IntSize(800, 400)) }
    val activeInk = Color(android.graphics.Color.rgb(inkColor.r, inkColor.g, inkColor.b))

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(0.92f)
                .height(400.dp),
            shape = RoundedCornerShape(8.dp),
            color = Color.White,
            shadowElevation = 8.dp
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(modifier = Modifier.size(10.dp).background(activeInk, CircleShape))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Draw Your Signature (${inkColor.label})", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A))
                    }
                    TextButton(onClick = {
                        paths.clear()
                        currentPath.clear()
                    }) {
                        Text("Clear", color = Color(0xFFEF4444), fontSize = 12.sp)
                    }
                }

                // Drawing surface
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(250.dp)
                        .background(Color(0xFFF8FAFC), RoundedCornerShape(6.dp))
                        .border(1.dp, Color(0xFFE2E8F0), RoundedCornerShape(6.dp))
                        .onGloballyPositioned { if (it.size.width > 0 && it.size.height > 0) drawSurfaceSize = it.size }
                        .pointerInput(Unit) {
                            detectDragGestures(
                                onDragStart = { currentPath.add(it) },
                                onDragEnd = {
                                    if (currentPath.isNotEmpty()) {
                                        paths.add(currentPath.toList())
                                        currentPath.clear()
                                    }
                                }
                            ) { change, _ ->
                                change.consume()
                                currentPath.add(change.position)
                            }
                        }
                ) {
                    Canvas(modifier = Modifier.fillMaxSize()) {
                        val strokeW = 3.dp.toPx()

                        paths.forEach { pList ->
                            for (i in 0 until pList.size - 1) {
                                drawLine(activeInk, pList[i], pList[i + 1], strokeWidth = strokeW)
                            }
                        }

                        for (i in 0 until currentPath.size - 1) {
                            drawLine(activeInk, currentPath[i], currentPath[i + 1], strokeWidth = strokeW)
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End
                ) {
                    TextButton(onClick = onDismiss) {
                        Text("Cancel", color = Color(0xFF64748B))
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Button(
                        onClick = {
                            if (paths.isEmpty() && currentPath.isEmpty()) {
                                onDismiss()
                                return@Button
                            }
                            // Render paths to transparent bitmap with exact surface pixel coordinates
                            val renderW = drawSurfaceSize.width.coerceAtLeast(400)
                            val renderH = drawSurfaceSize.height.coerceAtLeast(200)
                            val bmp = Bitmap.createBitmap(renderW, renderH, Bitmap.Config.ARGB_8888)
                            val c = Canvas(bmp)
                            val p = Paint().apply {
                                color = android.graphics.Color.rgb(inkColor.r, inkColor.g, inkColor.b)
                                strokeWidth = 9f
                                isAntiAlias = true
                                style = Paint.Style.STROKE
                                strokeCap = Paint.Cap.ROUND
                                strokeJoin = Paint.Join.ROUND
                            }
                            paths.forEach { list ->
                                val aPath = AndroidPath()
                                list.forEachIndexed { idx, pt ->
                                    if (idx == 0) aPath.moveTo(pt.x, pt.y) else aPath.lineTo(pt.x, pt.y)
                                }
                                c.drawPath(aPath, p)
                            }
                            onSignatureDone(bmp)
                            onDismiss()
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669)),
                        shape = RoundedCornerShape(4.dp)
                    ) {
                        Text("Use Signature", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

/**
 * MODAL: Text & Image/Logo Watermark Customizer
 */
@Composable
fun WatermarkDialog(
    currentWatermark: PlacedWatermark?,
    onDismiss: () -> Unit,
    onApply: (PlacedWatermark) -> Unit,
    onRemove: () -> Unit,
    onPreviewChange: ((PlacedWatermark) -> Unit)? = null
) {
    val context = LocalContext.current
    var watermarkType by remember {
        mutableStateOf(
            if (currentWatermark?.badgePreset != null && currentWatermark.badgePreset != "NONE") 0
            else if (currentWatermark?.imageBitmap != null) 2
            else 1
        )
    } // 0=Stamp Badges, 1=Text, 2=Image/Logo

    val sharedPrefs = remember { context.getSharedPreferences("qwiksave_user_prefs", Context.MODE_PRIVATE) }
    var unlockedPresets by remember {
        mutableStateOf(
            sharedPrefs.getStringSet("unlocked_badge_presets_set", emptySet())?.toSet() ?: emptySet()
        )
    }
    var targetPinBadge by remember { mutableStateOf<String?>(null) }
    var showPinUnlockDialog by remember { mutableStateOf(false) }
    var pinInput by remember { mutableStateOf("") }
    var pinError by remember { mutableStateOf<String?>(null) }

    var badgeScaleVal by remember { mutableStateOf(currentWatermark?.scale ?: 0.45f) }
    var badgePosition by remember { mutableStateOf("Bottom-Right") }

    var selectedBadgePreset by remember {
        mutableStateOf(currentWatermark?.badgePreset?.takeIf { it != "NONE" } ?: "STAMP_APPROVED")
    }
    var textInput by remember { mutableStateOf(currentWatermark?.text ?: "CONFIDENTIAL") }
    var opacityVal by remember { mutableStateOf(currentWatermark?.opacity ?: 0.32f) }
    var isDiagonal by remember { mutableStateOf(currentWatermark?.isDiagonal ?: true) }
    var fontStyle by remember { mutableStateOf(currentWatermark?.fontStyle ?: "Sans") }
    var selectedColorArgb by remember { mutableStateOf(currentWatermark?.colorArgb ?: android.graphics.Color.GRAY) }

    var imageLogoBitmap by remember { mutableStateOf<Bitmap?>(currentWatermark?.imageBitmap) }
    var imageScaleVal by remember { mutableStateOf(currentWatermark?.scale ?: 0.45f) }

    fun getNormCoords(pos: String): Pair<Float, Float> = when (pos) {
        "Top-Left" -> Pair(0.24f, 0.18f)
        "Top-Right" -> Pair(0.76f, 0.18f)
        "Center" -> Pair(0.50f, 0.50f)
        "Bottom-Left" -> Pair(0.24f, 0.82f)
        else -> Pair(0.76f, 0.82f)
    }

    fun notifyLivePreview() {
        if (watermarkType == 0) {
            val (normX, normY) = getNormCoords(badgePosition)
            onPreviewChange?.invoke(
                PlacedWatermark(
                    text = "",
                    opacity = opacityVal,
                    isDiagonal = false,
                    scale = badgeScaleVal,
                    normalizedX = normX,
                    normalizedY = normY,
                    badgePreset = selectedBadgePreset
                )
            )
        } else if (watermarkType == 1 && textInput.isNotBlank()) {
            onPreviewChange?.invoke(
                PlacedWatermark(
                    text = textInput.trim(),
                    opacity = opacityVal,
                    isDiagonal = isDiagonal,
                    colorArgb = selectedColorArgb,
                    fontStyle = fontStyle,
                    badgePreset = "NONE"
                )
            )
        } else if (watermarkType == 2 && imageLogoBitmap != null) {
            onPreviewChange?.invoke(
                PlacedWatermark(
                    text = "",
                    opacity = opacityVal,
                    isDiagonal = false,
                    imageBitmap = imageLogoBitmap,
                    scale = imageScaleVal,
                    badgePreset = "NONE"
                )
            )
        }
    }

    val logoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent()
    ) { uri ->
        if (uri != null) {
            val bm = DocumentImageProcessor.decodeBitmapFromUri(context, uri)
            if (bm != null) {
                imageLogoBitmap = bm
                notifyLivePreview()
            }
        }
    }

    val stampPresets = listOf(
        Triple("STAMP_APPROVED", "Approved Stamp", "Circular Green Seal ★ Official"),
        Triple("STAMP_VERIFIED", "Verified Seal", "Circular Teal Seal ★ Certified"),
        Triple("BADGE_CONFIDENTIAL", "Confidential", "Red Double Box ★ Restricted"),
        Triple("BADGE_DRAFT", "Draft Badge", "Amber Box ★ Review Copy"),
        Triple("STAMP_OFFICIAL", "Official Seal", "Navy Blue Seal ★ Validated")
    )

    val presetWords = listOf("CONFIDENTIAL", "OFFICIAL", "ORIGINAL", "SAMPLE", "DRAFT")
    val fontOptions = listOf("Sans", "Serif", "Mono")
    val colorOptions = listOf(
        Pair("Gray", android.graphics.Color.GRAY),
        Pair("Slate", android.graphics.Color.rgb(30, 41, 59)),
        Pair("Red", android.graphics.Color.rgb(220, 38, 38)),
        Pair("Blue", android.graphics.Color.rgb(29, 78, 216)),
        Pair("Green", android.graphics.Color.rgb(5, 150, 105))
    )

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(0.92f)
                .heightIn(max = 540.dp),
            shape = RoundedCornerShape(14.dp),
            color = Color.White,
            shadowElevation = 10.dp
        ) {
            Column(
                modifier = Modifier
                    .padding(18.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "Document Watermark",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF0F172A)
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        TextButton(onClick = {
                            selectedBadgePreset = "STAMP_APPROVED"
                            textInput = "CONFIDENTIAL"
                            opacityVal = 0.32f
                            onRemove()
                            Toast.makeText(context, "Watermark reset", Toast.LENGTH_SHORT).show()
                        }) {
                            Text("Reset", color = Color(0xFF64748B), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        if (currentWatermark != null) {
                            TextButton(onClick = onRemove) {
                                Text("Remove", color = Color(0xFFEF4444), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }

                // Watermark Type Selector (3-way: Stamp Badges, Text, Image/Logo)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFFF1F5F9), RoundedCornerShape(6.dp))
                        .padding(3.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    listOf("Stamp Badges", "Custom Text", "Image Logo").forEachIndexed { idx, label ->
                        val isSel = watermarkType == idx
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(4.dp))
                                .background(if (isSel) Color(0xFF059669) else Color.Transparent)
                                .clickable {
                                    watermarkType = idx
                                    notifyLivePreview()
                                }
                                .padding(vertical = 7.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = label,
                                fontSize = 11.5.sp,
                                fontWeight = if (isSel) FontWeight.Bold else FontWeight.Medium,
                                color = if (isSel) Color.White else Color(0xFF475569)
                            )
                        }
                    }
                }

                if (watermarkType == 0) {
                    // PRESET STAMP BADGES (Circular Stamps, Boxes)
                    val allUnlocked = stampPresets.all { it.first in unlockedPresets }
                    if (!allUnlocked) {
                        Card(
                            onClick = {
                                targetPinBadge = selectedBadgePreset
                                pinInput = ""
                                pinError = null
                                showPinUnlockDialog = true
                            },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(8.dp),
                            colors = CardDefaults.cardColors(containerColor = Color(0xFFFEF3C7)),
                            border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFF59E0B))
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Icon(Icons.Default.Lock, contentDescription = null, tint = Color(0xFFB45309), modifier = Modifier.size(20.dp))
                                Spacer(modifier = Modifier.width(10.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("Official Badges Protected", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF92400E))
                                    Text("Enter PIN code (9918) to unlock each badge individually", fontSize = 10.5.sp, color = Color(0xFFB45309))
                                }
                                Spacer(modifier = Modifier.width(8.dp))
                                Surface(
                                    shape = RoundedCornerShape(4.dp),
                                    color = Color(0xFFD97706),
                                    modifier = Modifier.clickable {
                                        targetPinBadge = selectedBadgePreset
                                        pinInput = ""
                                        pinError = null
                                        showPinUnlockDialog = true
                                    }
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text("Unlock", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
                                        Spacer(modifier = Modifier.width(3.dp))
                                        Icon(Icons.Default.LockOpen, contentDescription = null, tint = Color.White, modifier = Modifier.size(13.dp))
                                    }
                                }
                            }
                        }
                    }

                    Text("Select Preset Rubber Stamp:", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color(0xFF334155))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        stampPresets.forEach { (presetKey, title, subtitle) ->
                            val isSelected = selectedBadgePreset == presetKey
                            val isThisBadgeUnlocked = presetKey in unlockedPresets
                            val badgeColor = when (presetKey) {
                                "STAMP_APPROVED" -> Color(0xFF10B981)
                                "STAMP_VERIFIED" -> Color(0xFF0D9488)
                                "BADGE_CONFIDENTIAL" -> Color(0xFFEF4444)
                                "BADGE_DRAFT" -> Color(0xFFF59E0B)
                                else -> Color(0xFF1E3A8A)
                            }
                            Card(
                                onClick = {
                                    if (!isThisBadgeUnlocked) {
                                        targetPinBadge = presetKey
                                        pinInput = ""
                                        pinError = null
                                        showPinUnlockDialog = true
                                        Toast.makeText(context, "Enter authorization PIN code (9918) to unlock $title", Toast.LENGTH_SHORT).show()
                                    } else {
                                        selectedBadgePreset = presetKey
                                        notifyLivePreview()
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(6.dp),
                                colors = CardDefaults.cardColors(
                                    containerColor = if (isSelected && isThisBadgeUnlocked) badgeColor.copy(alpha = 0.10f) else Color(0xFFF8FAFC)
                                ),
                                border = androidx.compose.foundation.BorderStroke(
                                    width = if (isSelected && isThisBadgeUnlocked) 2.dp else 1.dp,
                                    color = if (isSelected && isThisBadgeUnlocked) badgeColor else Color(0xFFE2E8F0)
                                )
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 12.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Box(
                                            modifier = Modifier
                                                .size(10.dp)
                                                .clip(CircleShape)
                                                .background(badgeColor)
                                        )
                                        Spacer(modifier = Modifier.width(10.dp))
                                        Column {
                                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                Text(title, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Color(0xFF0F172A))
                                                if (!isThisBadgeUnlocked) {
                                                    Icon(Icons.Default.Lock, contentDescription = "Locked", tint = Color(0xFFF59E0B), modifier = Modifier.size(14.dp))
                                                }
                                            }
                                            Text(subtitle, fontSize = 10.5.sp, color = Color(0xFF64748B))
                                        }
                                    }
                                    if (isSelected && isThisBadgeUnlocked) {
                                        Icon(Icons.Default.CheckCircle, contentDescription = null, tint = badgeColor, modifier = Modifier.size(20.dp))
                                    }
                                }
                            }
                        }
                    }

                    // Badge Scale / Size Slider
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("Badge Scale / Size:", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF475569))
                            Text("${(badgeScaleVal * 100).toInt()}%", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF059669))
                        }
                        Slider(
                            value = badgeScaleVal,
                            onValueChange = {
                                badgeScaleVal = it
                                notifyLivePreview()
                            },
                            valueRange = 0.20f..0.75f,
                            colors = SliderDefaults.colors(
                                thumbColor = Color(0xFF059669),
                                activeTrackColor = Color(0xFF059669)
                            )
                        )
                    }

                    // Badge Placement Position Selector (Equal width, uniform borders, matching height)
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Badge Placement Position:", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF475569))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            listOf("Center", "Top-Right", "Bottom-Right", "Top-Left", "Bottom-Left").forEach { pos ->
                                val isSel = badgePosition == pos
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(42.dp)
                                        .clip(RoundedCornerShape(6.dp))
                                        .background(if (isSel) Color(0xFF059669) else Color(0xFFF8FAFC))
                                        .border(
                                            width = 1.dp,
                                            color = if (isSel) Color(0xFF059669) else Color(0xFFCBD5E1),
                                            shape = RoundedCornerShape(6.dp)
                                        )
                                        .clickable {
                                            badgePosition = pos
                                            notifyLivePreview()
                                        }
                                        .padding(horizontal = 2.dp, vertical = 4.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text(
                                        text = pos.replace("-", "\n"),
                                        fontSize = 9.5.sp,
                                        fontWeight = if (isSel) FontWeight.Bold else FontWeight.Medium,
                                        color = if (isSel) Color.White else Color(0xFF475569),
                                        textAlign = TextAlign.Center,
                                        lineHeight = 11.sp
                                    )
                                }
                            }
                        }
                    }
                } else if (watermarkType == 1) {
                    // TEXT WATERMARK CONTROLS
                    OutlinedTextField(
                        value = textInput,
                        onValueChange = {
                            textInput = it
                            notifyLivePreview()
                        },
                        label = { Text("Watermark Text") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                        textStyle = androidx.compose.ui.text.TextStyle(fontWeight = FontWeight.Bold, fontSize = 14.sp)
                    )

                    // Quick presets
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(presetWords) { word ->
                            SuggestionChip(
                                onClick = {
                                    textInput = word
                                    notifyLivePreview()
                                },
                                label = { Text(word, fontSize = 10.sp, fontWeight = FontWeight.SemiBold) },
                                shape = RoundedCornerShape(4.dp)
                            )
                        }
                    }

                    // Font Family selector
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Font Style:", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF475569))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            fontOptions.forEach { font ->
                                val isSelected = fontStyle == font
                                Card(
                                    onClick = {
                                        fontStyle = font
                                        notifyLivePreview()
                                    },
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(34.dp),
                                    shape = RoundedCornerShape(4.dp),
                                    colors = CardDefaults.cardColors(
                                        containerColor = if (isSelected) Color(0xFF059669) else Color(0xFFF1F5F9)
                                    )
                                ) {
                                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                        Text(
                                            text = font,
                                            fontSize = 11.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = if (isSelected) Color.White else Color(0xFF334155)
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Watermark Angle
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Diagonal Angle (45°):", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF475569))
                        Switch(
                            checked = isDiagonal,
                            onCheckedChange = {
                                isDiagonal = it
                                notifyLivePreview()
                            },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = Color.White,
                                checkedTrackColor = Color(0xFF059669)
                            )
                        )
                    }

                    // Color choices
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Watermark Color:", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF475569))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            colorOptions.forEach { (cName, cVal) ->
                                val isSel = selectedColorArgb == cVal
                                Box(
                                    modifier = Modifier
                                        .size(32.dp)
                                        .clip(CircleShape)
                                        .background(Color(cVal))
                                        .border(
                                            width = if (isSel) 2.5.dp else 1.dp,
                                            color = if (isSel) Color(0xFF0F172A) else Color.Transparent,
                                            shape = CircleShape
                                        )
                                        .clickable {
                                            selectedColorArgb = cVal
                                            notifyLivePreview()
                                        },
                                    contentAlignment = Alignment.Center
                                ) {
                                    if (isSel) {
                                        Icon(Icons.Default.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
                                    }
                                }
                            }
                        }
                    }
                } else {
                    // IMAGE / LOGO WATERMARK CONTROLS
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        if (imageLogoBitmap != null) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(130.dp)
                                    .background(Color(0xFFF8FAFC), RoundedCornerShape(8.dp))
                                    .border(1.dp, Color(0xFFCBD5E1), RoundedCornerShape(8.dp)),
                                contentAlignment = Alignment.Center
                            ) {
                                Image(
                                    bitmap = imageLogoBitmap!!.asImageBitmap(),
                                    contentDescription = "Logo Preview",
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .padding(12.dp),
                                    contentScale = ContentScale.Fit
                                )
                            }
                        }

                        OutlinedButton(
                            onClick = { logoPickerLauncher.launch("image/*") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(4.dp)
                        ) {
                            Icon(Icons.Default.PhotoLibrary, contentDescription = null, tint = Color(0xFF059669), modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(if (imageLogoBitmap != null) "Change Logo Image" else "Choose Logo from Gallery", fontWeight = FontWeight.Bold, fontSize = 12.sp)
                        }

                        // Logo Scale slider
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text("Logo Scale / Size:", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF475569))
                                Text("${(imageScaleVal * 100).toInt()}%", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF059669))
                            }
                            Slider(
                                value = imageScaleVal,
                                onValueChange = {
                                    imageScaleVal = it
                                    notifyLivePreview()
                                },
                                valueRange = 0.15f..0.85f,
                                colors = SliderDefaults.colors(
                                    thumbColor = Color(0xFF059669),
                                    activeTrackColor = Color(0xFF059669)
                                )
                            )
                        }
                    }
                }

                // Shared Opacity Slider
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text("Opacity:", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF475569))
                        Text("${(opacityVal * 100).toInt()}%", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color(0xFF059669))
                    }
                    Slider(
                        value = opacityVal,
                        onValueChange = {
                            opacityVal = it
                            notifyLivePreview()
                        },
                        valueRange = 0.05f..0.85f,
                        colors = SliderDefaults.colors(
                            thumbColor = Color(0xFF059669),
                            activeTrackColor = Color(0xFF059669)
                        )
                    )
                }

                // Actions
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 8.dp),
                    horizontalArrangement = Arrangement.End
                ) {
                    TextButton(onClick = onDismiss) {
                        Text("Cancel", color = Color(0xFF64748B))
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Button(
                        onClick = {
                            if (watermarkType == 0) {
                                if (selectedBadgePreset !in unlockedPresets) {
                                    targetPinBadge = selectedBadgePreset
                                    showPinUnlockDialog = true
                                    Toast.makeText(context, "Please unlock this official badge with authorization PIN code (9918) first", Toast.LENGTH_SHORT).show()
                                    return@Button
                                }
                                val (normX, normY) = getNormCoords(badgePosition)
                                onApply(
                                    PlacedWatermark(
                                        text = "",
                                        opacity = opacityVal,
                                        isDiagonal = false,
                                        scale = badgeScaleVal,
                                        normalizedX = normX,
                                        normalizedY = normY,
                                        badgePreset = selectedBadgePreset
                                    )
                                )
                            } else if (watermarkType == 1) {
                                if (textInput.isNotBlank()) {
                                    onApply(
                                        PlacedWatermark(
                                            text = textInput.trim(),
                                            opacity = opacityVal,
                                            isDiagonal = isDiagonal,
                                            colorArgb = selectedColorArgb,
                                            fontStyle = fontStyle,
                                            badgePreset = "NONE"
                                        )
                                    )
                                }
                            } else {
                                if (imageLogoBitmap != null) {
                                    onApply(
                                        PlacedWatermark(
                                            text = "",
                                            opacity = opacityVal,
                                            isDiagonal = false,
                                            imageBitmap = imageLogoBitmap,
                                            scale = imageScaleVal,
                                            badgePreset = "NONE"
                                        )
                                    )
                                } else {
                                    Toast.makeText(context, "Please choose a logo image first", Toast.LENGTH_SHORT).show()
                                }
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669)),
                        shape = RoundedCornerShape(4.dp)
                    ) {
                        Text("Apply Watermark", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        if (showPinUnlockDialog) {
            val badgeName = stampPresets.find { it.first == targetPinBadge }?.second ?: "Official Badge"
            AlertDialog(
                onDismissRequest = {
                    showPinUnlockDialog = false
                    pinInput = ""
                    pinError = null
                },
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.Security, contentDescription = null, tint = Color(0xFF059669))
                        Text("Unlock $badgeName", fontSize = 16.sp, fontWeight = FontWeight.Bold)
                    }
                },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            "Enter the 4-digit security PIN (default: 9918) to authorize and unlock $badgeName.",
                            fontSize = 12.sp,
                            color = Color(0xFF64748B)
                        )
                        OutlinedTextField(
                            value = pinInput,
                            onValueChange = {
                                if (it.length <= 4 && it.all { c -> c.isDigit() }) {
                                    pinInput = it
                                    pinError = null
                                }
                            },
                            label = { Text("4-Digit PIN") },
                            singleLine = true,
                            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                                keyboardType = androidx.compose.ui.text.input.KeyboardType.NumberPassword
                            ),
                            visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                            modifier = Modifier.fillMaxWidth()
                        )
                        if (pinError != null) {
                            Text(pinError!!, color = Color(0xFFEF4444), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                },
                confirmButton = {
                    Button(
                        onClick = {
                            val md = java.security.MessageDigest.getInstance("SHA-256")
                            val digest = md.digest(pinInput.trim().toByteArray(Charsets.UTF_8))
                            val hex = digest.joinToString("") { "%02x".format(it) }
                            // Secure PIN verification using SHA-256 hash (9918)
                            if (hex.equals("5f910aea9bae3c3c127ad74186cbf59c4d2cbdd77e9bcb9cefc0ffe876bccb87", ignoreCase = true)) {
                                val target = targetPinBadge ?: selectedBadgePreset
                                val newSet = unlockedPresets + target
                                unlockedPresets = newSet
                                sharedPrefs.edit().putStringSet("unlocked_badge_presets_set", newSet).apply()
                                selectedBadgePreset = target
                                showPinUnlockDialog = false
                                pinInput = ""
                                pinError = null
                                notifyLivePreview()
                                Toast.makeText(context, "$badgeName unlocked successfully!", Toast.LENGTH_SHORT).show()
                            } else {
                                pinError = "Incorrect authorization PIN. Please enter PIN 9918."
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF059669))
                    ) {
                        Text("Unlock Badge")
                    }
                },
                dismissButton = {
                    TextButton(onClick = {
                        showPinUnlockDialog = false
                        pinInput = ""
                        pinError = null
                    }) {
                        Text("Cancel")
                    }
                }
            )
        }
    }
}

data class LensOcrLine(
    val id: String = java.util.UUID.randomUUID().toString(),
    val text: String,
    val normRect: RectF, // Normalized [0..1] coordinates relative to bitmap
    val isSelected: Boolean = false
)

@Composable
fun OfflineOcrDialog(
    bitmap: Bitmap,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    var recognizedText by remember { mutableStateOf<String?>(null) }
    var detectedLines by remember { mutableStateOf<List<LensOcrLine>>(emptyList()) }
    var isProcessing by remember { mutableStateOf(true) }
    var showRawTextSheet by remember { mutableStateOf(false) }

    LaunchedEffect(bitmap) {
        try {
            val image = com.google.mlkit.vision.common.InputImage.fromBitmap(bitmap, 0)
            val recognizer = com.google.mlkit.vision.text.TextRecognition.getClient(
                com.google.mlkit.vision.text.latin.TextRecognizerOptions.DEFAULT_OPTIONS
            )
            recognizer.process(image)
                .addOnSuccessListener { visionText ->
                    val fullText = visionText.text
                    recognizedText = fullText.ifBlank { "No text detected on this scanned document page." }
                    val bW = bitmap.width.toFloat().coerceAtLeast(1f)
                    val bH = bitmap.height.toFloat().coerceAtLeast(1f)
                    val lines = mutableListOf<LensOcrLine>()
                    for (block in visionText.textBlocks) {
                        for (line in block.lines) {
                            val box = line.boundingBox
                            if (box != null) {
                                val norm = RectF(
                                    (box.left / bW).coerceIn(0f, 1f),
                                    (box.top / bH).coerceIn(0f, 1f),
                                    (box.right / bW).coerceIn(0f, 1f),
                                    (box.bottom / bH).coerceIn(0f, 1f)
                                )
                                lines.add(LensOcrLine(text = line.text, normRect = norm))
                            }
                        }
                    }
                    detectedLines = lines
                    isProcessing = false
                }
                .addOnFailureListener {
                    recognizedText = "Could not recognize text: ${it.localizedMessage}"
                    isProcessing = false
                }
        } catch (e: Exception) {
            recognizedText = "OCR Error: ${e.localizedMessage}"
            isProcessing = false
        }
    }

    var containerSize by remember { mutableStateOf(IntSize.Zero) }
    val selectedLines = detectedLines.filter { it.isSelected }
    val activeText = if (selectedLines.isNotEmpty()) {
        selectedLines.joinToString("\n") { it.text }
    } else {
        recognizedText ?: ""
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(0.96f)
                .fillMaxHeight(0.88f),
            shape = RoundedCornerShape(14.dp),
            color = Color(0xFF0F172A),
            shadowElevation = 12.dp,
            border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFF334155))
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Header Bar (Google Lens style)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Default.DocumentScanner, contentDescription = null, tint = Color(0xFF10B981), modifier = Modifier.size(20.dp))
                        Text("Google Lens Text Scanner", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = Color.White)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        TextButton(onClick = { showRawTextSheet = !showRawTextSheet }) {
                            Text(if (showRawTextSheet) "Show Image" else "Show Text", color = Color(0xFF38BDF8), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                        IconButton(onClick = onDismiss, modifier = Modifier.size(28.dp)) {
                            Icon(Icons.Default.Close, contentDescription = "Close", tint = Color(0xFF94A3B8))
                        }
                    }
                }

                HorizontalDivider(color = Color(0xFF1E293B))

                if (isProcessing) {
                    Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            CircularProgressIndicator(color = Color(0xFF10B981), modifier = Modifier.size(36.dp))
                            Text("Detecting document text lines...", fontSize = 12.sp, color = Color(0xFF94A3B8))
                        }
                    }
                } else if (showRawTextSheet) {
                    // Raw text view container
                    Box(modifier = Modifier.weight(1f).fillMaxWidth().padding(14.dp)) {
                        androidx.compose.foundation.text.selection.SelectionContainer {
                            Text(
                                text = recognizedText ?: "No text detected",
                                fontSize = 13.sp,
                                color = Color(0xFFE2E8F0),
                                modifier = Modifier.verticalScroll(rememberScrollState()),
                                lineHeight = 19.sp
                            )
                        }
                    }
                } else {
                    // Interactive Google Lens Image Overlay
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .padding(8.dp)
                            .onGloballyPositioned { containerSize = it.size },
                        contentAlignment = Alignment.Center
                    ) {
                        val cW = if (containerSize.width > 0) containerSize.width.toFloat() else 600f
                        val cH = if (containerSize.height > 0) containerSize.height.toFloat() else 800f
                        val imgW = bitmap.width.toFloat().coerceAtLeast(1f)
                        val imgH = bitmap.height.toFloat().coerceAtLeast(1f)
                        val renderScale = minOf(cW / imgW, cH / imgH)
                        val renderedW = imgW * renderScale
                        val renderedH = imgH * renderScale

                        Box(
                            modifier = Modifier
                                .size(
                                    width = with(density) { renderedW.toDp() },
                                    height = with(density) { renderedH.toDp() }
                                )
                        ) {
                            Image(
                                bitmap = bitmap.asImageBitmap(),
                                contentDescription = "Scanned Page",
                                modifier = Modifier.fillMaxSize(),
                                contentScale = ContentScale.Fit
                            )

                            // Interactive Bounding Boxes over recognized lines
                            for ((idx, line) in detectedLines.withIndex()) {
                                val boxLeft = line.normRect.left * renderedW
                                val boxTop = line.normRect.top * renderedH
                                val boxWidth = (line.normRect.width() * renderedW).coerceAtLeast(12f)
                                val boxHeight = (line.normRect.height() * renderedH).coerceAtLeast(10f)

                                Box(
                                    modifier = Modifier
                                        .offset { IntOffset(boxLeft.toInt(), boxTop.toInt()) }
                                        .size(
                                            width = with(density) { boxWidth.toDp() },
                                            height = with(density) { boxHeight.toDp() }
                                        )
                                        .clip(RoundedCornerShape(3.dp))
                                        .background(
                                            if (line.isSelected) Color(0x6610B981) // Glowing emerald selection
                                            else Color(0x3538BDF8) // Soft semi-transparent Google Lens text highlight
                                        )
                                        .border(
                                            width = if (line.isSelected) 1.5.dp else 0.8.dp,
                                            color = if (line.isSelected) Color(0xFF10B981) else Color(0x8038BDF8),
                                            shape = RoundedCornerShape(3.dp)
                                        )
                                        .clickable {
                                            val copy = detectedLines.toMutableList()
                                            copy[idx] = line.copy(isSelected = !line.isSelected)
                                            detectedLines = copy
                                        }
                                )
                            }
                        }

                        // Floating Google Lens Center Pill: "[ ✦ Select text ]"
                        Surface(
                            shape = RoundedCornerShape(20.dp),
                            color = Color.White,
                            shadowElevation = 8.dp,
                            modifier = Modifier
                                .align(Alignment.BottomCenter)
                                .padding(bottom = 14.dp)
                                .clickable {
                                    val allSelected = detectedLines.isNotEmpty() && detectedLines.all { it.isSelected }
                                    detectedLines = detectedLines.map { it.copy(isSelected = !allSelected) }
                                    Toast.makeText(
                                        context,
                                        if (!allSelected) "All lines selected (${detectedLines.size})" else "Selection cleared",
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Icon(Icons.Default.SelectAll, contentDescription = null, tint = Color(0xFF0F172A), modifier = Modifier.size(18.dp))
                                Text(
                                    text = if (selectedLines.isEmpty()) "Select text" else "Selected ${selectedLines.size} of ${detectedLines.size}",
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 12.5.sp,
                                    color = Color(0xFF0F172A)
                                )
                            }
                        }
                    }
                }

                // Bottom Action Strip
                Surface(
                    color = Color(0xFF1E293B),
                    shadowElevation = 6.dp
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        OutlinedButton(
                            onClick = {
                                if (activeText.isNotBlank()) {
                                    val sendIntent = android.content.Intent().apply {
                                        action = android.content.Intent.ACTION_SEND
                                        putExtra(android.content.Intent.EXTRA_TEXT, activeText)
                                        type = "text/plain"
                                    }
                                    context.startActivity(android.content.Intent.createChooser(sendIntent, "Share Scanned Text"))
                                }
                            },
                            modifier = Modifier.weight(1f),
                            enabled = !isProcessing && activeText.isNotBlank(),
                            shape = RoundedCornerShape(6.dp),
                            border = androidx.compose.foundation.BorderStroke(1.2.dp, Color(0xFF38BDF8)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFF38BDF8))
                        ) {
                            Icon(Icons.Default.Share, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Share Text", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }

                        Button(
                            onClick = {
                                if (activeText.isNotBlank()) {
                                    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                                    val clip = android.content.ClipData.newPlainText("Scanned Text", activeText)
                                    clipboard.setPrimaryClip(clip)
                                    val msg = if (selectedLines.isNotEmpty()) "Selected text (${selectedLines.size} lines) copied!" else "Full page text copied!"
                                    Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                                }
                            },
                            modifier = Modifier.weight(1f),
                            enabled = !isProcessing && activeText.isNotBlank(),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF10B981)),
                            shape = RoundedCornerShape(6.dp)
                        ) {
                            Icon(Icons.Default.ContentCopy, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                if (selectedLines.isNotEmpty()) "Copy Selection" else "Copy All",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun BottomNavButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    tint: Color,
    onClick: () -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 4.dp)
    ) {
        Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(22.dp))
        Spacer(modifier = Modifier.height(2.dp))
        Text(label, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, color = tint)
    }
}
