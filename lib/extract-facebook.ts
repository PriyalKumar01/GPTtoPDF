import * as cheerio from 'cheerio';
import { extractWithYtDlp } from './ytdlp-runner';

export interface FacebookVideoFormat {
  quality: 'HD' | 'SD';
  label: string;
  url: string;
  resolution?: string;
  filesizeMb?: string;
  needsRender?: boolean;
  token?: string;
}

export interface FacebookResult {
  id: string;
  title: string;
  description?: string;
  author?: {
    name?: string;
    avatarUrl?: string;
  };
  thumbnailUrl: string;
  previewUrl?: string;
  duration?: string;
  formats: FacebookVideoFormat[];
  downloadUrl: string; // Highest quality direct playable stream
}

const USER_AGENT_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function cleanEscapedUrl(url: string): string {
  return url
    .replace(/\\u00253A/g, ':')
    .replace(/\\u00252F/g, '/')
    .replace(/\\u0026/g, '&')
    .replace(/&amp;/g, '&')
    .replace(/\\\//g, '/')
    .replace(/\\/g, '');
}

/**
 * Resolves short links such as fb.watch or facebook.com/share/r/...
 */
async function resolveFacebookUrl(url: string): Promise<string> {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT_DESKTOP,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    return res.url || url;
  } catch {
    return url;
  }
}

