import { NextRequest, NextResponse } from 'next/server';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { extractWithYtDlp } from '@/lib/ytdlp-runner';
import { extractFacebookMedia } from '@/lib/extract-facebook';
import { extractInstagramMedia } from '@/lib/extract-instagram';
import {
  extractYouTubeInnerTube,
  extractYouTubeViaClipto,
  fetchYouTubePageMetadata,
} from '@/lib/extract-youtube';
import { buildPreviewStreamUrl, isHttpUrl, sealMediaToken } from '@/lib/secure-link';

const execFileAsync = promisify(execFile);

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function unwrapAndSealUrl(rawOrProxyUrl: string | undefined, filename: string): { token: string; previewUrl: string } {
  if (!rawOrProxyUrl) return { token: '', previewUrl: '' };
  let targetUrl = rawOrProxyUrl;
  let targetFilename = filename;

  if (rawOrProxyUrl.startsWith('/api/proxy-download')) {
    try {
      const parsed = new URL(rawOrProxyUrl, 'https://localhost');
      const u = parsed.searchParams.get('url');
      const fn = parsed.searchParams.get('filename');
      if (u) targetUrl = u;
      if (fn) targetFilename = fn;
      const existingToken = parsed.searchParams.get('t');
      if (existingToken) {
        return {
          token: existingToken,
          previewUrl: `/api/proxy-download?t=${encodeURIComponent(existingToken)}&inline=1`,
        };
      }
    } catch {
      // ignore
    }
  }

  if (!isHttpUrl(targetUrl)) return { token: '', previewUrl: rawOrProxyUrl };
  const token = sealMediaToken(targetUrl, targetFilename);
  return {
    token,
    previewUrl: buildPreviewStreamUrl(targetUrl, targetFilename),
  };
}

function sealUniversalData(data: any) {
  if (!data || typeof data !== 'object') return data;
  const baseId = data.id || 'media';
  const platform = data.platform || 'video';

  const dl = unwrapAndSealUrl(data.downloadUrl, `${platform}_${baseId}.mp4`);
  const hd = unwrapAndSealUrl(data.hdDownloadUrl, `${platform}_${baseId}_hd.mp4`);
  const aud = unwrapAndSealUrl(data.audioUrl, `audio_${baseId}.mp3`);
  const thumb = unwrapAndSealUrl(data.thumbnailUrl, `thumbnail_${baseId}.jpg`);

  const sealedFormats = Array.isArray(data.formats)
    ? data.formats.map((fmt: any, idx: number) => {
        const ext = fmt.ext || 'mp4';
        const labelSlug = (fmt.qualityLabel || `q${idx}`).replace(/\s+/g, '_');
        const fSealed = unwrapAndSealUrl(fmt.directUrl || fmt.url, `${platform}_${baseId}_${labelSlug}.${ext}`);
        const { directUrl: _omit, ...rest } = fmt;
        return {
          ...rest,
          token: fSealed.token,
          url: fSealed.previewUrl,
        };
      })
    : undefined;

  return {
    ...data,
    downloadUrl: dl.previewUrl,
    downloadToken: dl.token,
    ...(data.hdDownloadUrl ? { hdDownloadUrl: hd.previewUrl, hdDownloadToken: hd.token } : {}),
    ...(data.audioUrl ? { audioUrl: aud.previewUrl, audioToken: aud.token } : {}),
    ...(data.thumbnailUrl ? { thumbnailUrl: thumb.previewUrl, thumbnailToken: thumb.token } : {}),
    ...(sealedFormats ? { formats: sealedFormats } : {}),
    directDownloadUrl: undefined,
  };
}

export async function POST(request: NextRequest) {
  const innerRes = await handleUniversalPost(request);
  try {
    const json = await innerRes.json();
    if (json?.success && json?.data) {
      return NextResponse.json(
        { success: true, data: sealUniversalData(json.data) },
        { status: innerRes.status }
      );
    }
    return NextResponse.json(json, { status: innerRes.status });
  } catch {
    return innerRes;
  }
}

