'use client';

import React, { useState, useEffect } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { DotLoader } from './DotLoader';

interface DownloaderProgressLoaderProps {
  platform: 'instagram' | 'facebook' | 'youtube' | 'audio' | 'universal';
  isComplete: boolean;
  onFinish?: () => void;
}

export function DownloaderProgressLoader({
  platform,
  isComplete,
  onFinish,
}: DownloaderProgressLoaderProps) {
  const [percent, setPercent] = useState(12);
  const [statusText, setStatusText] = useState('Connecting to media servers...');

  const platformBar = {
    instagram: 'from-[#833AB4] via-[#FD1D1D] to-[#FCAF45]',
    facebook: 'from-[#1877F2] to-[#00B4D8]',
    youtube: 'from-[#DC2626] to-[#F97316]',
    audio: 'from-[#4F46E5] to-[#00B4D8]',
    universal: 'from-[#2563EB] to-[#00B4D8]',
  }[platform];

  useEffect(() => {
    let current = 12;

    const interval = setInterval(() => {
      if (isComplete) return;

      if (current < 45) {
        current += Math.floor(Math.random() * 8) + 6;
      } else if (current < 85) {
        current += Math.floor(Math.random() * 6) + 4;
      } else if (current < 95) {
        current += 2;
      } else if (current < 98) {
        if (Math.random() > 0.4) current += 1;
      } else if (current === 98) {
        current = 99;
      }

      const capped = Math.min(99, current);
      setPercent(capped);

      if (capped < 40) {
        setStatusText('Validating URL & connecting...');
      } else if (capped < 75) {
        setStatusText('Resolving media streams...');
      } else {
        setStatusText('Preparing download options...');
      }
    }, 180);

    return () => clearInterval(interval);
  }, [isComplete]);

  useEffect(() => {
    if (isComplete) {
      setPercent(100);
      setStatusText('Media ready!');
      const timer = setTimeout(() => {
        if (onFinish) onFinish();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [isComplete, onFinish]);

  const stages = [
    { id: 1, title: 'Connecting', isDone: percent >= 35, isActive: percent < 35 },
    { id: 2, title: 'Resolving HD', isDone: percent >= 75, isActive: percent >= 35 && percent < 75 },
    { id: 3, title: 'Ready', isDone: percent >= 100, isActive: percent >= 75 && percent < 100 },
  ];

  return (
    <div className="w-full my-5 py-5 px-4 sm:px-6 rounded-[4px] bg-slate-50/80 dark:bg-[#0E1726]/80 border border-slate-200 dark:border-[#24344D] transition-all duration-200">
      <div className="max-w-md mx-auto flex flex-col items-center text-center space-y-3.5">
        <DotLoader variant="wave" />

        <div className="w-full flex items-center justify-between text-xs">
          <span className="font-medium text-slate-700 dark:text-slate-200 truncate pr-3">
            {statusText}
          </span>
          <span className="font-mono font-bold text-blue-600 dark:text-sky-400 shrink-0">
            {percent}%
          </span>
        </div>

        <div className="w-full h-1.5 bg-slate-200 dark:bg-[#1A2639] rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full bg-gradient-to-r ${platformBar} transition-all duration-200 ease-out`}
            style={{ width: `${Math.max(8, percent)}%` }}
          />
        </div>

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
