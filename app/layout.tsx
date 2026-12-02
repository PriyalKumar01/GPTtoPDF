import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ThemeProvider } from '@/lib/theme-context';
import { APP_CONFIG } from '@/lib/config';
import { InitialSplashScreen } from '@/components/InitialSplashScreen';
import { RealtimeBanGuard } from '@/components/RealtimeBanGuard';
import { WaveBackground } from '@/components/WaveBackground';

export const metadata: Metadata = {
  metadataBase: new URL(APP_CONFIG.appUrl),
  title: {
    default: 'Qwik Save — Save Reels & Posts, Merge, Compress or Convert PDF & AI Chats',
    template: '%s | Qwik Save',
  },
  description:
    'Qwik Save — Save in One Click. Save Instagram Reels & posts, Facebook & YouTube videos in HD, convert Image to PDF, Merge/Compress PDFs, and convert ChatGPT/Claude study chats to academic PDFs. Fast, private, and 100% free.',
  keywords: [
    'Qwik Save',
    'insta save',
    'instagram reel download',
    'facebook reel save',
    'img to pdf',
    'merge pdf',
    'compress pdf',
    'pdf to image',
    'video to mp3',
    'AI Chat to PDF',
    'ChatGPT to PDF',
    'Claude to PDF',
    'Gemini to PDF',
    'GPT to PDF',
    'Instagram Reel Downloader',
    'Facebook Video Downloader',
    'YouTube Shorts Downloader',
    'TikTok Video Downloader',
    'Image to PDF',
    'Video to MP3 Extractor',
    'convert chatgpt to pdf',
    'free online tools',
  ],
  authors: [{ name: APP_CONFIG.author.fullName, url: APP_CONFIG.author.linkedinUrl }],
  creator: APP_CONFIG.author.fullName,
  publisher: APP_CONFIG.name,
  alternates: {
    canonical: 'https://qwiksave.vercel.app',
  },
  icons: {
    icon: [
      { url: '/images/app-logo.png', type: 'image/png' },
      { url: '/favicon.ico' },
    ],
    shortcut: '/images/app-logo.png',
    apple: '/images/app-logo.png',
  },
  openGraph: {
    title: 'Qwik Save — Save in One Click',
    description:
      'All-in-one productivity suite: Convert AI conversations to academic PDFs, download Instagram Reels & Facebook videos, merge/compress PDFs, and extract MP3 audio. 100% free.',
    url: 'https://qwiksave.vercel.app',
    siteName: 'Qwik Save',
    images: [
      {
        url: '/images/brand-banner.jpg',
        width: 1200,
        height: 630,
        alt: 'Qwik Save — Save in One Click',
      },
    ],
    locale: 'en_US',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Qwik Save — Save in One Click',
    description:
      'Convert AI chats to PDF, download Instagram Reels, Facebook & YouTube videos in HD, and manage PDFs.',
    images: ['/images/brand-banner.jpg'],
    creator: '@PriyalKumar',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'Qwik Save',
    url: 'https://qwiksave.vercel.app',
    applicationCategory: 'UtilityApplication',
    operatingSystem: 'All',
    description:
      'Qwik Save - Save all in just one click: Convert AI conversations (ChatGPT, Claude, Gemini) into printable academic PDFs, download Instagram Reels, Facebook & YouTube videos in HD, merge/compress PDFs, and extract audio. Free and client-side private.',
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    author: {
      '@type': 'Person',
      name: 'Priyal Kumar',
      url: 'https://priyalkumar01.github.io/priyalkumar.github.io/',
      sameAs: [
        'https://www.linkedin.com/in/priyal-kumar-singh/',
        'https://college-study.netlify.app/',
      ],
    },
  };

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="icon" href="/images/app-logo.png" type="image/png" />
        <link rel="apple-touch-icon" href="/images/app-logo.png" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var p=window.location.pathname||'/';var pub=['/auth/callback','/terms','/privacy','/data-deletion','/about','/faq'];var isPub=false;for(var i=0;i<pub.length;i++){if(p.indexOf(pub[i])===0){isPub=true;break;}}var e=localStorage.getItem('qs_user_email')||localStorage.getItem('user_email')||'';var exp=parseInt(localStorage.getItem('qs_auth_expires_at')||'0',10);if(exp&&Date.now()>exp){e='';}if(!e){var m=document.cookie.match(/(?:^|; )qs_auth_session=([^;]*)/);if(m&&m[1]){var parsed=JSON.parse(decodeURIComponent(m[1]));if(parsed&&parsed.email&&(!parsed.expiresAt||Date.now()<=parsed.expiresAt)){e=parsed.email;}}}var savedTheme=localStorage.getItem('gpttopdf_theme');if(e&&savedTheme==='dark'){document.documentElement.classList.add('dark');}else{document.documentElement.classList.remove('dark');}if(!isPub&&!e){document.documentElement.classList.add('qs-needs-login');}}catch(err){document.documentElement.classList.remove('dark');document.documentElement.classList.add('qs-needs-login');}})();`,
          }}
        />
      </head>
      <body className="min-h-screen bg-[#F3F7FC] dark:bg-[#060B16] text-slate-900 dark:text-[#F1F5F9] flex flex-col selection:bg-blue-600 selection:text-white transition-colors duration-200">
        <ThemeProvider>
          <WaveBackground />
          <div
            id="qs-preboot-wall"
            aria-hidden="true"
            className="hidden fixed inset-0 z-[9998] flex-col items-center justify-center bg-transparent p-4"
          >
            <div className="w-full max-w-[420px] rounded-[28px] bg-white/65 backdrop-blur-2xl border border-white/80 shadow-[0_24px_64px_rgba(15,23,42,0.12)] px-7 py-12 text-center flex flex-col items-center justify-center">
              <img
                src="/images/app-logo.png"
                alt="Qwik Save"
                className="w-16 h-16 sm:w-[72px] sm:h-[72px] object-contain select-none mix-blend-multiply"
              />
            </div>
          </div>
          <InitialSplashScreen />
          <RealtimeBanGuard />
          <div id="qs-app-shell" className="relative z-10 flex-1 flex flex-col min-h-screen">
            {children}
          </div>
        </ThemeProvider>
      </body>
    </html>
  );
}