async function handleUniversalPost(request: NextRequest) {
  try {
    const { url } = await request.json().catch(() => ({}));

    if (!url || typeof url !== 'string' || !url.trim()) {
      return NextResponse.json({ error: 'Please provide a valid video link' }, { status: 400 });
    }

    const trimmedUrl = url.trim();

    // 1. TikTok Detection & Extraction (via TikWM API - High-speed, No watermark)
    if (trimmedUrl.includes('tiktok.com')) {
      const tikRes = await fetch(`https://tikwm.com/api/?url=${encodeURIComponent(trimmedUrl)}`);
      const tikJson = await tikRes.json();

      if (tikJson.code === 0 && tikJson.data) {
        const d = tikJson.data;
        return NextResponse.json({
          success: true,
          data: {
            id: d.id || `tiktok_${Date.now()}`,
            platform: 'tiktok',
            platformName: 'TikTok',
            title: d.title || 'TikTok Video',
            author: {
              name: d.author?.nickname || 'TikTok Creator',
              username: d.author?.unique_id || '',
              avatarUrl: d.author?.avatar,
            },
            thumbnailUrl: d.cover || d.origin_cover,
            downloadUrl: d.play, // Direct HD without watermark!
            hdDownloadUrl: d.hdplay || d.play,
            audioUrl: d.music,
            duration: d.duration,
            metrics: {
              views: d.play_count,
              likes: d.digg_count,
              comments: d.comment_count,
              shares: d.share_count,
            },
          },
        });
      } else {
        throw new Error(tikJson.msg || 'Unable to fetch this TikTok video.');
      }
    }

    // 2. YouTube Detection & Extraction (High-Speed yt-dlp + Multi-tier Fallbacks)
    if (trimmedUrl.includes('youtube.com') || trimmedUrl.includes('youtu.be')) {
      const ytIdMatch =
        trimmedUrl.match(/(?:youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=|shorts\/)([^#&?]*)/);
      const videoId = ytIdMatch && ytIdMatch[1].length === 11 ? ytIdMatch[1] : null;

      if (!videoId) {
        throw new Error('Invalid YouTube video link format');
      }

      // Pre-fetch YouTube web metadata + cookies + visitorData once
      const ytMeta = await fetchYouTubePageMetadata(videoId);
      const ytDirectSeconds = ytMeta.duration;
      const ytDirectTitle = ytMeta.title;
      const ytDirectAuthor = ytMeta.author;

      const formatSizeTier = (sec: number, mbPerSec: number): string => {
        const mb = sec * mbPerSec;
        return mb >= 1000 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
      };

      // Engine 0: Primary High-Speed & Long Video Stream Resolver via yt-dlp (local/VPS with Python)
      try {
        const ytdlp = await extractWithYtDlp(trimmedUrl, 25000);
        if (ytdlp && (ytdlp.videoUrl || (ytdlp.formats && ytdlp.formats.length > 0))) {
          const durSec = ytdlp.duration || ytDirectSeconds || 0;
          const h = Math.floor(durSec / 3600);
          const m = Math.floor((durSec % 3600) / 60);
          const s = Math.floor(durSec % 60);
          const durStr = h > 0
            ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
            : `${m}:${s.toString().padStart(2, '0')}`;

          const safeFormats = (ytdlp.formats || []).map((f, idx) => {
            const rawUrl = f.url;
            const safeUrl = rawUrl.includes('googlevideo.com')
              ? `/api/proxy-download?url=${encodeURIComponent(rawUrl)}&filename=QwikSave_YouTube_${videoId}_${idx + 1}.mp4`
              : rawUrl;

            return {
              formatId: f.formatId,
              qualityLabel: f.qualityLabel,
              resolution: f.resolution,
              filesizeMb: f.filesizeMb,
              url: safeUrl,
              directUrl: rawUrl,
              hasVideo: f.hasVideo,
              hasAudio: f.hasAudio,
            };
          });

          return NextResponse.json({
            success: true,
            data: {
              id: videoId,
              platform: 'youtube',
              platformName: trimmedUrl.includes('/shorts/') ? 'YouTube Shorts' : 'YouTube',
              title: ytdlp.title,
              author: { name: ytdlp.uploader || ytdlp.channel || 'YouTube Creator', username: '' },
              thumbnailUrl: ytdlp.thumbnailUrl,
              downloadUrl: safeFormats[0]?.url || ytdlp.videoUrl,
              directDownloadUrl: safeFormats[0]?.directUrl || ytdlp.videoUrl,
              audioUrl: ytdlp.audioUrl,
              duration: durSec,
              durationText: durStr,
              youtubeId: videoId,
              filesizeMb: ytdlp.filesizeMb,
              formats: safeFormats,
            },
          });
        }
      } catch (ytdlpErr) {
        console.warn('Primary yt-dlp YouTube extraction failed, trying InnerTube:', ytdlpErr);
      }

      // Engine 1: Pure Node.js YouTube InnerTube (ANDROID muxed + VISIONOS 1080p/720p/audio, works on Vercel!)
      try {
        const ytInner = await extractYouTubeInnerTube(videoId, ytMeta);
        if (ytInner && ytInner.formats.length > 0) {
          return NextResponse.json({
            success: true,
            data: {
              id: videoId,
              platform: 'youtube',
              platformName: trimmedUrl.includes('/shorts/') ? 'YouTube Shorts' : 'YouTube',
              title: ytInner.title,
              author: { name: ytInner.author, username: '' },
              thumbnailUrl: ytInner.thumbnailUrl,
              downloadUrl: ytInner.downloadUrl,
              directDownloadUrl: ytInner.downloadUrl,
              audioUrl: ytInner.audioUrl,
              duration: ytInner.duration,
              durationText: ytInner.durationText,
              youtubeId: videoId,
              filesizeMb: ytInner.filesizeMb,
              formats: ytInner.formats.map((f) => ({
                ...f,
                directUrl: f.url,
              })),
            },
          });
        }
      } catch (innerErr) {
        console.warn('InnerTube YouTube extractor failed, trying fallbacks:', innerErr);
      }

      // Engine 2: Serverless-resilient Clipto resolver (works when datacenter IPs hit YouTube bot check)
      try {
        const ytClipto = await extractYouTubeViaClipto(videoId, ytMeta);
        if (ytClipto && (ytClipto.formats.length > 0 || ytClipto.audioUrl)) {
          return NextResponse.json({
            success: true,
            data: {
              id: videoId,
              platform: 'youtube',
              platformName: trimmedUrl.includes('/shorts/') ? 'YouTube Shorts' : 'YouTube',
              title: ytClipto.title,
              author: { name: ytClipto.author, username: '' },
              thumbnailUrl: ytClipto.thumbnailUrl,
              downloadUrl: ytClipto.downloadUrl,
              directDownloadUrl: ytClipto.downloadUrl,
              audioUrl: ytClipto.audioUrl,
              duration: ytClipto.duration,
              durationText: ytClipto.durationText,
              youtubeId: videoId,
              filesizeMb: ytClipto.filesizeMb,
              formats: ytClipto.formats.map((f) => ({
                ...f,
                directUrl: f.url,
              })),
            },
          });
        }
      } catch (cliptoErr) {
        console.warn('Clipto YouTube fallback failed:', cliptoErr);
      }

      // Engine 2: Direct Mobile Web Player Scraper (Zero bot block, Full Audio & Video for long dramas/movies/lectures)
      try {
        const ytWatchRes = await fetch(`https://m.youtube.com/watch?v=${videoId}`, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
          },
          signal: AbortSignal.timeout(9000),
        });

        if (ytWatchRes.ok) {
          const ytHtml = await ytWatchRes.text();
          const prMatch = ytHtml.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/);
          if (prMatch) {
            const pr = JSON.parse(prMatch[1]);
            const details = pr.videoDetails || {};
            const streamingData = pr.streamingData || {};
            const progressiveFormats = streamingData.formats || [];
            const validFormats = progressiveFormats.filter((f: any) => f.url);

            if (validFormats.length > 0) {
              const durSec = parseInt(details.lengthSeconds || '0', 10);
              const h = Math.floor(durSec / 3600);
              const m = Math.floor((durSec % 3600) / 60);
              const s = Math.floor(durSec % 60);
              const durStr =
                h > 0
                  ? `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
                  : `${m}:${s.toString().padStart(2, '0')}`;

              const safeFormats = validFormats.map((f: any, idx: number) => {
                const rawUrl = f.url;
                const safeUrl = rawUrl.includes('googlevideo.com')
                  ? `/api/proxy-download?url=${encodeURIComponent(rawUrl)}&filename=QwikSave_YouTube_${videoId}_${idx + 1}.mp4`
                  : rawUrl;
                const sizeBytes = f.contentLength ? parseInt(f.contentLength, 10) : 0;
                const sizeMb = sizeBytes > 0
                  ? (sizeBytes / (1024 * 1024)).toFixed(2) + ' MB'
                  : durSec > 0
                  ? (durSec * 0.15).toFixed(1) + ' MB'
                  : 'HD Stream';

                return {
                  formatId: `yt_${f.itag || idx}`,
                  qualityLabel: `${f.qualityLabel || '720p HD MP4'} (${sizeMb})`,
                  resolution: f.qualityLabel || '720p HD',
                  filesizeMb: sizeMb,
                  url: safeUrl,
                  directUrl: rawUrl,
                  hasVideo: true,
                  hasAudio: true,
                };
              });

              return NextResponse.json({
                success: true,
                data: {
                  id: videoId,
                  platform: 'youtube',
                  platformName: trimmedUrl.includes('/shorts/') ? 'YouTube Shorts' : 'YouTube',
                  title: details.title || 'YouTube Video',
                  author: {
                    name: details.author || 'YouTube Channel',
                    username: '',
                  },
                  thumbnailUrl:
                    details.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
                    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
                  downloadUrl: safeFormats[0].url,
                  directDownloadUrl: validFormats[0].url,
                  duration: durSec,
                  durationText: durStr,
                  youtubeId: videoId,
                  filesizeMb: safeFormats[0].filesizeMb,
                  formats: safeFormats,
                },
              });
            }
          }
        }
      } catch (mYtErr) {
        console.warn('Direct mobile YouTube extractor in universal route failed:', mYtErr);
      }



      // Fallback: Fetch official YouTube oEmbed metadata if available
      let title = ytDirectTitle || 'YouTube Video';
      let authorName = 'YouTube Channel';
      try {
        const oembedRes = await fetch(
          `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
          { signal: AbortSignal.timeout(4000) }
        );
        if (oembedRes.ok) {
          const oembed = await oembedRes.json();
          title = oembed.title || title;
          authorName = oembed.author_name || authorName;
        }
      } catch {
        // silent
      }

      throw new Error(`Could not extract video stream for "${title}". Please verify the YouTube video is public and try again.`);
    }

    // 3. Twitter / X Detection & Extraction
    if (trimmedUrl.includes('twitter.com') || trimmedUrl.includes('x.com')) {
      try {
        const ytdlp = await extractWithYtDlp(trimmedUrl, 20000);
        if (ytdlp && ytdlp.videoUrl) {
          return NextResponse.json({
            success: true,
            data: {
              id: ytdlp.id,
              platform: 'twitter',
              platformName: 'X (Twitter)',
              title: ytdlp.title,
              author: { name: ytdlp.uploader || 'X Creator', username: ytdlp.channel || '' },
              thumbnailUrl: ytdlp.thumbnailUrl,
              downloadUrl: ytdlp.videoUrl,
              audioUrl: ytdlp.audioUrl,
              duration: ytdlp.duration,
              filesizeMb: ytdlp.filesizeMb,
              formats: ytdlp.formats || [],
            },
          });
        }
      } catch {
        // Fallback to pure Node.js resolvers
      }

      // FxTwitter public JSON API fallback (serverless-safe)
      try {
        const tweetMatch = trimmedUrl.match(/(?:twitter\.com|x\.com)\/([^/]+)\/status\/(\d+)/i);
        if (tweetMatch) {
          const fxRes = await fetch(`https://api.fxtwitter.com/${tweetMatch[1]}/status/${tweetMatch[2]}`, {
            headers: { 'User-Agent': 'QwikSave/1.0' },
            signal: AbortSignal.timeout(7000),
          });
          if (fxRes.ok) {
            const fxJson: any = await fxRes.json();
            const tweet = fxJson?.tweet;
            const videos = tweet?.media?.videos || [];
            const firstVid = videos[0];
            if (firstVid?.url) {
              return NextResponse.json({
                success: true,
                data: {
                  id: tweetMatch[2],
                  platform: 'twitter',
                  platformName: 'X (Twitter)',
                  title: tweet?.text?.slice(0, 100) || 'X (Twitter) Video',
                  author: { name: tweet?.author?.name || 'X Creator', username: tweet?.author?.screen_name || '' },
                  thumbnailUrl: firstVid.thumbnail_url || tweet?.media?.photos?.[0]?.url || '',
                  downloadUrl: firstVid.url,
                  duration: firstVid.duration ? Math.round(firstVid.duration) : undefined,
                  formats: (firstVid.variants || [])
                    .filter((v: any) => v.url && v.content_type === 'video/mp4')
                    .sort((a: any, b: any) => (b.bitrate || 0) - (a.bitrate || 0))
                    .map((v: any, idx: number) => ({
                      formatId: `x_${idx}`,
                      qualityLabel: v.bitrate ? `${Math.round(v.bitrate / 1000)}kbps` : 'HD',
                      resolution: 'HD',
                      url: v.url,
                      hasVideo: true,
                      hasAudio: true,
                    })),
                },
              });
            }
          }
        }
      } catch {
        // continue to snapsave fallback
      }

      // SnapSave Twitter fallback
      try {
        const { snapsave } = await import('snapsave-media-downloader');
        const normalizedX = trimmedUrl.replace('x.com/', 'twitter.com/');
        const snapData: any = await snapsave(normalizedX);
        const firstMedia = snapData?.data?.media?.find((m: any) => isHttpUrl(m?.url));
        if (snapData?.success && firstMedia) {
          return NextResponse.json({
            success: true,
            data: {
              id: `x_${Date.now()}`,
              platform: 'twitter',
              platformName: 'X (Twitter)',
              title: snapData.data.description || 'X / Twitter Video Post',
              author: { name: 'X Creator', username: '' },
              thumbnailUrl: isHttpUrl(snapData.data.preview) ? snapData.data.preview : '',
              downloadUrl: firstMedia.url,
            },
          });
        }
      } catch {
        // fall through
      }

      throw new Error('Could not extract video from this X (Twitter) post. Ensure the post is public and contains a video.');
    }

    // 4. Pinterest Detection & Extraction
    if (trimmedUrl.includes('pinterest.com') || trimmedUrl.includes('pin.it')) {
      try {
        const ytdlp = await extractWithYtDlp(trimmedUrl, 20000);
        if (ytdlp && ytdlp.videoUrl) {
          return NextResponse.json({
            success: true,
            data: {
              id: ytdlp.id,
              platform: 'pinterest',
              platformName: 'Pinterest',
              title: ytdlp.title,
              author: { name: ytdlp.uploader || 'Pinterest Creator', username: '' },
              thumbnailUrl: ytdlp.thumbnailUrl,
              downloadUrl: ytdlp.videoUrl,
              duration: ytdlp.duration,
            },
          });
        }
      } catch {
        // Fallback to direct HTML scraping
      }

      try {
        const pinRes = await fetch(trimmedUrl, {
          redirect: 'follow',
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
          signal: AbortSignal.timeout(8000),
        });
        if (pinRes.ok) {
          const pinHtml = await pinRes.text();
          const mp4Match =
            pinHtml.match(/"url":"(https:\/\/v1?\.pinimg\.com\/videos\/mc\/720p\/[^"]+\.mp4)"/) ||
            pinHtml.match(/"url":"(https:\/\/v1?\.pinimg\.com\/videos\/[^"]+\.mp4)"/) ||
            pinHtml.match(/https:\/\/v1?\.pinimg\.com\/videos\/[^"'\s<>]+\.mp4/);
          const videoUrl = mp4Match?.[1] || mp4Match?.[0];
          const thumbMatch = pinHtml.match(/<meta property="og:image" content="([^"]+)"/i);
          const titleMatch = pinHtml.match(/<meta property="og:title" content="([^"]+)"/i);

          if (videoUrl && isHttpUrl(videoUrl)) {
            return NextResponse.json({
              success: true,
              data: {
                id: `pin_${Date.now()}`,
                platform: 'pinterest',
                platformName: 'Pinterest',
                title: titleMatch?.[1] || 'Pinterest Video Pin',
                author: { name: 'Pinterest Creator', username: '' },
                thumbnailUrl: thumbMatch?.[1] || '',
                downloadUrl: videoUrl,
              },
            });
          }
        }
      } catch {
        // fall through
      }

      throw new Error('Could not extract video from this Pinterest pin. Ensure the pin contains a public video.');
    }

    // 5. Facebook Detection & Extraction
    if (
      trimmedUrl.includes('facebook.com') ||
      trimmedUrl.includes('fb.watch') ||
      trimmedUrl.includes('fb.gg')
    ) {
      try {
        const fbResult = await extractFacebookMedia(trimmedUrl);
        const directFormats = fbResult.formats.filter((f) => !f.needsRender);
        const usableFormats = directFormats.length > 0 ? directFormats : fbResult.formats;
        return NextResponse.json({
          success: true,
          data: {
            id: fbResult.id,
            platform: 'facebook',
            platformName: 'Facebook',
            title: fbResult.title,
            author: { name: fbResult.author?.name || 'Facebook Creator', username: '' },
            thumbnailUrl: fbResult.thumbnailUrl,
            downloadUrl: fbResult.downloadUrl,
            duration: fbResult.duration,
            durationText: fbResult.duration || '▶ HD Reel',
            formats: usableFormats.map((f) => ({
              formatId: f.quality,
              qualityLabel: f.label,
              resolution: f.resolution,
              filesizeMb: f.filesizeMb,
              url: f.url,
              hasVideo: true,
              hasAudio: true,
            })),
          },
        });
      } catch (fbErr: any) {
        console.warn('Facebook extraction error in universal route:', fbErr);
      }
    }

    // 6. Instagram (Use multi-tier Instagram engine)
    if (trimmedUrl.includes('instagram.com') || trimmedUrl.includes('instagr.am')) {
      try {
        const igResult = await extractInstagramMedia(trimmedUrl);
        if (igResult && igResult.downloadUrl) {
          return NextResponse.json({
            success: true,
            data: {
              id: igResult.id || igResult.shortcode,
              platform: 'instagram',
              platformName: 'Instagram',
              title: igResult.title || igResult.caption || 'Instagram Reel',
              author: { name: igResult.author?.username || 'Instagram Creator', username: igResult.author?.username || '' },
              thumbnailUrl: igResult.thumbnailUrl,
              downloadUrl: igResult.downloadUrl,
              duration: 30,
              filesizeMb: '4.20 MB',
              formats: igResult.mediaItems.map((item, idx) => ({
                formatId: `ig_${idx}`,
                qualityLabel: item.type === 'video' ? '1080p HD MP4' : 'High Resolution Photo',
                resolution: '1080p',
                filesizeMb: '4.20 MB',
                url: item.url,
                hasVideo: item.type === 'video',
                hasAudio: item.type === 'video',
              })),
            },
          });
        }
      } catch (igErr: any) {
        console.warn('Instagram extraction error in universal route:', igErr);
      }
    }

    // 7. Reddit, Threads or Any Supported Universal Video
    if (
      trimmedUrl.includes('reddit.com') ||
      trimmedUrl.includes('threads.net')
    ) {
      try {
        const ytdlp = await extractWithYtDlp(trimmedUrl, 25000);
        if (ytdlp && ytdlp.videoUrl) {
          return NextResponse.json({
            success: true,
            data: {
              id: ytdlp.id,
              platform: 'universal',
              platformName: 'Web Video',
              title: ytdlp.title,
              author: { name: ytdlp.uploader || ytdlp.channel || 'Creator', username: '' },
              thumbnailUrl: ytdlp.thumbnailUrl,
              downloadUrl: ytdlp.videoUrl,
              audioUrl: ytdlp.audioUrl,
              duration: ytdlp.duration,
              filesizeMb: ytdlp.filesizeMb,
              formats: ytdlp.formats || [],
            },
          });
        }
      } catch {
        // Fallback
      }
    }

    // Generic fallback with yt-dlp for any valid URL
    try {
      const ytdlp = await extractWithYtDlp(trimmedUrl, 20000);
      if (ytdlp && ytdlp.videoUrl) {
        return NextResponse.json({
          success: true,
          data: {
            id: ytdlp.id,
            platform: 'universal',
            platformName: 'Web Video',
            title: ytdlp.title,
            author: { name: ytdlp.uploader || ytdlp.channel || 'Creator', username: '' },
            thumbnailUrl: ytdlp.thumbnailUrl,
            downloadUrl: ytdlp.videoUrl,
            audioUrl: ytdlp.audioUrl,
            duration: ytdlp.duration,
          },
        });
      }
    } catch {
      // continue
    }

    throw new Error('Unsupported video platform. Please enter a valid Instagram, Facebook, YouTube, TikTok, or X link.');
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to download universal media' },
      { status: 422 }
    );
  }
}