function formatBytesToMb(bytes: number): string | undefined {
  if (!bytes || isNaN(bytes) || bytes <= 0) return undefined;
  const mb = bytes / (1024 * 1024);
  return mb >= 1000 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(2)} MB`;
}

function getHeadersForMediaUrl(mediaUrl: string): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT_DESKTOP,
    Accept: '*/*',
  };
  try {
    const hostname = new URL(mediaUrl).hostname;
    if (hostname.includes('rapidcdn') || hostname.includes('snapsave')) {
      headers['Referer'] = 'https://snapsave.app/';
      headers['Origin'] = 'https://snapsave.app';
    }
  } catch {
    // ignore
  }
  return headers;
}

/**
 * Rapidly fetches exact byte size via HEAD, falling back to 1-byte Range GET when HEAD omits Content-Length.
 */
async function fetchFileSizeBytes(mediaUrl: string): Promise<number> {
  try {
    const headers = getHeadersForMediaUrl(mediaUrl);
    const headRes = await fetch(mediaUrl, {
      method: 'HEAD',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
    });
    const ct = headRes.headers.get('content-type') || '';
    if (headRes.ok && !ct.includes('text/html') && !ct.includes('application/json')) {
      const len = headRes.headers.get('content-length');
      if (len) {
        const bytes = parseInt(len, 10);
        if (!isNaN(bytes) && bytes > 0) return bytes;
      }
    }

    // Fallback: 1-byte Range request for CDNs that omit Content-Length on HEAD
    const rangeRes = await fetch(mediaUrl, {
      method: 'GET',
      headers: { ...headers, Range: 'bytes=0-0' },
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
    });
    const rangeCt = rangeRes.headers.get('content-type') || '';
    if ((rangeRes.status === 206 || rangeRes.ok) && !rangeCt.includes('text/html') && !rangeCt.includes('application/json')) {
      const cr = rangeRes.headers.get('content-range');
      if (cr) {
        const totalMatch = cr.match(/\/(\d+)$/);
        if (totalMatch) {
          const total = parseInt(totalMatch[1], 10);
          if (!isNaN(total) && total > 0) return total;
        }
      }
      const cl = rangeRes.headers.get('content-length');
      if (cl) {
        const bytes = parseInt(cl, 10);
        if (!isNaN(bytes) && bytes > 1) return bytes;
      }
    }
  } catch {
    // Graceful fallback
  }
  return 0;
}

function decodeJwtPayload(urlStr: string): Record<string, any> | null {
  try {
    const token = new URL(urlStr).searchParams.get('token');
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length < 2) return null;
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * Rapidly attempts to fetch real content-length to display accurate MB size (supports SnapSave JWTs).
 */
async function fetchFileSizeMb(mediaUrl: string): Promise<string | undefined> {
  // Handle SnapSave render.php JWT (contains separate video_url + audio_url)
  if (mediaUrl.includes('render.php')) {
    const payload = decodeJwtPayload(mediaUrl);
    if (payload?.video_url) {
      const [vBytes, aBytes] = await Promise.all([
        fetchFileSizeBytes(payload.video_url),
        payload.audio_url ? fetchFileSizeBytes(payload.audio_url) : Promise.resolve(0),
      ]);
      const total = vBytes + aBytes;
      if (total > 0) return formatBytesToMb(total);
    }
    return undefined;
  }

  let bytes = await fetchFileSizeBytes(mediaUrl);
  if (!bytes && mediaUrl.includes('rapidcdn.app')) {
    const payload = decodeJwtPayload(mediaUrl);
    if (payload?.url) {
      bytes = await fetchFileSizeBytes(payload.url);
    }
  }
  return formatBytesToMb(bytes);
}

function parseResolutionInfo(resStr: string, index: number): {
  resNum: number;
  resolution: string;
  label: string;
  quality: 'HD' | 'SD';
} {
  const clean = resStr.toLowerCase();
  if (clean.includes('2160') || clean.includes('4k')) {
    return { resNum: 2160, resolution: '2160p', label: '2160p 4K UHD', quality: 'HD' };
  }
  if (clean.includes('1440') || clean.includes('2k')) {
    return { resNum: 1440, resolution: '1440p', label: '1440p 2K QHD', quality: 'HD' };
  }
  if (clean.includes('1080')) {
    return { resNum: 1080, resolution: '1080p', label: '1080p Full HD', quality: 'HD' };
  }
  if (clean.includes('720')) {
    return { resNum: 720, resolution: '720p', label: '720p HD', quality: 'HD' };
  }
  if (clean.includes('480')) {
    return { resNum: 480, resolution: '480p', label: '480p SD', quality: 'SD' };
  }
  if (clean.includes('360')) {
    return { resNum: 360, resolution: '360p', label: '360p SD', quality: 'SD' };
  }
  if (clean.includes('hd')) {
    return index === 0
      ? { resNum: 1080, resolution: '1080p', label: '1080p Full HD', quality: 'HD' }
      : { resNum: 720, resolution: '720p', label: '720p HD', quality: 'HD' };
  }
  return { resNum: 360, resolution: '360p', label: '360p SD', quality: 'SD' };
}

/**
 * Extracts Facebook video/reel media stream links (Supports Long Videos, Watch & Reels)
 */
export async function extractFacebookMedia(inputUrl: string): Promise<FacebookResult> {
  let targetUrl = inputUrl.trim();

  // Engine 1: SnapSave Media Downloader (Real Thumbnails, Direct + Muxed Streams, Exact Sizes)
  try {
    const { snapsave } = await import('snapsave-media-downloader');
    const snapData = await snapsave(targetUrl);

    if (snapData && snapData.success && snapData.data && snapData.data.media && snapData.data.media.length > 0) {
      const mediaList = snapData.data.media;
      const seenResolutions = new Set<string>();
      const candidateItems: Array<{
        item: any;
        parsed: ReturnType<typeof parseResolutionInfo>;
        needsRender: boolean;
      }> = [];

      for (let i = 0; i < mediaList.length; i++) {
        const item = mediaList[i];
        if (!item?.url || !item.url.startsWith('http')) continue;
        const resStr = item.resolution || (i === 0 ? '1080p (HD)' : i === 1 ? '720p (HD)' : '360p (SD)');
        const parsed = parseResolutionInfo(resStr, i);

        // Avoid identical duplicate resolution options
        if (seenResolutions.has(parsed.resolution)) continue;
        seenResolutions.add(parsed.resolution);

        const needsRender = Boolean(item.shouldRender) || item.url.includes('render.php');
        candidateItems.push({ item, parsed, needsRender });
      }

      const sizedFormats = await Promise.all(
        candidateItems.map(async ({ item, parsed, needsRender }) => {
          const size = await fetchFileSizeMb(item.url);
          return {
            resNum: parsed.resNum,
            format: {
              quality: parsed.quality,
              label: parsed.label,
              url: item.url,
              resolution: parsed.resolution,
              filesizeMb: size,
              needsRender,
            } as FacebookVideoFormat,
          };
        })
      );

      // Sort highest resolution first (2160p -> 1440p -> 1080p -> 720p -> 480p -> 360p)
      sizedFormats.sort((a, b) => b.resNum - a.resNum);
      const formats = sizedFormats.map((entry) => entry.format);

      if (formats.length > 0) {
        const idMatch =
          targetUrl.match(/share\/(?:v|r)\/([^/?]+)/) ||
          targetUrl.match(/(?:videos|reel)\/([0-9]+)/) ||
          targetUrl.match(/[?&]v=([0-9]+)/);
        const id = idMatch ? idMatch[1] : `fb_${Date.now()}`;

        // Prefer a direct playable MP4 stream (not render.php) for the video preview player
        const directPlayable =
          formats.find((f) => !f.needsRender && f.quality === 'HD') ||
          formats.find((f) => !f.needsRender) ||
          formats[0];

        return {
          id,
          title: (snapData.data.description && snapData.data.description.length > 3)
            ? snapData.data.description.slice(0, 100)
            : 'Facebook Reel / Video',
          description: snapData.data.description || undefined,
          author: {
            name: 'Facebook Creator',
          },
          thumbnailUrl:
            (snapData.data as any).preview ||
            (snapData.data as any).thumbnail ||
            (snapData.data as any).thumb ||
            (snapData.data as any).image ||
            directPlayable.url,
          duration: (snapData.data as any).duration || undefined,
          formats,
          downloadUrl: directPlayable.url,
        };
      }
    }
  } catch (err) {
    console.warn('snapsave facebook extraction failed, trying fallbacks:', err);
  }

  // Engine 2: yt-dlp Native Engine (Only muxed audio+video streams with verified real sizes)
  try {
    const ytdlp = await extractWithYtDlp(targetUrl, 30000);
    if (ytdlp && ytdlp.videoUrl) {
      const muxedFormats = (ytdlp.formats || []).filter((f) => f.hasVideo && f.hasAudio && f.url);
      const formats: FacebookVideoFormat[] = [];
      const seen = new Set<string>();

      for (const f of muxedFormats) {
        if (seen.has(f.url)) continue;
        seen.add(f.url);
        const isHd = f.qualityLabel?.includes('HD') || (f.resolution && parseInt(f.resolution) >= 720);
        const realSize = await fetchFileSizeMb(f.url);
        formats.push({
          quality: isHd ? 'HD' : 'SD',
          label: f.qualityLabel || (isHd ? '720p HD' : '360p SD'),
          url: f.url,
          resolution: f.resolution,
          filesizeMb: realSize || f.filesizeMb,
        });
      }

      if (formats.length === 0) {
        const realSize = await fetchFileSizeMb(ytdlp.videoUrl);
        formats.push({
          quality: 'HD',
          label: 'HD MP4',
          url: ytdlp.videoUrl,
          filesizeMb: realSize || ytdlp.filesizeMb,
        });
      }

      const durSec = ytdlp.duration || 0;
      const h = Math.floor(durSec / 3600);
      const m = Math.floor((durSec % 3600) / 60);
      const s = Math.floor(durSec % 60);
      const durStr = durSec > 0
        ? (h > 0
            ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
            : `${m}:${s.toString().padStart(2, '0')}`)
        : undefined;

      return {
        id: ytdlp.id,
        title: ytdlp.title || 'Facebook Video',
        description: ytdlp.description,
        author: {
          name: ytdlp.uploader || ytdlp.channel || 'Facebook Creator',
        },
        thumbnailUrl: ytdlp.thumbnailUrl,
        duration: durStr,
        formats,
        downloadUrl: formats[0].url,
      };
    }
  } catch (err) {
    console.warn('yt-dlp facebook extraction failed, trying fallbacks:', err);
  }

  // Engine 3: btch.fbdown (High-speed rapidcdn tokenized streams)
  try {
    const btch = await import('btch-downloader');
    const fbdown = (btch as any).default?.fbdown || (btch as any).fbdown;
    if (typeof fbdown === 'function') {
      const fbRes = await fbdown(targetUrl);
      if (fbRes && fbRes.status && (fbRes.HD || fbRes.Normal_video)) {
        const formats: FacebookVideoFormat[] = [];
        if (fbRes.HD) {
          const hdSize = await fetchFileSizeMb(fbRes.HD);
          formats.push({
            quality: 'HD',
            label: 'HD Video',
            url: fbRes.HD,
            resolution: '720p+',
            filesizeMb: hdSize,
          });
        }
        if (fbRes.Normal_video && fbRes.Normal_video !== fbRes.HD) {
          const sdSize = await fetchFileSizeMb(fbRes.Normal_video);
          formats.push({
            quality: 'SD',
            label: 'SD Video',
            url: fbRes.Normal_video,
            resolution: '360p/480p',
            filesizeMb: sdSize,
          });
        }
        if (formats.length > 0) {
          const idMatch =
            targetUrl.match(/share\/(?:v|r)\/([^/?]+)/) ||
            targetUrl.match(/(?:videos|reel)\/([0-9]+)/) ||
            targetUrl.match(/[?&]v=([0-9]+)/);
          const id = idMatch ? idMatch[1] : `fb_${Date.now()}`;
          return {
            id,
            title: fbRes.title || 'Facebook Video / Reel',
            author: { name: 'Facebook Creator' },
            thumbnailUrl: fbRes.thumbnail || fbRes.thumb || formats[0].url,
            formats,
            downloadUrl: formats[0].url,
          };
        }
      }
    }
  } catch (err) {
    console.warn('btch.fbdown failed, falling back:', err);
  }

  // If short link or share link, resolve target
  if (targetUrl.includes('fb.watch') || targetUrl.includes('/share/')) {
    targetUrl = await resolveFacebookUrl(targetUrl);
  }

  // Engine 3: Cheerio direct HTML parsing
  const response = await fetch(targetUrl, {
    headers: {
      'User-Agent': USER_AGENT_DESKTOP,
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
      'Upgrade-Insecure-Requests': '1',
    },
    next: { revalidate: 0 },
  });

  if (!response.ok) {
    throw new Error(`Failed to load Facebook page (${response.status})`);
  }

  const html = await response.text();
  const $ = cheerio.load(html);

  // Extract metadata
  const ogTitle =
    $('meta[property="og:title"]').attr('content') ||
    $('title').text().replace(/ \| Facebook$/i, '') ||
    'Facebook Video';
  const ogDescription = $('meta[property="og:description"]').attr('content') || '';
  const ogImage =
    $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    '';

  let hdUrl: string | null = null;
  let sdUrl: string | null = null;

  const hdPatterns = [
    /"browser_native_hd_url"\s*:\s*"([^"]+)"/,
    /"playable_url_quality_hd"\s*:\s*"([^"]+)"/,
    /"hd_src"\s*:\s*"([^"]+)"/,
    /"hd_src_no_ratelimit"\s*:\s*"([^"]+)"/,
  ];

  for (const pattern of hdPatterns) {
    const match = html.match(pattern);
    if (match && match[1]) {
      hdUrl = cleanEscapedUrl(match[1]);
      break;
    }
  }

  const sdPatterns = [
    /"browser_native_sd_url"\s*:\s*"([^"]+)"/,
    /"playable_url"\s*:\s*"([^"]+)"/,
    /"sd_src"\s*:\s*"([^"]+)"/,
    /"sd_src_no_ratelimit"\s*:\s*"([^"]+)"/,
  ];

  for (const pattern of sdPatterns) {
    const match = html.match(pattern);
    if (match && match[1]) {
      sdUrl = cleanEscapedUrl(match[1]);
      break;
    }
  }

  if (!hdUrl && !sdUrl) {
    const ogVideo =
      $('meta[property="og:video"]').attr('content') ||
      $('meta[property="og:video:url"]').attr('content') ||
      $('meta[property="og:video:secure_url"]').attr('content');
    if (ogVideo) {
      sdUrl = ogVideo;
    }
  }

  if (!hdUrl && !sdUrl) {
    $('script').each((_, el) => {
      const content = $(el).html() || '';
      if (content.includes('playable_url')) {
        const hdMatch = content.match(/"playable_url_quality_hd"\s*:\s*"([^"]+)"/);
        const sdMatch = content.match(/"playable_url"\s*:\s*"([^"]+)"/);
        if (hdMatch && hdMatch[1] && !hdUrl) hdUrl = cleanEscapedUrl(hdMatch[1]);
        if (sdMatch && sdMatch[1] && !sdUrl) sdUrl = cleanEscapedUrl(sdMatch[1]);
      }
    });
  }

  if (!hdUrl && !sdUrl) {
    throw new Error(
      'Could not extract video stream. The video might be private, restricted to logged-in users, or the link is invalid.'
    );
  }

  const formats: FacebookVideoFormat[] = [];
  if (hdUrl) {
    const size = await fetchFileSizeMb(hdUrl);
    formats.push({
      quality: 'HD',
      label: 'High Definition (720p/1080p)',
      url: hdUrl,
      resolution: 'HD 720p+',
      filesizeMb: size,
    });
  }
  if (sdUrl && sdUrl !== hdUrl) {
    const size = await fetchFileSizeMb(sdUrl);
    formats.push({
      quality: 'SD',
      label: 'Standard Definition (360p/480p)',
      url: sdUrl,
      resolution: 'SD 360p',
      filesizeMb: size,
    });
  }

  const primaryDownload = hdUrl || sdUrl || '';

  const idMatch =
    targetUrl.match(/(?:videos|reel|v)\/([0-9]+)/) ||
    targetUrl.match(/[?&]v=([0-9]+)/);
  const id = idMatch ? idMatch[1] : `fb_${Date.now()}`;

  return {
    id,
    title: ogTitle || 'Facebook Video',
    description: ogDescription || undefined,
    thumbnailUrl: ogImage,
    formats,
    downloadUrl: primaryDownload,
  };
}
