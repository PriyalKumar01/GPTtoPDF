'use client';

import React, { useEffect, useState } from 'react';

interface DotLoaderProps {
  variant?: 'wave' | 'inline';
  className?: string;
  dotColorClass?: string;
}

/**
 * Clean, minimal sequential dot loader matching Qwik Save's login screen wave loader.
 */
export function DotLoader({
  variant = 'wave',
  className = '',
  dotColorClass,
}: DotLoaderProps) {
  const [activeDot, setActiveDot] = useState(0);

  useEffect(() => {
    if (variant !== 'wave') return;
    const timer = setInterval(() => {
      setActiveDot((prev) => (prev + 1) % 7);
    }, 150);
    return () => clearInterval(timer);
  }, [variant]);

  if (variant === 'inline') {
    const color = dotColorClass || 'bg-current';
    return (
      <span
        className={`inline-flex items-center gap-1 ${className}`}
        aria-hidden="true"
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${color} animate-pulse`}
          style={{ animationDelay: '0ms', animationDuration: '900ms' }}
        />
        <span
          className={`w-1.5 h-1.5 rounded-full ${color} animate-pulse`}
          style={{ animationDelay: '180ms', animationDuration: '900ms' }}
        />
        <span
          className={`w-1.5 h-1.5 rounded-full ${color} animate-pulse`}
          style={{ animationDelay: '360ms', animationDuration: '900ms' }}
        />
      </span>
    );
  }

  return (
    <div
      className={`flex items-center justify-center gap-2 ${className}`}
      aria-label="Loading"
    >
      {[0, 1, 2, 3, 4, 5, 6].map((i) => {
        const isActive = activeDot === i;
        const isNear = (activeDot + 6) % 7 === i;
        return (
          <span
            key={i}
            className={`w-2 h-2 rounded-full transition-all duration-200 ease-out ${
              isActive
                ? 'bg-[#2563EB] dark:bg-[#38BDF8] scale-125 shadow-[0_0_8px_rgba(37,99,235,0.65)]'
                : isNear
                ? 'bg-[#00B4D8] scale-110 opacity-85'
                : 'bg-slate-300 dark:bg-slate-600/70 scale-90 opacity-60'
            }`}
          />
        );
      })}
    </div>
  );
}
