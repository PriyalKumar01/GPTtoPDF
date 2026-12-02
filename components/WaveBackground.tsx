'use client';

import React from 'react';

export function WaveBackground() {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 overflow-hidden pointer-events-none select-none bg-[#F3F7FC] dark:bg-[#060B16] transition-colors duration-300"
    >
      {/* Light Mode Soft Mesh & Flowing Ribbons */}
      <div className="dark:hidden absolute inset-0">
        {/* Soft Ambient Mesh Glows */}
        <div className="absolute -top-32 -left-24 w-[42rem] h-[42rem] rounded-full bg-sky-300/45 blur-[110px]" />
        <div className="absolute top-[15%] -right-24 w-[38rem] h-[38rem] rounded-full bg-orange-200/45 blur-[110px]" />
        <div className="absolute -bottom-36 left-[20%] w-[44rem] h-[44rem] rounded-full bg-blue-400/35 blur-[120px]" />
        <div className="absolute -bottom-24 -right-20 w-[34rem] h-[34rem] rounded-full bg-violet-300/40 blur-[110px]" />

        {/* Flowing Layered Wave SVGs */}
        <svg
          className="absolute inset-0 w-full h-full"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="qsLightWave1" x1="0" y1="0" x2="1440" y2="900" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.48" />
              <stop offset="45%" stopColor="#38BDF8" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#FDBA74" stopOpacity="0.34" />
            </linearGradient>
            <linearGradient id="qsLightWave2" x1="1440" y1="0" x2="0" y2="900" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#C4B5FD" stopOpacity="0.42" />
              <stop offset="50%" stopColor="#93C5FD" stopOpacity="0.30" />
              <stop offset="100%" stopColor="#2563EB" stopOpacity="0.42" />
            </linearGradient>
            <linearGradient id="qsLightWave3" x1="200" y1="80" x2="1320" y2="820" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#BAE6FD" stopOpacity="0.55" />
              <stop offset="55%" stopColor="#DDD6FE" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#FED7AA" stopOpacity="0.48" />
            </linearGradient>
          </defs>

          <path
            d="M-120,260 C180,60 460,360 760,210 C1040,70 1240,220 1560,110 L1560,960 L-120,960 Z"
            fill="url(#qsLightWave1)"
          />
          <path
            d="M-140,680 C180,470 430,220 790,340 C1120,450 1290,140 1560,250 L1560,960 L-140,960 Z"
            fill="url(#qsLightWave2)"
          />
          <path
            d="M-100,480 C220,760 560,380 860,520 C1140,650 1320,390 1560,460 L1560,960 L-100,960 Z"
            fill="url(#qsLightWave3)"
            opacity="0.7"
          />
          {/* Crisp Glass Wave Highlights */}
          <path
            d="M-80,290 C240,120 520,390 830,240 C1110,105 1300,255 1540,140"
            stroke="#FFFFFF"
            strokeOpacity="0.55"
            strokeWidth="2"
          />
          <path
            d="M-60,620 C240,410 530,610 860,440 C1160,290 1320,460 1540,360"
            stroke="#FFFFFF"
            strokeOpacity="0.45"
            strokeWidth="1.5"
          />
        </svg>
      </div>

      {/* Dark Mode Glowing Mesh & Flowing Ribbons */}
      <div className="hidden dark:block absolute inset-0">
        <div className="absolute -top-32 -left-24 w-[42rem] h-[42rem] rounded-full bg-blue-600/25 blur-[120px]" />
        <div className="absolute top-[18%] -right-24 w-[38rem] h-[38rem] rounded-full bg-indigo-500/20 blur-[120px]" />
        <div className="absolute -bottom-36 left-[18%] w-[44rem] h-[44rem] rounded-full bg-sky-500/20 blur-[130px]" />
        <div className="absolute -bottom-24 -right-16 w-[34rem] h-[34rem] rounded-full bg-violet-600/25 blur-[120px]" />

        <svg
          className="absolute inset-0 w-full h-full"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id="qsDarkWave1" x1="0" y1="0" x2="1440" y2="900" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.34" />
              <stop offset="50%" stopColor="#0284C7" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#6D28D9" stopOpacity="0.28" />
            </linearGradient>
            <linearGradient id="qsDarkWave2" x1="1440" y1="0" x2="0" y2="900" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4F46E5" stopOpacity="0.30" />
              <stop offset="55%" stopColor="#0EA5E9" stopOpacity="0.20" />
              <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.38" />
            </linearGradient>
            <linearGradient id="qsDarkWave3" x1="200" y1="100" x2="1320" y2="840" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0369A1" stopOpacity="0.30" />
              <stop offset="55%" stopColor="#312E81" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#5B21B6" stopOpacity="0.30" />
            </linearGradient>
          </defs>

          <path
            d="M-120,260 C180,60 460,360 760,210 C1040,70 1240,220 1560,110 L1560,960 L-120,960 Z"
            fill="url(#qsDarkWave1)"
          />
          <path
            d="M-140,680 C180,470 430,220 790,340 C1120,450 1290,140 1560,250 L1560,960 L-140,960 Z"
            fill="url(#qsDarkWave2)"
          />
          <path
            d="M-100,480 C220,760 560,380 860,520 C1140,650 1320,390 1560,460 L1560,960 L-100,960 Z"
            fill="url(#qsDarkWave3)"
            opacity="0.75"
          />
          {/* Subtle Luminous Wave Rim Lines */}
          <path
            d="M-80,290 C240,120 520,390 830,240 C1110,105 1300,255 1540,140"
            stroke="#38BDF8"
            strokeOpacity="0.22"
            strokeWidth="1.5"
          />
          <path
            d="M-60,620 C240,410 530,610 860,440 C1160,290 1320,460 1540,360"
            stroke="#818CF8"
            strokeOpacity="0.18"
            strokeWidth="1.25"
          />
        </svg>
      </div>
    </div>
  );
}
