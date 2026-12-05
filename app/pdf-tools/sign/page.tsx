'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { PDFDocument, degrees } from 'pdf-lib';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { CollegeStudyPromo } from '@/components/CollegeStudyPromo';
import { ToolAuthGate } from '@/components/ToolAuthGate';
import { DotLoader } from '@/components/DotLoader';
import {
  PenTool,
  Upload,
  Download,
  Trash2,
  ZoomIn,
  ZoomOut,
  RotateCw,
  ChevronLeft,
  ChevronRight,
  FileText,
  Sparkles,
  CheckCircle2,
  Move,
  SlidersHorizontal,
  Copy,
  Eraser,
} from 'lucide-react';

interface PagePreview {
  pageIndex: number; // 0-based
  dataUrl: string;
  width: number;
  height: number;
}

interface PlacedSignature {
  id: string;
  pageIndex: number;
  x: number; // normalized 0..1 (left)
  y: number; // normalized 0..1 (top)
  w: number; // normalized 0..1 (width relative to page width)
  h: number; // normalized 0..1 (height relative to page height)
  rotation: number; // degrees clockwise (-180..180)
  opacity: number; // 0.3..1
  dataUrl: string; // transparent PNG
}

type InkMode = 'original' | 'black' | 'blue' | 'navy';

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

/**
 * Extracts ONLY the signature strokes from a photo or PDF-rendered canvas,
 * removing paper background cleanly with soft alpha edges and auto-cropping tight bounds.
 */
