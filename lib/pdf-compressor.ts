import { PDFDocument } from 'pdf-lib';

export type CompressionLevel = 'extreme' | 'recommended' | 'low';

export interface CompressionProgress {
  currentPage: number;
  totalPages: number;
  stage: string;
  percent: number;
}

export interface CompressionResult {
  blob: Blob;
  originalSize: number;
  compressedSize: number;
  method: 'hybrid-recompress' | 'structural' | 'already-optimal';
}

const PRESETS: Record<
  CompressionLevel,
  { scale: number; maxDimPx: number; jpegQuality: number }
> = {
  low: { scale: 1.65, maxDimPx: 1750, jpegQuality: 0.82 },
  recommended: { scale: 1.35, maxDimPx: 1350, jpegQuality: 0.62 },
  extreme: { scale: 1.05, maxDimPx: 1050, jpegQuality: 0.42 },
};

async function loadPdfJs(): Promise<any> {
  if (typeof window === 'undefined') return null;
  if ((window as any).pdfjsLib) return (window as any).pdfjsLib;
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    script.onload = () => {
      (window as any).pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      resolve(true);
    };
    script.onerror = reject;
    document.head.appendChild(script);
  });
  return (window as any).pdfjsLib;
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode compressed page image'));
          return;
        }
        const ab = await blob.arrayBuffer();
        resolve(new Uint8Array(ab));
      },
      'image/jpeg',
      quality
    );
  });
}

