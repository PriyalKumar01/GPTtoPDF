export interface YouTubeExtractedFormat {
  formatId: string;
  qualityLabel: string;
  resolution: string;
  filesizeMb?: string;
  url: string;
  ext: string;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface YouTubeExtractionResult {
  id: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  duration: number;
  durationText: string;
  filesizeMb?: string;
  downloadUrl: string;
  audioUrl?: string;
  formats: YouTubeExtractedFormat[];
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0
    ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    : `${m}:${s.toString().padStart(2, '0')}`;
}

function formatContentLength(clen: string | number | undefined, fallbackSec?: number, mbPerSec = 0.15): string | undefined {
  const bytes = typeof clen === 'string' ? parseInt(clen, 10) : typeof clen === 'number' ? clen : 0;
  if (bytes > 0 && !isNaN(bytes)) {
    const mb = bytes / (1024 * 1024);
    return mb >= 1000 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
  }
  if (fallbackSec && fallbackSec > 0) {
    const mb = fallbackSec * mbPerSec;
    return mb >= 1000 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
  }
  return undefined;
}

export async function fetchYouTubePageMetadata(videoId: string): Promise<{
  title: string;
  author: string;
  duration: number;
  visitorData: string;
  apiKey: string;
  cookieHeader: string;
}> {
  let title = '';
  let author = '';
  let duration = 0;
  let visitorData = '';
  let apiKey = '';
  let cookieHeader = '';

  try {
    const pageRes = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(7000),
    });

    if (pageRes.ok) {
      const html = await pageRes.text();
      const mSec = html.match(/"lengthSeconds":"([0-9]+)"/);
      if (mSec) duration = parseInt(mSec[1], 10);

      const mTitle = html.match(/<title>(.+?)<\/title>/);
      if (mTitle) title = mTitle[1].replace(/\s*-\s*YouTube$/, '').trim();

      const mAuthor =
        html.match(/"author":"([^"]+)"/) || html.match(/"ownerChannelName":"([^"]+)"/);
      if (mAuthor) author = mAuthor[1].trim();

      visitorData = html.match(/"visitorData":"([^"]+)"/)?.[1] || '';
      apiKey = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || '';

      const setCookies =
        typeof (pageRes.headers as any).getSetCookie === 'function'
          ? ((pageRes.headers as any).getSetCookie() as string[])
          : [pageRes.headers.get('set-cookie') || ''];
      cookieHeader = setCookies
        .map((c) => c.split(';')[0].trim())
        .filter(Boolean)
        .join('; ');
    }
  } catch {
    // non-fatal
  }

  return { title, author, duration, visitorData, apiKey, cookieHeader };
}

async function callInnerTubePlayer(
  videoId: string,
  meta: { visitorData: string; apiKey: string; cookieHeader: string },
  clientConfig: {
    client: Record<string, any>;
    ua: string;
    clientId: string;
  }
): Promise<any | null> {
  try {
    const endpoint = meta.apiKey
      ? `https://www.youtube.com/youtubei/v1/player?key=${meta.apiKey}&prettyPrint=false`
      : 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': clientConfig.ua,
        'X-YouTube-Client-Name': clientConfig.clientId,
        'X-YouTube-Client-Version': clientConfig.client.clientVersion,
        ...(meta.visitorData ? { 'X-Goog-Visitor-Id': meta.visitorData } : {}),
        ...(meta.cookieHeader ? { Cookie: meta.cookieHeader } : {}),
        Origin: 'https://www.youtube.com',
      },
      body: JSON.stringify({
        context: {
          client: {
            ...clientConfig.client,
            ...(meta.visitorData ? { visitorData: meta.visitorData } : {}),
          },
        },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) return null;
    const json = await res.json();
    if (json?.playabilityStatus?.status !== 'OK') return null;
    return json;
  } catch {
    return null;
  }
}

/**
 * Pure Node.js YouTube InnerTube extractor (works on serverless platforms like Vercel without Python/yt-dlp).
 * Combines ANDROID (muxed audio+video MP4) and VISIONOS (high-res 1080p/720p + M4A audio).
 */