function extractSignaturePngFromCanvas(
  sourceCanvas: HTMLCanvasElement,
  threshold: number,
  inkMode: InkMode
): { dataUrl: string; aspectRatio: number } | null {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  if (!sw || !sh) return null;

  const sCtx = sourceCanvas.getContext('2d');
  if (!sCtx) return null;
  const imgData = sCtx.getImageData(0, 0, sw, sh);
  const data = imgData.data;

  // Sample border / bright pixels to estimate paper brightness automatically
  const lumSamples: number[] = [];
  const step = Math.max(1, Math.floor((sw * sh) / 5000));
  for (let i = 0; i < data.length; i += 4 * step) {
    if (data[i + 3] > 20) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      lumSamples.push(lum);
    }
  }
  lumSamples.sort((a, b) => a - b);
  const paperLum = lumSamples.length > 0 ? lumSamples[Math.floor(lumSamples.length * 0.85)] : 245;

  // Threshold relative to paper brightness (higher threshold = removes darker background / keeps cleaner ink)
  const cutoff = Math.max(40, Math.min(248, paperLum - (100 - threshold) * 1.45));
  const feather = 28;

  let minX = sw;
  let minY = sh;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const idx = (y * sw + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];

      if (a < 15) {
        data[idx + 3] = 0;
        continue;
      }

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxCh = Math.max(r, g, b);
      const minCh = Math.min(r, g, b);
      const saturation = maxCh - minCh;

      // Keep colored ink (e.g. blue pen) even if slightly lighter, while removing grey/white paper
      const effectiveLum = lum - saturation * 0.35;

      if (effectiveLum >= cutoff) {
        data[idx + 3] = 0;
      } else {
        const strength = Math.min(1, (cutoff - effectiveLum) / feather);
        const newAlpha = Math.round(strength * (a / 255) * 255);
        data[idx + 3] = newAlpha;

        if (inkMode === 'black') {
          data[idx] = 15;
          data[idx + 1] = 23;
          data[idx + 2] = 42;
        } else if (inkMode === 'blue') {
          data[idx] = 29;
          data[idx + 1] = 78;
          data[idx + 2] = 216;
        } else if (inkMode === 'navy') {
          data[idx] = 15;
          data[idx + 1] = 45;
          data[idx + 2] = 120;
        }

        if (newAlpha > 20) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  sCtx.putImageData(imgData, 0, 0);

  const pad = 6;
  const cx = Math.max(0, minX - pad);
  const cy = Math.max(0, minY - pad);
  const cw = Math.min(sw - cx, maxX - minX + 1 + pad * 2);
  const ch = Math.min(sh - cy, maxY - minY + 1 + pad * 2);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(1, cw);
  outCanvas.height = Math.max(1, ch);
  const oCtx = outCanvas.getContext('2d');
  if (!oCtx) return null;

  oCtx.drawImage(sourceCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
  return {
    dataUrl: outCanvas.toDataURL('image/png'),
    aspectRatio: cw / Math.max(1, ch),
  };
}

export default function SignDocumentPage() {
  // Document state
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docType, setDocType] = useState<'pdf' | 'image' | null>(null);
  const [docBytes, setDocBytes] = useState<ArrayBuffer | null>(null);
  const [pages, setPages] = useState<PagePreview[]>([]);
  const [activePageIdx, setActivePageIdx] = useState(0);
  const [zoom, setZoom] = useState(1.25); // Zoomed preview by default
  const [isLoadingDoc, setIsLoadingDoc] = useState(false);

  // Signature source & extraction state
  const [rawSigCanvas, setRawSigCanvas] = useState<HTMLCanvasElement | null>(null);
  const [sigThreshold, setSigThreshold] = useState<number>(62);
  const [inkMode, setInkMode] = useState<InkMode>('original');
  const [extractedSig, setExtractedSig] = useState<{ dataUrl: string; aspectRatio: number } | null>(null);
  const [isExtractingSig, setIsExtractingSig] = useState(false);

  // Draw signature pad modal/tab
  const [sigInputMode, setSigInputMode] = useState<'upload' | 'draw'>('upload');
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);

  // Placed signatures on document pages
  const [placements, setPlacements] = useState<PlacedSignature[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Export state
  const [isExporting, setIsExporting] = useState(false);
  const [signedUrl, setSignedUrl] = useState<string | null>(null);

  const docInputRef = useRef<HTMLInputElement>(null);
  const sigInputRef = useRef<HTMLInputElement>(null);
  const pageContainerRef = useRef<HTMLDivElement>(null);

  // Interaction drag state (move / resize / rotate)
  const interactionRef = useRef<{
    type: 'move' | 'resize' | 'rotate';
    corner?: 'nw' | 'ne' | 'sw' | 'se';
    sigId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origRot: number;
    centerX: number;
    centerY: number;
  } | null>(null);

  const handleDocumentUpload = async (file: File) => {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isImage = file.type.startsWith('image/');
    if (!isPdf && !isImage) {
      alert('Please upload a PDF or image document (JPG, PNG, WEBP).');
      return;
    }

    setIsLoadingDoc(true);
    setSignedUrl(null);
    setPlacements([]);
    setSelectedId(null);
    setActivePageIdx(0);

    try {
      if (isPdf) {
        const ab = await file.arrayBuffer();
        setDocBytes(ab);
        setDocType('pdf');
        setDocFile(file);

        const pdfjsLib = await loadPdfJs();
        const pdfDoc = await pdfjsLib.getDocument({ data: ab.slice(0) }).promise;
        const renderedPages: PagePreview[] = [];

        for (let p = 1; p <= pdfDoc.numPages; p++) {
          const page = await pdfDoc.getPage(p);
          const viewport = page.getViewport({ scale: 2.0 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: ctx, viewport }).promise;
            renderedPages.push({
              pageIndex: p - 1,
              dataUrl: canvas.toDataURL('image/jpeg', 0.92),
              width: viewport.width,
              height: viewport.height,
            });
          }
          page.cleanup?.();
        }
        setPages(renderedPages);
      } else {
        const ab = await file.arrayBuffer();
        setDocBytes(ab);
        setDocType('image');
        setDocFile(file);

        const imgUrl = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((res, rej) => {
          const el = new Image();
          el.onload = () => res(el);
          el.onerror = rej;
          el.src = imgUrl;
        });

        setPages([
          {
            pageIndex: 0,
            dataUrl: imgUrl,
            width: img.naturalWidth || 1000,
            height: img.naturalHeight || 1400,
          },
        ]);
      }
    } catch (err) {
      console.error('Document load error:', err);
      alert('Could not load this document. Make sure PDF is not password-protected.');
    } finally {
      setIsLoadingDoc(false);
    }
  };

  // Re-run signature extraction whenever threshold or ink mode changes
  const runExtractionOnCanvas = useCallback(
    (srcCanvas: HTMLCanvasElement, thresholdVal: number, mode: InkMode, autoPlace = false) => {
      // Clone canvas so non-destructive re-extraction always works
      const copy = document.createElement('canvas');
      copy.width = srcCanvas.width;
      copy.height = srcCanvas.height;
      const cCtx = copy.getContext('2d');
      if (!cCtx) return;
      cCtx.drawImage(srcCanvas, 0, 0);

      const res = extractSignaturePngFromCanvas(copy, thresholdVal, mode);
      if (res) {
        setExtractedSig(res);
        // Update currently selected placement if it came from uploaded signature
        setPlacements((prev) =>
          prev.map((p) => (p.id === selectedId ? { ...p, dataUrl: res.dataUrl } : p))
        );
        if (autoPlace) {
          placeSignatureOnPage(res.dataUrl, res.aspectRatio);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedId, activePageIdx, pages]
  );

  const placeSignatureOnPage = (dataUrl: string, aspectRatio: number) => {
    const activePage = pages[activePageIdx];
    const pageAspect = activePage ? activePage.width / activePage.height : 0.707;
    const normW = 0.26;
    const normH = (normW * pageAspect) / Math.max(0.2, aspectRatio);

    const id = `sig_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newPlacement: PlacedSignature = {
      id,
      pageIndex: activePageIdx,
      x: 0.5 - normW / 2,
      y: 0.72 - normH / 2,
      w: normW,
      h: Math.min(0.45, Math.max(0.04, normH)),
      rotation: 0,
      opacity: 1,
      dataUrl,
    };
    setPlacements((prev) => [...prev, newPlacement]);
    setSelectedId(id);
    setSignedUrl(null);
  };

  const handleSignatureUpload = async (file: File) => {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const isImg = file.type.startsWith('image/');
    if (!isPdf && !isImg) {
      alert('Please upload your signature as an image (PNG, JPG, WEBP) or a PDF.');
      return;
    }

    setIsExtractingSig(true);
    try {
      const canvas = document.createElement('canvas');
      if (isPdf) {
        const ab = await file.arrayBuffer();
        const pdfjsLib = await loadPdfJs();
        const sigPdf = await pdfjsLib.getDocument({ data: ab }).promise;
        const page = await sigPdf.getPage(1);
        const viewport = page.getViewport({ scale: 3.0 });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport }).promise;
        }
      } else {
        const url = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((res, rej) => {
          const el = new Image();
          el.onload = () => res(el);
          el.onerror = rej;
          el.src = url;
        });
        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight, 1));
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
      }

      setRawSigCanvas(canvas);

      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d')?.drawImage(canvas, 0, 0);

      const extracted = extractSignaturePngFromCanvas(copy, sigThreshold, inkMode);
      if (!extracted) {
        alert('Could not detect signature strokes. Try lowering the threshold slider.');
        return;
      }

      setExtractedSig(extracted);
      if (pages.length > 0) {
        placeSignatureOnPage(extracted.dataUrl, extracted.aspectRatio);
      }
    } catch (err) {
      console.error('Signature extraction error:', err);
      alert('Failed to extract signature from file.');
    } finally {
      setIsExtractingSig(false);
    }
  };

  useEffect(() => {
    if (rawSigCanvas) {
      runExtractionOnCanvas(rawSigCanvas, sigThreshold, inkMode, false);
    }
  }, [sigThreshold, inkMode, rawSigCanvas, runExtractionOnCanvas]);

  // Pointer handlers for free move, corner resize, and free rotation
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const state = interactionRef.current;
      const container = pageContainerRef.current;
      if (!state || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxNorm = (e.clientX - state.startClientX) / rect.width;
      const dyNorm = (e.clientY - state.startClientY) / rect.height;

      setPlacements((prev) =>
        prev.map((sig) => {
          if (sig.id !== state.sigId) return sig;

          if (state.type === 'move') {
            return {
              ...sig,
              x: Math.max(-0.15, Math.min(1 - sig.w * 0.25, state.origX + dxNorm)),
              y: Math.max(-0.15, Math.min(1 - sig.h * 0.25, state.origY + dyNorm)),
            };
          }

          if (state.type === 'resize') {
            const aspect = state.origW / Math.max(0.01, state.origH);
            const signX = state.corner === 'nw' || state.corner === 'sw' ? -1 : 1;
            const signY = state.corner === 'nw' || state.corner === 'ne' ? -1 : 1;
            const delta = Math.abs(dxNorm) > Math.abs(dyNorm) ? dxNorm * signX : dyNorm * signY;
            const newW = Math.max(0.04, Math.min(0.95, state.origW + delta));
            const newH = newW / aspect;

            let newX = state.origX;
            let newY = state.origY;
            if (state.corner === 'nw' || state.corner === 'sw') {
              newX = state.origX + (state.origW - newW);
            }
            if (state.corner === 'nw' || state.corner === 'ne') {
              newY = state.origY + (state.origH - newH);
            }
            return { ...sig, x: newX, y: newY, w: newW, h: newH };
          }

          if (state.type === 'rotate') {
            const angleRad = Math.atan2(e.clientY - state.centerY, e.clientX - state.centerX);
            const angleDeg = Math.round((angleRad * 180) / Math.PI + 90);
            const normalized = ((angleDeg + 180) % 360 + 360) % 360 - 180;
            return { ...sig, rotation: normalized };
          }

          return sig;
        })
      );
      setSignedUrl(null);
    };

    const onPointerUp = () => {
      interactionRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  // Draw signature pad helpers
  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    isDrawingRef.current = true;
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.strokeStyle = inkMode === 'blue' ? '#1D4ED8' : inkMode === 'navy' ? '#0F2D78' : '#0F172A';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(
      ((e.clientX - rect.left) / rect.width) * canvas.width,
      ((e.clientY - rect.top) / rect.height) * canvas.height
    );
  };

  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.lineTo(
      ((e.clientX - rect.left) / rect.width) * canvas.width,
      ((e.clientY - rect.top) / rect.height) * canvas.height
    );
    ctx.stroke();
  };

  const endDraw = () => {
    isDrawingRef.current = false;
  };

  const applyDrawnSignature = () => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.getContext('2d')?.drawImage(canvas, 0, 0);
    setRawSigCanvas(copy);

    const extracted = extractSignaturePngFromCanvas(copy, 85, inkMode);
    if (!extracted) {
      alert('Please draw your signature first.');
      return;
    }
    setExtractedSig(extracted);
    if (pages.length > 0) {
      placeSignatureOnPage(extracted.dataUrl, extracted.aspectRatio);
    }
  };

  const clearDrawnSignature = () => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  };

  const selectedSig = placements.find((p) => p.id === selectedId) || null;

  const updateSelectedSig = (patch: Partial<PlacedSignature>) => {
    if (!selectedId) return;
    setPlacements((prev) => prev.map((p) => (p.id === selectedId ? { ...p, ...patch } : p)));
    setSignedUrl(null);
  };

  const duplicateToAllPages = () => {
    if (!selectedSig || pages.length <= 1) return;
    const existingPages = new Set(
      placements.filter((p) => p.dataUrl === selectedSig.dataUrl).map((p) => p.pageIndex)
    );
    const additions: PlacedSignature[] = [];
    for (let i = 0; i < pages.length; i++) {
      if (!existingPages.has(i)) {
        additions.push({
          ...selectedSig,
          id: `sig_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
          pageIndex: i,
        });
      }
    }
    if (additions.length > 0) {
      setPlacements((prev) => [...prev, ...additions]);
      setSignedUrl(null);
    }
  };

  const handleExportSignedPdf = async () => {
    if (!docBytes || !docFile || placements.length === 0) {
      alert('Please upload a document and place at least one signature on a page.');
      return;
    }

    setIsExporting(true);
    try {
      let pdfDoc: PDFDocument;
      if (docType === 'pdf') {
        pdfDoc = await PDFDocument.load(docBytes, { ignoreEncryption: true });
      } else {
        pdfDoc = await PDFDocument.create();
        const isPng = docFile.type === 'image/png' || docFile.name.toLowerCase().endsWith('.png');
        const img = isPng
          ? await pdfDoc.embedPng(docBytes)
          : await pdfDoc.embedJpg(docBytes).catch(async () => {
              // Convert WEBP/other image to JPEG via canvas
              const p0 = pages[0];
              const res = await fetch(p0.dataUrl);
              const blob = await res.blob();
              const bmp = await createImageBitmap(blob);
              const c = document.createElement('canvas');
              c.width = bmp.width;
              c.height = bmp.height;
              const cx = c.getContext('2d')!;
              cx.fillStyle = '#FFFFFF';
              cx.fillRect(0, 0, c.width, c.height);
              cx.drawImage(bmp, 0, 0);
              const jpgBlob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.95));
              return pdfDoc.embedJpg(await jpgBlob.arrayBuffer());
            });
        const page = pdfDoc.addPage([img.width, img.height]);
        page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
      }

      const pdfPages = pdfDoc.getPages();
      const embeddedCache = new Map<string, any>();

      for (const sig of placements) {
        const targetPage = pdfPages[sig.pageIndex];
        if (!targetPage) continue;

        let pngImg = embeddedCache.get(sig.dataUrl);
        if (!pngImg) {
          const b64 = sig.dataUrl.split(',')[1];
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
          pngImg = await pdfDoc.embedPng(bytes);
          embeddedCache.set(sig.dataUrl, pngImg);
        }

        const { width: pageW, height: pageH } = targetPage.getSize();
        const sigW = sig.w * pageW;
        const sigH = sig.h * pageH;

        // Center in PDF bottom-left coordinate space
        const cx = (sig.x + sig.w / 2) * pageW;
        const cy = pageH - (sig.y + sig.h / 2) * pageH;

        // pdf-lib rotates counter-clockwise around bottom-left (drawX, drawY)
        const theta = (-sig.rotation * Math.PI) / 180;
        const dx = (sigW / 2) * Math.cos(theta) - (sigH / 2) * Math.sin(theta);
        const dy = (sigW / 2) * Math.sin(theta) + (sigH / 2) * Math.cos(theta);

        targetPage.drawImage(pngImg, {
          x: cx - dx,
          y: cy - dy,
          width: sigW,
          height: sigH,
          rotate: degrees(-sig.rotation),
          opacity: sig.opacity,
        });
      }

      const signedBytes = await pdfDoc.save();
      const blob = new Blob([signedBytes as unknown as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      setSignedUrl(url);

      const baseName = docFile.name.replace(/\.[^.]+$/, '');
      const a = document.createElement('a');
      a.href = url;
      a.download = `signed_${baseName}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      console.error('Failed to export signed PDF:', err);
      alert('Failed to generate signed PDF. Please verify the document and try again.');
    } finally {
      setIsExporting(false);
    }
  };

  const activePage = pages[activePageIdx];
  const activePageSigs = placements.filter((p) => p.pageIndex === activePageIdx);
  const basePreviewWidth = 540;

  return (
    <div className="flex-1 flex flex-col min-h-screen bg-slate-50 dark:bg-[#090D14] text-slate-900 dark:text-[#E8EDF5] transition-colors duration-200">
      <Navbar />

      <main className="flex-1">
        <section className="pt-8 pb-10 sm:pt-12 sm:pb-12 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto border-b border-slate-200 dark:border-[#263448]">
          <div className="text-center space-y-3 mb-8">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[2px] text-xs font-semibold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
              <PenTool className="w-3.5 h-3.5" />
              <span>Sign Document — Exact Signature Extraction &amp; Free Placement</span>
            </div>

            <h1 className="text-2xl sm:text-4xl lg:text-5xl font-black tracking-tight text-slate-900 dark:text-[#E8EDF5]">
              Sign PDF &amp; Offer Letters Online — Zoom, Extract &amp; Position Freely
            </h1>

            <p className="max-w-3xl mx-auto text-xs sm:text-sm text-slate-600 dark:text-[#94A3B8] leading-relaxed">
              Upload any offer letter, form, or PDF to inspect a zoomed preview. Upload your signature photo or PDF to extract ONLY the ink cleanly—then drag, resize, and rotate your signature anywhere on the page.
            </p>
          </div>

          <ToolAuthGate toolName="Sign Document">
            <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Step 1: Document Upload */}
              <div
                onClick={() => docInputRef.current?.click()}
                className="p-6 rounded-[2px] border border-dashed border-slate-300 dark:border-[#263448] hover:border-[#3B82F6] cursor-pointer bg-white dark:bg-[#141D2B] text-center transition shadow-xs"
              >
                <input
                  ref={docInputRef}
                  type="file"
                  accept="application/pdf,image/*"
                  onChange={(e) => e.target.files?.[0] && handleDocumentUpload(e.target.files[0])}
                  className="hidden"
                />
                <div className="w-11 h-11 rounded-[2px] bg-blue-50 dark:bg-[#0F1623] border border-blue-200 dark:border-[#263448] text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-3">
                  <FileText className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-[#E8EDF5] mb-1">
                  1. Upload Document / Offer Letter
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mb-3">
                  {docFile ? `Loaded: ${docFile.name} (${pages.length} page${pages.length > 1 ? 's' : ''})` : 'PDF, JPG, PNG, or WEBP form'}
                </p>
                <span className="inline-flex items-center gap-1.5 h-8 px-4 bg-[#3B82F6] hover:bg-[#2563EB] text-white font-semibold text-xs rounded-[2px]">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{docFile ? 'Change Document' : 'Select Document'}</span>
                </span>
              </div>

              {/* Step 2: Signature Upload */}
              <div
                onClick={() => sigInputRef.current?.click()}
                className="p-6 rounded-[2px] border border-dashed border-slate-300 dark:border-[#263448] hover:border-indigo-500 cursor-pointer bg-white dark:bg-[#141D2B] text-center transition shadow-xs"
              >
                <input
                  ref={sigInputRef}
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={(e) => e.target.files?.[0] && handleSignatureUpload(e.target.files[0])}
                  className="hidden"
                />
                <div className="w-11 h-11 rounded-[2px] bg-indigo-50 dark:bg-[#0F1623] border border-indigo-200 dark:border-[#263448] text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-3">
                  <PenTool className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-[#E8EDF5] mb-1">
                  2. Upload Signature (Photo or PDF)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mb-3">
                  {extractedSig ? 'Signature extracted cleanly ✓ (Click to replace)' : 'Auto-extracts ONLY your signature ink'}
                </p>
                <span className="inline-flex items-center gap-1.5 h-8 px-4 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs rounded-[2px]">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isExtractingSig ? 'Extracting...' : extractedSig ? 'Upload New Sign' : 'Upload Signature'}</span>
                </span>
              </div>
            </div>
          </ToolAuthGate>
        </section>

        {isLoadingDoc && (
          <div className="max-w-7xl mx-auto px-4 py-8">
            <div className="p-4 bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] rounded flex items-center justify-center gap-3 text-xs">
              <DotLoader variant="wave" />
              <span>Rendering high-resolution document pages for zoomed preview...</span>
            </div>
          </div>
        )}

        {/* Interactive Signing Studio */}
        {pages.length > 0 && (
          <section className="py-8 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left / Top Controls Panel */}
              <div className="lg:col-span-4 space-y-4">
                {/* Signature Extraction & Draw Studio */}
                <div className="bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] rounded-[2px] p-4 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#263448] pb-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Signature Studio</span>
                    </h3>
                    <div className="flex bg-slate-100 dark:bg-[#0F1623] p-0.5 rounded-[2px] border border-slate-200 dark:border-[#263448] text-[11px]">
                      <button
                        type="button"
                        onClick={() => setSigInputMode('upload')}
                        className={`px-2 py-1 rounded-[2px] font-semibold cursor-pointer ${
                          sigInputMode === 'upload'
                            ? 'bg-white dark:bg-[#1E293B] text-indigo-600 dark:text-indigo-400'
                            : 'text-slate-500'
                        }`}
                      >
                        Extract Upload
                      </button>
                      <button
                        type="button"
                        onClick={() => setSigInputMode('draw')}
                        className={`px-2 py-1 rounded-[2px] font-semibold cursor-pointer ${
                          sigInputMode === 'draw'
                            ? 'bg-white dark:bg-[#1E293B] text-indigo-600 dark:text-indigo-400'
                            : 'text-slate-500'
                        }`}
                      >
                        Draw Sign
                      </button>
                    </div>
                  </div>

                  {sigInputMode === 'upload' ? (
                    <div className="space-y-3">
                      {extractedSig ? (
                        <div className="p-3 rounded bg-[repeating-conic-gradient(#f1f5f9_0%_25%,#ffffff_0%_50%)] dark:bg-[repeating-conic-gradient(#1e293b_0%_25%,#0f172a_0%_50%)] bg-[length:14px_14px] border border-slate-200 dark:border-[#263448] flex items-center justify-center min-h-[84px]">
                          <img
                            src={extractedSig.dataUrl}
                            alt="Extracted Signature"
                            className="max-h-20 object-contain"
                          />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => sigInputRef.current?.click()}
                          className="w-full py-6 border border-dashed border-slate-300 dark:border-[#263448] rounded text-xs text-slate-500 hover:border-indigo-500 transition cursor-pointer"
                        >
                          Click to upload signature photo or PDF
                        </button>
                      )}

                      <div>
                        <div className="flex justify-between text-[11px] font-medium mb-1">
                          <span>Background Removal Sensitivity</span>
                          <span className="font-mono">{sigThreshold}%</span>
                        </div>
                        <input
                          type="range"
                          min={15}
                          max={92}
                          value={sigThreshold}
                          onChange={(e) => setSigThreshold(Number(e.target.value))}
                          className="w-full accent-indigo-600 cursor-pointer"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium mb-1.5">Ink Color</label>
                        <div className="grid grid-cols-4 gap-1.5 text-[11px]">
                          {(['original', 'black', 'blue', 'navy'] as InkMode[]).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setInkMode(m)}
                              className={`py-1.5 rounded border font-semibold capitalize cursor-pointer ${
                                inkMode === m
                                  ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300'
                                  : 'border-slate-200 dark:border-[#263448] text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>

                      {extractedSig && (
                        <button
                          type="button"
                          onClick={() => placeSignatureOnPage(extractedSig.dataUrl, extractedSig.aspectRatio)}
                          className="w-full h-9 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
                        >
                          <PenTool className="w-3.5 h-3.5" />
                          <span>Place Signature on Page {activePageIdx + 1}</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <canvas
                        ref={drawCanvasRef}
                        width={420}
                        height={150}
                        onPointerDown={startDraw}
                        onPointerMove={moveDraw}
                        onPointerUp={endDraw}
                        onPointerLeave={endDraw}
                        className="w-full h-32 bg-white border border-slate-300 rounded touch-none cursor-crosshair"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={clearDrawnSignature}
                          className="h-9 px-3 rounded border border-slate-200 dark:border-[#263448] text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Eraser className="w-3.5 h-3.5" />
                          <span>Clear</span>
                        </button>
                        <button
                          type="button"
                          onClick={applyDrawnSignature}
                          className="flex-1 h-9 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer"
                        >
                          Add Drawn Sign to Page
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Selected Signature Fine Transform Controls */}
                {selectedSig && (
                  <div className="bg-white dark:bg-[#141D2B] border border-indigo-500/40 rounded-[2px] p-4 space-y-3.5 shadow-sm">
                    <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#263448] pb-2.5">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 flex items-center gap-1.5">
                        <Move className="w-3.5 h-3.5" />
                        <span>Adjust Selected Signature</span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setPlacements((prev) => prev.filter((p) => p.id !== selectedSig.id));
                          setSelectedId(null);
                        }}
                        className="p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded cursor-pointer"
                        title="Remove this signature"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Size Slider */}
                    <div>
                      <div className="flex justify-between text-[11px] font-medium mb-1">
                        <span>Size (Chota / Bada)</span>
                        <span className="font-mono">{Math.round(selectedSig.w * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={85}
                        value={Math.round(selectedSig.w * 100)}
                        onChange={(e) => {
                          const newW = Number(e.target.value) / 100;
                          const ratio = selectedSig.w / Math.max(0.01, selectedSig.h);
                          updateSelectedSig({ w: newW, h: newW / ratio });
                        }}
                        className="w-full accent-indigo-600 cursor-pointer"
                      />
                    </div>

                    {/* Rotation Slider + Quick Angle Buttons */}
                    <div>
                      <div className="flex justify-between text-[11px] font-medium mb-1">
                        <span>Rotate Angle</span>
                        <span className="font-mono">{selectedSig.rotation}°</span>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        value={selectedSig.rotation}
                        onChange={(e) => updateSelectedSig({ rotation: Number(e.target.value) })}
                        className="w-full accent-indigo-600 cursor-pointer"
                      />
                      <div className="flex gap-1.5 mt-1.5 text-[10px]">
                        {[-90, -45, 0, 45, 90].map((deg) => (
                          <button
                            key={deg}
                            type="button"
                            onClick={() => updateSelectedSig({ rotation: deg })}
                            className="flex-1 py-1 rounded border border-slate-200 dark:border-[#263448] hover:border-indigo-500 font-mono cursor-pointer"
                          >
                            {deg}°
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Opacity Slider */}
                    <div>
                      <div className="flex justify-between text-[11px] font-medium mb-1">
                        <span>Ink Opacity</span>
                        <span className="font-mono">{Math.round(selectedSig.opacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={30}
                        max={100}
                        value={Math.round(selectedSig.opacity * 100)}
                        onChange={(e) => updateSelectedSig({ opacity: Number(e.target.value) / 100 })}
                        className="w-full accent-indigo-600 cursor-pointer"
                      />
                    </div>

                    {pages.length > 1 && (
                      <button
                        type="button"
                        onClick={duplicateToAllPages}
                        className="w-full h-8 rounded border border-slate-200 dark:border-[#263448] hover:border-indigo-500 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Apply Same Sign to All {pages.length} Pages</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Export CTA */}
                <div className="bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] rounded-[2px] p-4 space-y-3 shadow-sm">
                  <button
                    type="button"
                    disabled={isExporting || placements.length === 0}
                    onClick={handleExportSignedPdf}
                    className="w-full h-11 rounded bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 dark:disabled:bg-[#1E293B] text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition shadow-sm cursor-pointer"
                  >
                    {isExporting ? (
                      <>
                        <DotLoader variant="inline" />
                        <span>Saving Signed PDF...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        <span>Download Signed PDF ({placements.length} sign{placements.length === 1 ? '' : 's'})</span>
                      </>
                    )}
                  </button>

                  {signedUrl && docFile && (
                    <div className="p-2.5 rounded bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex items-center justify-between text-xs">
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        Signed PDF ready!
                      </span>
                      <a
                        href={signedUrl}
                        download={`signed_${docFile.name.replace(/\.[^.]+$/, '')}.pdf`}
                        className="font-bold text-blue-600 dark:text-blue-400 underline"
                      >
                        Download Again
                      </a>
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Zoomed Interactive Document Preview Canvas */}
              <div className="lg:col-span-8 bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] rounded-[2px] shadow-sm overflow-hidden">
                {/* Top Zoom & Page Toolbar */}
                <div className="p-3 bg-slate-50 dark:bg-[#0F1623] border-b border-slate-200 dark:border-[#263448] flex flex-wrap items-center justify-between gap-3">
                  {/* Page Controls */}
                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      disabled={activePageIdx === 0}
                      onClick={() => setActivePageIdx((p) => Math.max(0, p - 1))}
                      className="h-8 w-8 rounded border border-slate-200 dark:border-[#263448] bg-white dark:bg-[#141D2B] flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="px-2.5 font-mono font-bold">
                      Page {activePageIdx + 1} / {pages.length}
                    </span>
                    <button
                      type="button"
                      disabled={activePageIdx >= pages.length - 1}
                      onClick={() => setActivePageIdx((p) => Math.min(pages.length - 1, p + 1))}
                      className="h-8 w-8 rounded border border-slate-200 dark:border-[#263448] bg-white dark:bg-[#141D2B] flex items-center justify-center disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Zoom Controls */}
                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                      className="h-8 w-8 rounded border border-slate-200 dark:border-[#263448] bg-white dark:bg-[#141D2B] flex items-center justify-center cursor-pointer"
                      title="Zoom Out"
                    >
                      <ZoomOut className="w-4 h-4" />
                    </button>
                    <select
                      value={zoom}
                      onChange={(e) => setZoom(Number(e.target.value))}
                      className="h-8 px-2 rounded border border-slate-200 dark:border-[#263448] bg-white dark:bg-[#141D2B] font-mono text-xs font-bold"
                    >
                      {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5].map((z) => (
                        <option key={z} value={z}>
                          {Math.round(z * 100)}%
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                      className="h-8 w-8 rounded border border-slate-200 dark:border-[#263448] bg-white dark:bg-[#141D2B] flex items-center justify-center cursor-pointer"
                      title="Zoom In"
                    >
                      <ZoomIn className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Scrollable Zoomed Page Viewport */}
                <div
                  className="p-6 bg-slate-200/70 dark:bg-[#090D14] overflow-auto max-h-[780px] flex justify-center items-start select-none"
                  onClick={() => setSelectedId(null)}
                >
                  {activePage && (
                    <div
                      ref={pageContainerRef}
                      className="relative bg-white shadow-xl border border-slate-300 shrink-0"
                      style={{
                        width: `${Math.round(basePreviewWidth * zoom)}px`,
                        height: `${Math.round(
                          basePreviewWidth * zoom * (activePage.height / Math.max(1, activePage.width))
                        )}px`,
                      }}
                    >
                      <img
                        src={activePage.dataUrl}
                        alt={`Page ${activePageIdx + 1}`}
                        draggable={false}
                        className="w-full h-full object-contain pointer-events-none"
                      />

                      {/* Draggable / Resizable / Rotatable Signatures */}
                      {activePageSigs.map((sig) => {
                        const isSelected = sig.id === selectedId;
                        return (
                          <div
                            key={sig.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedId(sig.id);
                            }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              setSelectedId(sig.id);
                              interactionRef.current = {
                                type: 'move',
                                sigId: sig.id,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                origX: sig.x,
                                origY: sig.y,
                                origW: sig.w,
                                origH: sig.h,
                                origRot: sig.rotation,
                                centerX: 0,
                                centerY: 0,
                              };
                            }}
                            style={{
                              left: `${sig.x * 100}%`,
                              top: `${sig.y * 100}%`,
                              width: `${sig.w * 100}%`,
                              height: `${sig.h * 100}%`,
                              transform: `rotate(${sig.rotation}deg)`,
                              opacity: sig.opacity,
                            }}
                            className={`absolute cursor-move touch-none ${
                              isSelected
                                ? 'ring-2 ring-indigo-600 bg-indigo-500/5'
                                : 'hover:ring-1 hover:ring-indigo-400/70'
                            }`}
                          >
                            <img
                              src={sig.dataUrl}
                              alt="Signature"
                              draggable={false}
                              className="w-full h-full object-fill pointer-events-none"
                            />

                            {isSelected && (
                              <>
                                {/* Top Rotation Handle */}
                                <button
                                  type="button"
                                  aria-label="Rotate signature"
                                  onPointerDown={(e) => {
                                    e.stopPropagation();
                                    const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                                    interactionRef.current = {
                                      type: 'rotate',
                                      sigId: sig.id,
                                      startClientX: e.clientX,
                                      startClientY: e.clientY,
                                      origX: sig.x,
                                      origY: sig.y,
                                      origW: sig.w,
                                      origH: sig.h,
                                      origRot: sig.rotation,
                                      centerX: box.left + box.width / 2,
                                      centerY: box.top + box.height / 2,
                                    };
                                  }}
                                  className="absolute -top-7 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-indigo-600 text-white shadow flex items-center justify-center cursor-grab active:cursor-grabbing"
                                  title="Drag to rotate freely"
                                >
                                  <RotateCw className="w-3 h-3" />
                                </button>

                                {/* 4 Corner Resize Handles */}
                                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => {
                                  const posClass =
                                    corner === 'nw'
                                      ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                                      : corner === 'ne'
                                      ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                                      : corner === 'sw'
                                      ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                                      : '-bottom-1.5 -right-1.5 cursor-nwse-resize';
                                  return (
                                    <span
                                      key={corner}
                                      onPointerDown={(e) => {
                                        e.stopPropagation();
                                        interactionRef.current = {
                                          type: 'resize',
                                          corner,
                                          sigId: sig.id,
                                          startClientX: e.clientX,
                                          startClientY: e.clientY,
                                          origX: sig.x,
                                          origY: sig.y,
                                          origW: sig.w,
                                          origH: sig.h,
                                          origRot: sig.rotation,
                                          centerX: 0,
                                          centerY: 0,
                                        };
                                      }}
                                      className={`absolute w-3.5 h-3.5 rounded-full bg-white border-2 border-indigo-600 shadow ${posClass}`}
                                      title="Drag to resize"
                                    />
                                  );
                                })}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        <CollegeStudyPromo />
      </main>

      <Footer />
    </div>
  );
}
