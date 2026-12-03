'use client';

import React, { useState, useRef } from 'react';
import { PDFDocument } from 'pdf-lib';
import { jsPDF } from 'jspdf';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { CollegeStudyPromo } from '@/components/CollegeStudyPromo';
import { AuthModal } from '@/components/AuthModal';
import { DotLoader } from '@/components/DotLoader';
import { useAuth } from '@/lib/use-auth';
import {
  Minimize2,
  Images,
  FileText,
  Video,
  Upload,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Sliders,
} from 'lucide-react';

interface CompressedImageItem {
  id: string;
  originalName: string;
  originalSize: number;
  compressedSize: number;
  outputUrl: string;
  outputExt: string;
}

export default function FreeConvertHubPage() {
  const { isAuthModalOpen, closeAuthModal, requireAuth, handleAuthSuccess } = useAuth();
  const [activeTab, setActiveTab] = useState<'image' | 'pdf' | 'media'>('image');

  // Image Compressor & Converter state
  const [imgFiles, setImgFiles] = useState<File[]>([]);
  const [imgFormat, setImgFormat] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [imgQuality, setImgQuality] = useState<number>(75);
  const [imgMaxWidth, setImgMaxWidth] = useState<number>(1920);
  const [imgResults, setImgResults] = useState<CompressedImageItem[]>([]);
  const [isProcessingImages, setIsProcessingImages] = useState(false);

  // PDF Compressor state
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfLevel, setPdfLevel] = useState<'extreme' | 'recommended' | 'low'>('recommended');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfOutSize, setPdfOutSize] = useState<number>(0);
  const [isProcessingPdf, setIsProcessingPdf] = useState(false);

  // Video / Audio Compressor state
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaMode, setMediaMode] = useState<'video-webm' | 'audio-wav'>('video-webm');
  const [videoBitrateKbps, setVideoBitrateKbps] = useState<number>(800);
  const [mediaProgress, setMediaProgress] = useState<string>('');
  const [mediaOutUrl, setMediaOutUrl] = useState<string | null>(null);
  const [mediaOutName, setMediaOutName] = useState<string>('');
  const [mediaOutSize, setMediaOutSize] = useState<number>(0);
  const [isProcessingMedia, setIsProcessingMedia] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const imgInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);

  const fmtSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  // --- IMAGE COMPRESSION / CONVERSION ---
  const handleSelectImages = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    requireAuth(() => {
      setErrorMsg(null);
      setImgResults([]);
      setImgFiles(Array.from(files));
    });
  };

  const handleCompressImages = () => {
    requireAuth(async () => {
      if (imgFiles.length === 0) return;
      setIsProcessingImages(true);
      setErrorMsg(null);
      const outputs: CompressedImageItem[] = [];

      try {
        for (const f of imgFiles) {
          const bitmap = await createImageBitmap(f);
          let targetW = bitmap.width;
          let targetH = bitmap.height;
          if (imgMaxWidth > 0 && targetW > imgMaxWidth) {
            targetH = Math.round((targetH * imgMaxWidth) / targetW);
            targetW = imgMaxWidth;
          }

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas unavailable in browser');

          if (imgFormat === 'image/jpeg') {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, targetW, targetH);
          }
          ctx.drawImage(bitmap, 0, 0, targetW, targetH);
          bitmap.close();

          const blob: Blob = await new Promise((resolve, reject) => {
            canvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('Encoding failed'))),
              imgFormat,
              imgQuality / 100
            );
          });

          const ext = imgFormat === 'image/png' ? 'png' : imgFormat === 'image/webp' ? 'webp' : 'jpg';
          outputs.push({
            id: `${f.name}_${Math.random().toString(36).slice(2, 7)}`,
            originalName: f.name,
            originalSize: f.size,
            compressedSize: blob.size,
            outputUrl: URL.createObjectURL(blob),
            outputExt: ext,
          });
        }
        setImgResults(outputs);
      } catch (err: any) {
        setErrorMsg(err.message || 'Image compression failed.');
      } finally {
        setIsProcessingImages(false);
      }
    });
  };

  const handleExportImagesAsPdf = () => {
    requireAuth(async () => {
      if (imgResults.length === 0 && imgFiles.length === 0) return;
      try {
        const doc = new jsPDF({ unit: 'mm', format: 'a4' });
        const sources = imgResults.length > 0 ? imgResults.map((r) => r.outputUrl) : imgFiles.map((f) => URL.createObjectURL(f));
        for (let i = 0; i < sources.length; i++) {
          if (i > 0) doc.addPage();
          const img = await new Promise<HTMLImageElement>((res, rej) => {
            const el = new Image();
            el.onload = () => res(el);
            el.onerror = rej;
            el.src = sources[i];
          });
          const pw = doc.internal.pageSize.getWidth() - 20;
          const ph = doc.internal.pageSize.getHeight() - 20;
          const ratio = Math.min(pw / img.width, ph / img.height);
          const w = img.width * ratio;
          const h = img.height * ratio;
          doc.addImage(img, 'JPEG', (doc.internal.pageSize.getWidth() - w) / 2, 10, w, h);
        }
        doc.save('compressed_images.pdf');
      } catch (err: any) {
        setErrorMsg(err.message || 'Could not bundle images into PDF.');
      }
    });
  };

  // --- PDF COMPRESSION ---
  const handleSelectPdf = (f: File) => {
    requireAuth(() => {
      if (!f.name.toLowerCase().endsWith('.pdf')) {
        setErrorMsg('Please choose a valid .pdf file.');
        return;
      }
      setErrorMsg(null);
      setPdfUrl(null);
      setPdfFile(f);
    });
  };

  const handleCompressPdf = () => {
    requireAuth(async () => {
      if (!pdfFile) return;
      setIsProcessingPdf(true);
      setErrorMsg(null);
      try {
        const bytes = await pdfFile.arrayBuffer();
        const pdfDoc = await PDFDocument.load(bytes);
        if (pdfLevel === 'extreme') {
          pdfDoc.setTitle('');
          pdfDoc.setAuthor('');
          pdfDoc.setSubject('');
          pdfDoc.setKeywords([]);
          pdfDoc.setCreator('');
          pdfDoc.setProducer('');
        }
        const outBytes = await pdfDoc.save({ useObjectStreams: true });
        const blob = new Blob([outBytes as unknown as BlobPart], { type: 'application/pdf' });
        setPdfOutSize(blob.size);
        const url = URL.createObjectURL(blob);
        setPdfUrl(url);

        const a = document.createElement('a');
        a.href = url;
        a.download = `compressed_${pdfFile.name}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } catch (err: any) {
        setErrorMsg(err.message || 'PDF compression failed. Ensure it is not encrypted.');
      } finally {
        setIsProcessingPdf(false);
      }
    });
  };

  // --- VIDEO & AUDIO COMPRESSION ---
  const handleSelectMedia = (f: File) => {
    requireAuth(() => {
      setErrorMsg(null);
      setMediaOutUrl(null);
      setMediaFile(f);
    });
  };

  const encodeWavBlob = (buffer: AudioBuffer): Blob => {
    const numChannels = Math.min(buffer.numberOfChannels, 2);
    const sampleRate = buffer.sampleRate;
    const len = buffer.length * numChannels * 2;
    const ab = new ArrayBuffer(44 + len);
    const view = new DataView(ab);
    const writeStr = (off: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + len, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * 2, true);
    view.setUint16(32, numChannels * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, len, true);

    const ch0 = buffer.getChannelData(0);
    const ch1 = numChannels > 1 ? buffer.getChannelData(1) : ch0;
    let offset = 44;
    for (let i = 0; i < buffer.length; i++) {
      const s0 = Math.max(-1, Math.min(1, ch0[i]));
      view.setInt16(offset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
      offset += 2;
      if (numChannels > 1) {
        const s1 = Math.max(-1, Math.min(1, ch1[i]));
        view.setInt16(offset, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
        offset += 2;
      }
    }
    return new Blob([ab], { type: 'audio/wav' });
  };

  const handleProcessMedia = () => {
    requireAuth(async () => {
      if (!mediaFile) return;
      setIsProcessingMedia(true);
      setErrorMsg(null);
      setMediaOutUrl(null);

      try {
        if (mediaMode === 'audio-wav') {
          setMediaProgress('Decoding audio stream in browser...');
          const ab = await mediaFile.arrayBuffer();
          const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
          const decoded = await ctx.decodeAudioData(ab);
          const wavBlob = encodeWavBlob(decoded);
          await ctx.close();

          const outName = `${mediaFile.name.replace(/\.[^/.]+$/, '')}_audio.wav`;
          setMediaOutUrl(URL.createObjectURL(wavBlob));
          setMediaOutName(outName);
          setMediaOutSize(wavBlob.size);
          setMediaProgress('');
        } else {
          // Real-time client-side video compression via MediaRecorder
          setMediaProgress('Loading video for bitrate compression...');
          const srcUrl = URL.createObjectURL(mediaFile);
          const video = document.createElement('video');
          video.src = srcUrl;
          video.muted = true;
          video.playsInline = true;

          await new Promise<void>((res, rej) => {
            video.onloadedmetadata = () => res();
            video.onerror = () => rej(new Error('Unsupported video format for browser playback'));
          });

          const capture = (video as any).captureStream || (video as any).mozCaptureStream;
          if (!capture) {
            throw new Error('Your browser does not support video stream re-encoding.');
          }

          const stream: MediaStream = capture.call(video);
          const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
            ? 'video/webm;codecs=vp8,opus'
            : 'video/webm';

          const recorder = new MediaRecorder(stream, {
            mimeType,
            videoBitsPerSecond: videoBitrateKbps * 1000,
          });
          const chunks: Blob[] = [];
          recorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) chunks.push(e.data);
          };

          const donePromise = new Promise<Blob>((resolve) => {
            recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
          });

          recorder.start(250);
          await video.play();
          setMediaProgress('Compressing video stream (please wait until playback finishes)...');

          video.ontimeupdate = () => {
            if (video.duration > 0) {
              const pct = Math.min(99, Math.round((video.currentTime / video.duration) * 100));
              setMediaProgress(`Compressing video: ${pct}%`);
            }
          };

          await new Promise<void>((resolve) => {
            video.onended = () => resolve();
          });

          recorder.stop();
          const outBlob = await donePromise;
          URL.revokeObjectURL(srcUrl);

          const outName = `${mediaFile.name.replace(/\.[^/.]+$/, '')}_compressed.webm`;
          setMediaOutUrl(URL.createObjectURL(outBlob));
          setMediaOutName(outName);
          setMediaOutSize(outBlob.size);
          setMediaProgress('');
        }
      } catch (err: any) {
        setErrorMsg(err.message || 'Media processing failed.');
        setMediaProgress('');
      } finally {
        setIsProcessingMedia(false);
      }
    });
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen bg-slate-50 dark:bg-[#090D14] text-slate-900 dark:text-[#E8EDF5] transition-colors duration-200">
      <Navbar />

      <main className="flex-1">
        <section className="pt-8 pb-10 sm:pt-12 sm:pb-12 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
          <div className="text-center space-y-3 mb-8">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[2px] text-xs font-semibold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
              <Minimize2 className="w-3.5 h-3.5" />
              <span>FreeConvert Multi-Compressor Hub</span>
            </div>

            <h1 className="text-2xl sm:text-4xl lg:text-5xl font-black tracking-tight text-slate-900 dark:text-[#E8EDF5]">
              All-in-One File Compressor &amp; Converter
            </h1>

            <p className="max-w-3xl mx-auto text-xs sm:text-sm text-slate-600 dark:text-[#94A3B8] leading-relaxed">
              Compress and convert PNG, JPEG, WEBP, GIF images, PDF documents, and MP4/WebM videos or audio tracks privately inside your browser.
            </p>
          </div>

          {/* Mode Selector Tabs */}
          <div className="max-w-4xl mx-auto mb-6 grid grid-cols-3 gap-2 p-1.5 rounded-[3px] bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] shadow-xs">
            <button
              type="button"
              onClick={() => {
                setActiveTab('image');
                setErrorMsg(null);
              }}
              className={`py-2.5 px-3 rounded-[2px] text-xs font-bold flex items-center justify-center gap-2 transition ${
                activeTab === 'image'
                  ? 'bg-[#0F172A] dark:bg-teal-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Images className="w-4 h-4" />
              <span>Images (PNG/JPG/WEBP)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('pdf');
                setErrorMsg(null);
              }}
              className={`py-2.5 px-3 rounded-[2px] text-xs font-bold flex items-center justify-center gap-2 transition ${
                activeTab === 'pdf'
                  ? 'bg-[#0F172A] dark:bg-teal-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>PDF Documents</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('media');
                setErrorMsg(null);
              }}
              className={`py-2.5 px-3 rounded-[2px] text-xs font-bold flex items-center justify-center gap-2 transition ${
                activeTab === 'media'
                  ? 'bg-[#0F172A] dark:bg-teal-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Video className="w-4 h-4" />
              <span>Video &amp; Audio</span>
            </button>
          </div>

          {errorMsg && (
            <div className="max-w-4xl mx-auto mb-5 p-3.5 rounded-[2px] bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* TAB 1: IMAGE COMPRESSOR & CONVERTER */}
          {activeTab === 'image' && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div
                onClick={() => requireAuth(() => imgInputRef.current?.click())}
                className="p-8 rounded-[2px] border border-dashed border-slate-300 dark:border-[#263448] hover:border-teal-500 cursor-pointer bg-white dark:bg-[#141D2B] text-center"
              >
                <input
                  ref={imgInputRef}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
                  onChange={(e) => handleSelectImages(e.target.files)}
                  className="hidden"
                />
                <Upload className="w-8 h-8 text-teal-500 mx-auto mb-3" />
                <h3 className="font-semibold text-sm sm:text-base mb-1">
                  Select or Drop Images (PNG, JPG, WEBP, GIF, BMP)
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                  Batch compress, resize, change image format, or bundle into PDF
                </p>
              </div>

              {imgFiles.length > 0 && (
                <div className="p-6 rounded-[2px] bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] space-y-5">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#263448] pb-3">
                    <span className="text-xs font-bold flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-teal-500" />
                      {imgFiles.length} image(s) queued
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setImgFiles([]);
                        setImgResults([]);
                      }}
                      className="text-xs text-red-500 hover:underline flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Clear
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-600 dark:text-[#94A3B8] mb-1">
                        Output Format
                      </label>
                      <select
                        value={imgFormat}
                        onChange={(e) => setImgFormat(e.target.value as any)}
                        className="w-full h-9 px-2.5 bg-slate-50 dark:bg-[#0F1623] border border-slate-300 dark:border-[#263448] rounded-[2px]"
                      >
                        <option value="image/jpeg">JPEG (.jpg)</option>
                        <option value="image/webp">WebP (.webp — Smallest)</option>
                        <option value="image/png">PNG (.png — Lossless)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-600 dark:text-[#94A3B8] mb-1">
                        Quality: {imgQuality}%
                      </label>
                      <input
                        type="range"
                        min={15}
                        max={100}
                        step={5}
                        value={imgQuality}
                        onChange={(e) => setImgQuality(Number(e.target.value))}
                        className="w-full mt-2 accent-teal-600"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-600 dark:text-[#94A3B8] mb-1">
                        Max Width Scale
                      </label>
                      <select
                        value={imgMaxWidth}
                        onChange={(e) => setImgMaxWidth(Number(e.target.value))}
                        className="w-full h-9 px-2.5 bg-slate-50 dark:bg-[#0F1623] border border-slate-300 dark:border-[#263448] rounded-[2px]"
                      >
                        <option value={0}>Keep Original Dimensions</option>
                        <option value={1920}>Max 1920px (Full HD)</option>
                        <option value={1280}>Max 1280px (HD Web)</option>
                        <option value={800}>Max 800px (Compact)</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2.5">
                    <button
                      type="button"
                      onClick={handleExportImagesAsPdf}
                      className="h-10 px-4 rounded-[2px] border border-slate-300 dark:border-[#263448] text-xs font-semibold hover:bg-slate-100 dark:hover:bg-[#1E293B] transition"
                    >
                      Combine as PDF
                    </button>
                    <button
                      type="button"
                      disabled={isProcessingImages}
                      onClick={handleCompressImages}
                      className="h-10 px-6 rounded-[2px] bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition disabled:opacity-50 inline-flex items-center gap-2"
                    >
                      {isProcessingImages ? (
                        <>
                          <DotLoader variant="inline" />
                          <span>Compressing</span>
                        </>
                      ) : (
                        'Compress & Convert Images'
                      )}
                    </button>
                  </div>

                  {imgResults.length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-[#263448]">
                      {imgResults.map((r) => {
                        const savedPct = Math.round(((r.originalSize - r.compressedSize) / r.originalSize) * 100);
                        return (
                          <div
                            key={r.id}
                            className="p-3 rounded-[2px] bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/40 flex flex-wrap items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <p className="font-semibold text-slate-900 dark:text-white">
                                {r.originalName} → .{r.outputExt}
                              </p>
                              <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                                {fmtSize(r.originalSize)} → {fmtSize(r.compressedSize)} ({savedPct >= 0 ? `${savedPct}% smaller` : 'converted'})
                              </p>
                            </div>
                            <a
                              href={r.outputUrl}
                              download={`${r.originalName.replace(/\.[^/.]+$/, '')}_compressed.${r.outputExt}`}
                              className="px-3 py-1.5 rounded-[2px] bg-teal-600 hover:bg-teal-500 text-white font-semibold inline-flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Download
                            </a>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: PDF COMPRESSOR */}
          {activeTab === 'pdf' && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div
                onClick={() => requireAuth(() => pdfInputRef.current?.click())}
                className="p-8 rounded-[2px] border border-dashed border-slate-300 dark:border-[#263448] hover:border-blue-500 cursor-pointer bg-white dark:bg-[#141D2B] text-center"
              >
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept="application/pdf"
                  onChange={(e) => e.target.files?.[0] && handleSelectPdf(e.target.files[0])}
                  className="hidden"
                />
                <Upload className="w-8 h-8 text-blue-500 mx-auto mb-3" />
                <h3 className="font-semibold text-sm sm:text-base mb-1">Select or Drop PDF Document</h3>
                <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                  Strip redundant object streams and compress PDF size in-browser
                </p>
              </div>

              {pdfFile && (
                <div className="p-6 rounded-[2px] bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] space-y-5">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#263448] pb-3">
                    <div>
                      <p className="font-semibold text-sm">{pdfFile.name}</p>
                      <p className="text-xs font-mono text-slate-500">Original: {fmtSize(pdfFile.size)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPdfFile(null);
                        setPdfUrl(null);
                      }}
                      className="text-red-500 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    {[
                      { id: 'extreme', label: 'Extreme', desc: 'Strip metadata + max object streams' },
                      { id: 'recommended', label: 'Recommended', desc: 'Balanced clarity & size' },
                      { id: 'low', label: 'Light Optimization', desc: 'Fast structural cleanup' },
                    ].map((lvl) => (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() => setPdfLevel(lvl.id as any)}
                        className={`p-3 rounded-[2px] border text-left ${
                          pdfLevel === lvl.id
                            ? 'border-blue-500 bg-blue-50/40 dark:bg-[#192536]'
                            : 'border-slate-200 dark:border-[#263448]'
                        }`}
                      >
                        <p className="font-bold">{lvl.label}</p>
                        <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] mt-0.5">{lvl.desc}</p>
                      </button>
                    ))}
                  </div>

                  {pdfUrl && (
                    <div className="p-3.5 rounded-[2px] bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/40 flex items-center justify-between text-xs">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4" />
                        Compressed: {fmtSize(pdfFile.size)} → {fmtSize(pdfOutSize)}
                      </span>
                      <a href={pdfUrl} download={`compressed_${pdfFile.name}`} className="font-bold underline">
                        Download Again
                      </a>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isProcessingPdf}
                      onClick={handleCompressPdf}
                      className="h-10 px-6 rounded-[2px] bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-bold transition disabled:opacity-50 inline-flex items-center gap-2"
                    >
                      {isProcessingPdf ? (
                        <>
                          <DotLoader variant="inline" />
                          <span>Compressing PDF</span>
                        </>
                      ) : (
                        'Compress & Download PDF'
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: VIDEO & AUDIO COMPRESSOR */}
          {activeTab === 'media' && (
            <div className="max-w-4xl mx-auto space-y-6">
              <div
                onClick={() => requireAuth(() => mediaInputRef.current?.click())}
                className="p-8 rounded-[2px] border border-dashed border-slate-300 dark:border-[#263448] hover:border-indigo-500 cursor-pointer bg-white dark:bg-[#141D2B] text-center"
              >
                <input
                  ref={mediaInputRef}
                  type="file"
                  accept="video/*,audio/*"
                  onChange={(e) => e.target.files?.[0] && handleSelectMedia(e.target.files[0])}
                  className="hidden"
                />
                <Upload className="w-8 h-8 text-indigo-500 mx-auto mb-3" />
                <h3 className="font-semibold text-sm sm:text-base mb-1">
                  Select or Drop Video / Audio File (MP4, WebM, MOV, MKV)
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#94A3B8]">
                  Compress video bitrate or extract crystal-clear audio track directly in-browser
                </p>
              </div>

              {mediaFile && (
                <div className="p-6 rounded-[2px] bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] space-y-5">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-[#263448] pb-3">
                    <div>
                      <p className="font-semibold text-sm">{mediaFile.name}</p>
                      <p className="text-xs font-mono text-slate-500">Original: {fmtSize(mediaFile.size)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setMediaFile(null);
                        setMediaOutUrl(null);
                      }}
                      className="text-red-500 p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-600 dark:text-[#94A3B8] mb-1">
                        Operation
                      </label>
                      <select
                        value={mediaMode}
                        onChange={(e) => setMediaMode(e.target.value as any)}
                        className="w-full h-9 px-2.5 bg-slate-50 dark:bg-[#0F1623] border border-slate-300 dark:border-[#263448] rounded-[2px]"
                      >
                        <option value="video-webm">Compress Video (.webm)</option>
                        <option value="audio-wav">Extract Audio Track (.wav)</option>
                      </select>
                    </div>

                    {mediaMode === 'video-webm' && (
                      <div>
                        <label className="block font-semibold text-slate-600 dark:text-[#94A3B8] mb-1">
                          Target Bitrate: {videoBitrateKbps} kbps
                        </label>
                        <input
                          type="range"
                          min={300}
                          max={2500}
                          step={100}
                          value={videoBitrateKbps}
                          onChange={(e) => setVideoBitrateKbps(Number(e.target.value))}
                          className="w-full mt-2 accent-indigo-600"
                        />
                      </div>
                    )}
                  </div>

                  {mediaProgress && (
                    <div className="p-3 rounded-[2px] bg-indigo-50/80 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900/40 text-xs text-indigo-700 dark:text-indigo-300 flex items-center gap-2.5">
                      {isProcessingMedia && <DotLoader variant="inline" dotColorClass="bg-indigo-500" />}
                      <span>{mediaProgress}</span>
                    </div>
                  )}

                  {mediaOutUrl && (
                    <div className="p-3.5 rounded-[2px] bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/40 flex items-center justify-between text-xs">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        Ready: {fmtSize(mediaFile.size)} → {fmtSize(mediaOutSize)}
                      </span>
                      <a
                        href={mediaOutUrl}
                        download={mediaOutName}
                        className="px-3 py-1.5 rounded-[2px] bg-emerald-600 text-white font-semibold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Output
                      </a>
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={isProcessingMedia}
                      onClick={handleProcessMedia}
                      className="h-10 px-6 rounded-[2px] bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition disabled:opacity-50 inline-flex items-center gap-2"
                    >
                      {isProcessingMedia ? (
                        <>
                          <DotLoader variant="inline" />
                          <span>Processing Media</span>
                        </>
                      ) : (
                        'Process & Convert'
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <CollegeStudyPromo />
      </main>

      <Footer />
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={closeAuthModal}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}