export async function extractYouTubeInnerTube(
  videoId: string,
  preFetchedMeta?: Awaited<ReturnType<typeof fetchYouTubePageMetadata>>
): Promise<YouTubeExtractionResult | null> {
  const meta = preFetchedMeta || (await fetchYouTubePageMetadata(videoId));

  const [androidJson, visionOsJson] = await Promise.all([
    callInnerTubePlayer(videoId, meta, {
      client: {
        clientName: 'ANDROID',
        clientVersion: '21.26.364',
        androidSdkVersion: 30,
        osName: 'Android',
        osVersion: '11',
        hl: 'en',
        gl: 'US',
      },
      ua: 'com.google.android.youtube/21.26.364 (Linux; U; Android 11) gzip',
      clientId: '3',
    }),
    callInnerTubePlayer(videoId, meta, {
      client: {
        clientName: 'VISIONOS',
        clientVersion: '1.02',
        deviceMake: 'Apple',
        deviceModel: 'RealityDevice17,1',
        osName: 'visionOS',
        osVersion: '26.5.23O471',
        hl: 'en',
        gl: 'US',
      },
      ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
      clientId: '101',
    }),
  ]);

  const details = androidJson?.videoDetails || visionOsJson?.videoDetails;
  if (!androidJson?.streamingData && !visionOsJson?.streamingData) {
    return null;
  }

  const durSec = parseInt(details?.lengthSeconds || '0', 10) || meta.duration || 0;
  const durStr = formatDuration(durSec);
  const title = details?.title || meta.title || 'YouTube Video';
  const author = details?.author || meta.author || 'YouTube Channel';
  const thumbnailUrl =
    details?.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  const formats: YouTubeExtractedFormat[] = [];
  const seenKeys = new Set<string>();

  // 1. Direct muxed formats (with both Video + Audio) from ANDROID client
  const muxedRaw = (androidJson?.streamingData?.formats || []).filter((f: any) => f?.url);
  muxedRaw.sort((a: any, b: any) => (b.height || 0) - (a.height || 0));

  for (const f of muxedRaw) {
    const resLabel = f.qualityLabel || (f.height ? `${f.height}p` : '360p');
    const key = `mux_${resLabel}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    formats.push({
      formatId: `yt_mux_${f.itag || resLabel}`,
      qualityLabel: `${resLabel} (With Audio)`,
      resolution: resLabel,
      filesizeMb: formatContentLength(f.contentLength, durSec, 0.08),
      url: f.url,
      ext: 'mp4',
      hasVideo: true,
      hasAudio: true,
    });
  }

  // 2. High-resolution adaptive MP4 formats (1080p, 720p, 480p) + audio from VISIONOS client
  const adaptiveRaw = (visionOsJson?.streamingData?.adaptiveFormats || []).filter((f: any) => f?.url);
  const mp4Videos = adaptiveRaw.filter((f: any) => f.mimeType?.includes('video/mp4'));
  // Prefer H.264 (avc1) for broadest player compatibility, fallback to any MP4 video codec
  mp4Videos.sort((a: any, b: any) => {
    const hDiff = (b.height || 0) - (a.height || 0);
    if (hDiff !== 0) return hDiff;
    const aAvc = a.mimeType?.includes('avc1') ? 1 : 0;
    const bAvc = b.mimeType?.includes('avc1') ? 1 : 0;
    return bAvc - aAvc;
  });

  const targetHeights = [1080, 720, 480];
  for (const targetH of targetHeights) {
    const found = mp4Videos.find((f: any) => f.height === targetH || f.qualityLabel?.startsWith(`${targetH}p`));
    if (!found) continue;
    const key = `adp_${targetH}p`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const tierLabel =
      targetH === 1080 ? '1080p Full HD (Video)' : targetH === 720 ? '720p HD (Video)' : '480p SD (Video)';
    const factor = targetH === 1080 ? 0.25 : targetH === 720 ? 0.14 : 0.08;

    formats.push({
      formatId: `yt_adp_${found.itag || targetH}`,
      qualityLabel: tierLabel,
      resolution: `${targetH}p`,
      filesizeMb: formatContentLength(found.contentLength, durSec, factor),
      url: found.url,
      ext: 'mp4',
      hasVideo: true,
      hasAudio: false,
    });
  }

  // Extract best M4A/MP4 audio stream
  const audioCandidates = adaptiveRaw.filter((f: any) => f.mimeType?.includes('audio/mp4'));
  audioCandidates.sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0));
  const bestAudioUrl = audioCandidates[0]?.url;

  if (formats.length === 0) {
    return null;
  }

  return {
    id: videoId,
    title,
    author,
    thumbnailUrl,
    duration: durSec,
    durationText: durStr,
    filesizeMb: formats[0].filesizeMb,
    downloadUrl: formats[0].url,
    audioUrl: bestAudioUrl,
    formats,
  };
}

function getClenFromUrl(urlStr: string): string | undefined {
  try {
    return new URL(urlStr).searchParams.get('clen') || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Serverless-resilient YouTube resolver via Clipto (works even when datacenter IPs hit YouTube bot check).
 */
export async function extractYouTubeViaClipto(
  videoId: string,
  preFetchedMeta?: Awaited<ReturnType<typeof fetchYouTubePageMetadata>>
): Promise<YouTubeExtractionResult | null> {
  try {
    const res = await fetch('https://www.clipto.com/api/youtube', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json',
        Origin: 'https://www.clipto.com',
        Referer: 'https://www.clipto.com/media-downloader/youtube-downloader',
      },
      body: JSON.stringify({ url: `https://www.youtube.com/watch?v=${videoId}` }),
      signal: AbortSignal.timeout(9000),
    });

    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    if (!data?.success || !Array.isArray(data.medias) || data.medias.length === 0) {
      return null;
    }

    const durSec =
      (typeof data.duration === 'number' && data.duration > 0 ? data.duration : 0) ||
      preFetchedMeta?.duration ||
      0;
    const durStr = formatDuration(durSec);
    const title = preFetchedMeta?.title || data.title || 'YouTube Video';
    const author = preFetchedMeta?.author || data.author || 'YouTube Creator';
    const thumbnailUrl = data.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    const formats: YouTubeExtractedFormat[] = [];
    const seenKeys = new Set<string>();

    // 1. Progressive muxed MP4 streams (e.g., quality === '360p' or '720p' without codec tag, or itag=18/22)
    const muxedCandidates = data.medias.filter(
      (m: any) =>
        m?.type === 'video' &&
        m?.extension === 'mp4' &&
        m?.url &&
        (/^\d+p$/.test((m.quality || '').trim()) || m.url.includes('itag=18') || m.url.includes('itag=22'))
    );

    for (const m of muxedCandidates) {
      const resLabel = (m.quality || '360p').trim();
      const key = `mux_${resLabel}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const clen = getClenFromUrl(m.url);
      formats.push({
        formatId: `yt_mux_${resLabel}`,
        qualityLabel: `${resLabel} (With Audio)`,
        resolution: resLabel,
        filesizeMb: formatContentLength(clen, durSec, 0.08),
        url: m.url,
        ext: 'mp4',
        hasVideo: true,
        hasAudio: true,
      });
    }

    // 2. Adaptive MP4 streams (1080p, 720p, 480p), preferring avc1 H.264
    const adaptiveMp4 = data.medias.filter(
      (m: any) =>
        m?.type === 'video' &&
        m?.extension === 'mp4' &&
        m?.url &&
        !/^\d+p$/.test((m.quality || '').trim())
    );

    for (const targetH of [1080, 720, 480]) {
      const matching = adaptiveMp4.filter((m: any) => (m.quality || '').includes(`${targetH}p`));
      if (matching.length === 0) continue;
      const found =
        matching.find((m: any) => (m.quality || '').includes('avc1')) || matching[0];
      const key = `adp_${targetH}p`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      const clen = getClenFromUrl(found.url);
      const tierLabel =
        targetH === 1080 ? '1080p Full HD (Video)' : targetH === 720 ? '720p HD (Video)' : '480p SD (Video)';
      const factor = targetH === 1080 ? 0.25 : targetH === 720 ? 0.14 : 0.08;

      formats.push({
        formatId: `yt_adp_${targetH}`,
        qualityLabel: tierLabel,
        resolution: `${targetH}p`,
        filesizeMb: formatContentLength(clen, durSec, factor),
        url: found.url,
        ext: 'mp4',
        hasVideo: true,
        hasAudio: false,
      });
    }

    // 3. Best Audio stream (prefer m4a for widest compatibility)
    const audioList = data.medias.filter((m: any) => m?.type === 'audio' && m?.url);
    const bestAudio =
      audioList.find((m: any) => m.extension === 'm4a') || audioList[0];

    if (formats.length === 0 && !bestAudio?.url) {
      return null;
    }

    return {
      id: videoId,
      title,
      author,
      thumbnailUrl,
      duration: durSec,
      durationText: durStr,
      filesizeMb: formats[0]?.filesizeMb,
      downloadUrl: formats[0]?.url || bestAudio.url,
      audioUrl: bestAudio?.url,
      formats,
    };
  } catch {
    return null;
  }
}
