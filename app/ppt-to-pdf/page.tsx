'use client';

import React, { useState, useRef } from 'react';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { CollegeStudyPromo } from '@/components/CollegeStudyPromo';
import { AuthModal } from '@/components/AuthModal';
import { useAuth } from '@/lib/use-auth';
import {
  FileText,
  Upload,
  Download,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Presentation,
  FileCheck,
} from 'lucide-react';
import {
  parsePptxFile,
  generatePptxPdfBlob,
  PptxSlideData,
} from '@/lib/pptx-to-pdf';

export default function PptToPdfPage() {
  const { isAuthModalOpen, closeAuthModal, requireAuth, handleAuthSuccess } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [slides, setSlides] = useState<PptxSlideData[]>([]);
  const [layout, setLayout] = useState<'handout-portrait' | 'slides-landscape'>('handout-portrait');
  const [includeNotes, setIncludeNotes] = useState(true);
  const [isParsing, setIsParsing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfSize, setPdfSize] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = (f: File) => {
    requireAuth(async () => {
      setErrorMsg(null);
      setPdfUrl(null);
      setSlides([]);
      setFile(f);
      setIsParsing(true);
      try {
        const parsed = await parsePptxFile(f);
        setSlides(parsed);
      } catch (err: any) {
        setErrorMsg(err.message || 'Could not parse PowerPoint presentation.');
        setFile(null);
      } finally {
        setIsParsing(false);
      }
    });
  };

  const handleConvert = () => {
    requireAuth(() => {
      if (slides.length === 0) return;
      setIsGenerating(true);
      setErrorMsg(null);
      try {
        const deckTitle = (file?.name || 'Presentation').replace(/\.pptx?$/i, '');
        const blob = generatePptxPdfBlob(slides, {
          layout,
          includeNotes,
          deckTitle,
        });
        const url = URL.createObjectURL(blob);
        setPdfUrl(url);
        setPdfSize(blob.size);

        const a = document.createElement('a');
        a.href = url;
        a.download = `${deckTitle}_slides.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } catch (err: any) {
        setErrorMsg(err.message || 'Failed to generate PDF from presentation.');
      } finally {
        setIsGenerating(false);
      }
    });
  };

  const formatSize = (bytes: number) =>
    bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

  return (
    <div className="flex-1 flex flex-col min-h-screen bg-slate-50 dark:bg-[#090D14] text-slate-900 dark:text-[#E8EDF5] transition-colors duration-200">
      <Navbar />

      <main className="flex-1">
        <section className="pt-8 pb-10 sm:pt-12 sm:pb-12 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto border-b border-slate-200 dark:border-[#263448]">
          <div className="text-center space-y-3 mb-8">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[2px] text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
              <Presentation className="w-3.5 h-3.5" />
              <span>PPTX to PDF — Academic Presentation Handout Builder</span>
            </div>

            <h1 className="text-2xl sm:text-4xl lg:text-5xl font-black tracking-tight text-slate-900 dark:text-[#E8EDF5]">
              PowerPoint PPTX to PDF Converter
            </h1>

            <p className="max-w-3xl mx-auto text-xs sm:text-sm text-slate-600 dark:text-[#94A3B8] leading-relaxed">
              Convert PowerPoint (.pptx) lecture slides, speaker notes, tables, and embedded images into compact academic study PDF handouts or 16:9 slide PDFs directly in your browser.
            </p>
          </div>

          <div
            onClick={() => requireAuth(() => fileInputRef.current?.click())}
            className="max-w-4xl mx-auto p-8 rounded-[2px] border border-dashed border-slate-300 dark:border-[#263448] hover:border-amber-500 cursor-pointer bg-white dark:bg-[#141D2B] text-center transition"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pptx,.ppt,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint"
              onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
              className="hidden"
            />
            <div className="w-12 h-12 rounded-[2px] bg-slate-100 dark:bg-[#0F1623] border border-slate-200 dark:border-[#263448] text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto mb-3">
              <Upload className="w-6 h-6" />
            </div>
            <h3 className="font-semibold text-sm sm:text-base text-slate-900 dark:text-[#E8EDF5] mb-1">
              Select or Drop PowerPoint (.pptx) File
            </h3>
            <p className="text-xs text-slate-500 dark:text-[#94A3B8] mb-4">
              100% Client-side private processing — zero server uploads
            </p>
            <button
              type="button"
              className="h-10 px-5 bg-[#0F172A] hover:bg-[#1E293B] dark:bg-amber-600 dark:hover:bg-amber-500 text-white font-medium text-xs sm:text-sm rounded-[2px] inline-flex items-center gap-2 transition"
            >
              <Upload className="w-4 h-4" />
              <span>Choose PPTX File</span>
            </button>
          </div>

          {errorMsg && (
            <div className="max-w-4xl mx-auto mt-4 p-3.5 rounded-[2px] bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {isParsing && (
            <div className="max-w-4xl mx-auto mt-4 p-4 rounded-[2px] bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/40 text-xs text-blue-700 dark:text-blue-300 flex items-center gap-2.5">
              <div className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
              <span>Extracting slides, headings, images, and speaker notes...</span>
            </div>
          )}
        </section>

        {file && slides.length > 0 && (
          <section className="py-8 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
            <div className="bg-white dark:bg-[#141D2B] rounded-[2px] border border-slate-200 dark:border-[#263448] shadow-sm p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-5 border-b border-slate-200 dark:border-[#263448]">
                <div className="flex items-center gap-3">
                  <FileText className="w-6 h-6 text-amber-500" />
                  <div>
                    <h4 className="font-semibold text-sm text-slate-900 dark:text-[#E8EDF5]">
                      {file.name}
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-[#94A3B8] font-mono">
                      {slides.length} slides extracted • {formatSize(file.size)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setFile(null);
                    setSlides([]);
                    setPdfUrl(null);
                  }}
                  className="p-1.5 text-slate-400 hover:text-red-500 transition"
                  title="Remove"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-[#94A3B8] mb-1.5">
                    PDF Output Layout
                  </label>
                  <select
                    value={layout}
                    onChange={(e) => setLayout(e.target.value as any)}
                    className="w-full h-9 px-3 rounded-[2px] bg-slate-50 dark:bg-[#0F1623] border border-slate-300 dark:border-[#263448] text-xs font-medium"
                  >
                    <option value="handout-portrait">Compact Academic Handout (Minimum Pages)</option>
                    <option value="slides-landscape">16:9 Landscape Slide Deck (1 Slide/Page)</option>
                  </select>
                </div>

                <div className="flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-[#CBD5E1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeNotes}
                      onChange={(e) => setIncludeNotes(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Include Speaker / Lecture Notes</span>
                  </label>
                </div>
              </div>

              {pdfUrl && (
                <div className="p-3.5 rounded-[2px] bg-emerald-50 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/40 mb-5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>PDF Generated ({formatSize(pdfSize)})</span>
                  </div>
                  <a
                    href={pdfUrl}
                    download={`${file.name.replace(/\.pptx?$/i, '')}_slides.pdf`}
                    className="text-xs font-bold text-emerald-700 dark:text-emerald-300 underline inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Again
                  </a>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={handleConvert}
                  className="h-10 px-6 rounded-[2px] font-semibold text-xs sm:text-sm text-white bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 flex items-center gap-2 transition"
                >
                  <FileCheck className="w-4 h-4" />
                  <span>{isGenerating ? 'Generating PDF...' : 'Convert & Download PDF'}</span>
                </button>
              </div>
            </div>

            {/* Slide Previews */}
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-[#E8EDF5]">
                Extracted Slides Preview ({slides.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {slides.map((s) => (
                  <div
                    key={s.slideNumber}
                    className="p-4 rounded-[2px] bg-white dark:bg-[#141D2B] border border-slate-200 dark:border-[#263448] space-y-2"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#263448] pb-2">
                      <span className="text-[11px] font-mono font-bold text-blue-600 dark:text-blue-400">
                        SLIDE #{s.slideNumber}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {s.bullets.length} points • {s.images.length} imgs
                      </span>
                    </div>
                    <h4 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-[#E8EDF5]">
                      {s.title}
                    </h4>
                    {s.bullets.length > 0 && (
                      <ul className="space-y-1 text-[11px] text-slate-600 dark:text-[#94A3B8] max-h-28 overflow-y-auto">
                        {s.bullets.slice(0, 6).map((b, bi) => (
                          <li key={bi}>• {b.text}</li>
                        ))}
                      </ul>
                    )}
                    {s.images.length > 0 && (
                      <div className="flex gap-2 pt-1 overflow-x-auto">
                        {s.images.slice(0, 3).map((im, ii) => (
                          <img
                            key={ii}
                            src={im.dataUrl}
                            alt={im.name}
                            className="h-14 w-auto rounded border border-slate-200 dark:border-[#263448] object-contain"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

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