async function runRecompressPass(
  pdfJsDoc: any,
  srcDoc: PDFDocument,
  originalSize: number,
  preset: { scale: number; maxDimPx: number; jpegQuality: number },
  forceRasterizeAll: boolean,
  onProgress?: (p: CompressionProgress) => void
): Promise<Uint8Array> {
  const numPages: number = pdfJsDoc.numPages;
  const outDoc = await PDFDocument.create();
  const avgOriginalPerPage = originalSize / Math.max(1, numPages);
  const opsLib = (window as any).pdfjsLib?.OPS || {};

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    onProgress?.({
      currentPage: pageNum,
      totalPages: numPages,
      stage: `Optimizing page ${pageNum} of ${numPages}...`,
      percent: Math.min(95, Math.round((pageNum / numPages) * 90) + 5),
    });

    const page = await pdfJsDoc.getPage(pageNum);
    const origViewport = page.getViewport({ scale: 1.0 });

    // Check if this page contains embedded raster images or complex XObjects
    let hasRasterImages = forceRasterizeAll || avgOriginalPerPage > 75_000;
    if (!hasRasterImages) {
      try {
        const opList = await page.getOperatorList();
        const fnArray: number[] = opList?.fnArray || [];
        const imgOps = new Set([
          opsLib.paintImageXObject,
          opsLib.paintInlineImageXObject,
          opsLib.paintImageMaskXObject,
          opsLib.paintFormXObjectBegin,
          85,
          86,
          87,
        ]);
        hasRasterImages = fnArray.some((fn) => imgOps.has(fn));
      } catch {
        hasRasterImages = true;
      }
    }

    // Preserve pure lightweight vector/text pages directly without rasterizing
    if (!hasRasterImages && avgOriginalPerPage < 65_000) {
      const [copied] = await outDoc.copyPages(srcDoc, [pageNum - 1]);
      outDoc.addPage(copied);
      page.cleanup?.();
      continue;
    }

    const maxEdge = Math.max(origViewport.width, origViewport.height, 1);
    const cappedScale = Math.min(preset.scale, preset.maxDimPx / maxEdge);
    const effectiveScale = Math.max(0.5, cappedScale);
    const renderViewport = page.getViewport({ scale: effectiveScale });

    canvas.width = Math.max(1, Math.round(renderViewport.width));
    canvas.height = Math.max(1, Math.round(renderViewport.height));

    // White background so transparent PDF areas never turn black in JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;
    const jpegBytes = await canvasToJpegBytes(canvas, preset.jpegQuality);

    // If re-encoded JPEG is bigger than original page budget on a small-page PDF, keep vector page
    if (!forceRasterizeAll && avgOriginalPerPage < 100_000 && jpegBytes.byteLength > avgOriginalPerPage * 0.95) {
      const [copied] = await outDoc.copyPages(srcDoc, [pageNum - 1]);
      outDoc.addPage(copied);
    } else {
      const jpgImage = await outDoc.embedJpg(jpegBytes);
      const outPage = outDoc.addPage([origViewport.width, origViewport.height]);
      outPage.drawImage(jpgImage, {
        x: 0,
        y: 0,
        width: origViewport.width,
        height: origViewport.height,
      });
    }

    page.cleanup?.();
    // Yield to browser UI thread so progress updates stay smooth on 100+ page PDFs
    if (pageNum % 3 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  return outDoc.save({ useObjectStreams: true });
}

export async function compressPdfFile(
  file: File,
  level: CompressionLevel,
  onProgress?: (p: CompressionProgress) => void
): Promise<CompressionResult> {
  const originalBuffer = await file.arrayBuffer();
  const originalSize = originalBuffer.byteLength;

  onProgress?.({
    currentPage: 0,
    totalPages: 1,
    stage: 'Analyzing PDF structure & embedded assets...',
    percent: 4,
  });

  // Pass 1: Structural & metadata optimization
  const srcDoc = await PDFDocument.load(originalBuffer, { ignoreEncryption: true });
  srcDoc.setTitle('');
  srcDoc.setAuthor('');
  srcDoc.setSubject('');
  srcDoc.setKeywords([]);
  srcDoc.setProducer('');
  srcDoc.setCreator('');
  const structuralBytes = await srcDoc.save({ useObjectStreams: true });

  // Pass 2: Page & image recompression using pdf.js
  let bestBytes: Uint8Array = structuralBytes;
  let method: CompressionResult['method'] = 'structural';

  try {
    const pdfjsLib = await loadPdfJs();
    if (pdfjsLib) {
      const pdfJsDoc = await pdfjsLib.getDocument({ data: originalBuffer.slice(0) }).promise;
      const preset = PRESETS[level];

      let recompressed = await runRecompressPass(
        pdfJsDoc,
        srcDoc,
        originalSize,
        preset,
        level === 'extreme',
        onProgress
      );

      // Adaptive second pass if a large PDF (>2MB) barely shrank on recommended/extreme
      const reductionRatio = 1 - recompressed.byteLength / originalSize;
      if (originalSize > 2 * 1024 * 1024 && reductionRatio < 0.2 && level !== 'low') {
        const tighter =
          level === 'extreme'
            ? { scale: 0.85, maxDimPx: 880, jpegQuality: 0.34 }
            : { scale: 1.1, maxDimPx: 1120, jpegQuality: 0.5 };
        onProgress?.({
          currentPage: 0,
          totalPages: pdfJsDoc.numPages,
          stage: 'Applying deeper image compression pass...',
          percent: 50,
        });
        const secondPass = await runRecompressPass(
          pdfJsDoc,
          srcDoc,
          originalSize,
          tighter,
          true,
          onProgress
        );
        if (secondPass.byteLength < recompressed.byteLength) {
          recompressed = secondPass;
        }
      }

      if (recompressed.byteLength < bestBytes.byteLength) {
        bestBytes = recompressed;
        method = 'hybrid-recompress';
      }
      pdfJsDoc.destroy?.();
    }
  } catch (err) {
    console.warn('Image recompression fallback to structural compression:', err);
  }

  // Never output a file larger than the original
  if (bestBytes.byteLength >= originalSize) {
    return {
      blob: new Blob([originalBuffer], { type: 'application/pdf' }),
      originalSize,
      compressedSize: originalSize,
      method: 'already-optimal',
    };
  }

  onProgress?.({
    currentPage: 1,
    totalPages: 1,
    stage: 'Finalizing compressed PDF...',
    percent: 100,
  });

  return {
    blob: new Blob([bestBytes as unknown as BlobPart], { type: 'application/pdf' }),
    originalSize,
    compressedSize: bestBytes.byteLength,
    method,
  };
}
