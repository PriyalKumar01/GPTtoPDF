'use client';

import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { ExtractionProgress } from '@/lib/types';
import { DotLoader } from './DotLoader';

interface ProfessionalLoaderProps {
  progress: ExtractionProgress;
}

export function CuteLoader({ progress }: ProfessionalLoaderProps) {
  const percent = Math.min(100, Math.max(0, progress.percent || 12));

  const stages = [
    {
      id: 1,
      title: 'Validating',
      isDone: percent >= 30,
      isActive: percent < 30,
    },
    {
      id: 2,
      title: 'Extracting',
      isDone: percent >= 75,
      isActive: percent >= 30 && percent < 75,
    },
    {
      id: 3,
      title: 'Formatting PDF',
      isDone: percent >= 100,
      isActive: percent >= 75 && percent < 100,
    },
  ];

  return (
    <div className="mt-5 py-5 px-4 sm:px-6 rounded-[4px] bg-slate-50/80 dark:bg-[#0E1726]/80 border border-slate-200 dark:border-[#24344D] transition-all duration-200">
      <div className="max-w-md mx-auto flex flex-col items-center text-center space-y-3.5">
        {/* Clean Dot-Dot Wave Loader (matches Login/Signup style) */}
        <DotLoader variant="wave" />

        {/* Concise Status + Percentage */}
        <div className="w-full flex items-center justify-between text-xs">
          <span className="font-medium text-slate-700 dark:text-slate-200 truncate pr-3">
            {progress.message || 'Extracting conversation...'}
          </span>
          <span className="font-mono font-bold text-blue-600 dark:text-sky-400 shrink-0">
            {percent}%
          </span>
        </div>

        {/* Sleek Percentage Progress Bar Line */}
        <div className="w-full h-1.5 bg-slate-200 dark:bg-[#1A2639] rounded-full overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#00B4D8] transition-all duration-300 ease-out"
            style={{ width: `${Math.max(8, percent)}%` }}
          />
        </div>

        {/* Thin Compact Stage Boxes with Tick Marks */}
        <div className="w-full grid grid-cols-3 gap-2 pt-0.5">
          {stages.map((stage) => (
            <div
              key={stage.id}
              className={`px-2.5 py-1.5 rounded-[3px] border text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                stage.isDone
                  ? 'bg-emerald-50/90 dark:bg-emerald-950/30 border-emerald-300/80 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                  : stage.isActive
                  ? 'bg-blue-50/90 dark:bg-blue-950/30 border-blue-300/80 dark:border-blue-700/60 text-blue-700 dark:text-blue-300'
                  : 'bg-white/70 dark:bg-[#111C2E]/60 border-slate-200/80 dark:border-slate-800 text-slate-400 dark:text-slate-500'
              }`}
            >
              {stage.isDone ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : stage.isActive ? (
                <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-sky-400 animate-pulse shrink-0" />
              ) : (
                <span className="w-2 h-2 rounded-full border border-slate-300 dark:border-slate-600 shrink-0" />
              )}
              <span className="truncate">{stage.title}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
