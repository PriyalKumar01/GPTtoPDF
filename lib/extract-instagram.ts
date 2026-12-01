import * as cheerio from 'cheerio';
import { extractWithYtDlp } from './ytdlp-runner';

export interface InstagramMediaItem {
  type: 'video' | 'photo';
  url: string;
  thumbnailUrl?: string;
  token?: string;
  thumbnailToken?: string;
  width?: number;
  height?: number;
}

export interface InstagramResult {
  id: string;
  shortcode: string;
  type: 'reel' | 'post' | 'carousel' | 'story' | 'video';
  title?: string;
  caption?: string;
  author: {
    username: string;
    fullName?: string;
    avatarUrl?: string;
    isVerified?: boolean;
  };
  metrics?: {
    likes?: number;
    views?: number;
    comments?: number;
  };
  thumbnailUrl: string;
  thumbnailToken?: string;
  mediaItems: InstagramMediaItem[];
  downloadUrl: string;
  requiresAuth?: boolean;
  notice?: string;
}

const USER_AGENT_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function isValidHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function shortcodeToPk(shortcode: string): string | null {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = BigInt(0);
  for (const ch of shortcode) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) return null;
    id = id * BigInt(64) + BigInt(idx);
  }
  return id.toString();
}

export function extractInstagramShortcode(rawUrl: string): { shortcode: string; type: string } | null {
  try {
    const url = new URL(rawUrl.trim());
    const pathname = url.pathname;

    const reelMatch = pathname.match(/\/(?:reel|reels)\/([A-Za-z0-9_-]+)/);
    if (reelMatch) return { shortcode: reelMatch[1], type: 'reel' };

    const postMatch = pathname.match(/\/p\/([A-Za-z0-9_-]+)/);
    if (postMatch) return { shortcode: postMatch[1], type: 'post' };

    const tvMatch = pathname.match(/\/tv\/([A-Za-z0-9_-]+)/);
    if (tvMatch) return { shortcode: tvMatch[1], type: 'video' };

    const storyMatch = pathname.match(/\/stories\/[^/]+\/([0-9]+)/);
    if (storyMatch) return { shortcode: storyMatch[1], type: 'story' };

    const highlightMatch = pathname.match(/\/(?:s|stories\/highlights)\/([A-Za-z0-9_=-]+)/);
    if (highlightMatch) return { shortcode: highlightMatch[1], type: 'story' };

    const parts = pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && ['p', 'reel', 'reels', 'tv', 'stories', 's'].includes(parts[0])) {
      return { shortcode: parts[1], type: parts[0] };
    }

    return null;
  } catch {
    return null;
  }
}

function extractMediaFromPolarisNode(node: any): InstagramMediaItem | null {
  if (!node || typeof node !== 'object') return null;

  const videoVersions = Array.isArray(node.video_versions) ? node.video_versions : [];
  const validVideo = videoVersions.find((v: any) => isValidHttpUrl(v?.url));

  const candidates = Array.isArray(node.image_versions2?.candidates)
    ? node.image_versions2.candidates
    : [];
  const validThumb =
    candidates.find((c: any) => isValidHttpUrl(c?.url))?.url ||
    (isValidHttpUrl(node.display_uri) ? node.display_uri : '') ||
    (isValidHttpUrl(node.display_url) ? node.display_url : '');

  if (validVideo) {
    return {
      type: 'video',
      url: validVideo.url,
      thumbnailUrl: validThumb || validVideo.url,
      width: validVideo.width || node.original_width,
      height: validVideo.height || node.original_height,
    };
  }

  if (validThumb) {
    return {
      type: 'photo',
      url: validThumb,
      thumbnailUrl: validThumb,
      width: candidates[0]?.width || node.original_width,
      height: candidates[0]?.height || node.original_height,
    };
  }

  return null;
}

/**
 * Engine 0: Instagram Polaris Logged-Out GraphQL (same method used by yt-dlp, no login/binary needed)
 */
async function extractViaPolarisGraphQL(shortcode: string, contentType: string): Promise<InstagramResult | null> {
  try {
    const mediaId = contentType === 'story' && /^\d+$/.test(shortcode) ? shortcode : shortcodeToPk(shortcode);
    if (!mediaId) return null;

    const homeRes = await fetch('https://www.instagram.com/', {
      headers: {
        'User-Agent': USER_AGENT_DESKTOP,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(7000),
    });

    if (!homeRes.ok) return null;

    const homeHtml = await homeRes.text();
    const lsdMatch = homeHtml.match(/\["LSD",\[\],\{"token":"([^"]+)"/) || homeHtml.match(/"l":"([^"]+)"/);
    const lsd = lsdMatch?.[1] || '';

    const setCookies =
      typeof (homeRes.headers as any).getSetCookie === 'function'
        ? ((homeRes.headers as any).getSetCookie() as string[])
        : [homeRes.headers.get('set-cookie') || ''];
    const cookieHeader = setCookies
      .map((c) => c.split(';')[0].trim())
      .filter(Boolean)
      .join('; ');
    const csrf = cookieHeader.match(/csrftoken=([^;]+)/)?.[1] || '';

    const body = new URLSearchParams({
      lsd,
      fb_api_caller_class: 'RelayModern',
      fb_api_req_friendly_name: 'PolarisLoggedOutDesktopWWWPostRootContentQuery',
      server_timestamps: 'true',
      variables: JSON.stringify({ media_id: mediaId }),
      doc_id: '27130156389949648',
    });

    const gqlRes = await fetch('https://www.instagram.com/api/graphql', {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT_DESKTOP,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-IG-App-ID': '936619743392459',
        'X-FB-Friendly-Name': 'PolarisLoggedOutDesktopWWWPostRootContentQuery',
        ...(csrf ? { 'X-CSRFToken': csrf } : {}),
        ...(lsd ? { 'X-FB-LSD': lsd } : {}),
        'X-Requested-With': 'XMLHttpRequest',
        Origin: 'https://www.instagram.com',
        Referer: `https://www.instagram.com/reel/${shortcode}/`,
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Dest': 'empty',
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
      },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!gqlRes.ok) return null;
    const contentTypeHeader = gqlRes.headers.get('content-type') || '';
    if (!contentTypeHeader.includes('json') && !contentTypeHeader.includes('javascript')) {
      return null;
    }

    const json = await gqlRes.json();
    const info = json?.data?.xig_polaris_media?.if_not_gated_logged_out;
    if (!info || typeof info !== 'object') return null;

    const mediaItems: InstagramMediaItem[] = [];
    if (Array.isArray(info.carousel_media) && info.carousel_media.length > 0) {
      for (const item of info.carousel_media) {
        const extracted = extractMediaFromPolarisNode(item);
        if (extracted) mediaItems.push(extracted);
      }
    } else {
      const single = extractMediaFromPolarisNode(info);
      if (single) mediaItems.push(single);
    }

    if (mediaItems.length === 0) return null;

    const user = info.user || {};
    const username = user.username || 'instagram_creator';
    const fullName = user.full_name || undefined;
    const avatarUrl = isValidHttpUrl(user.profile_pic_url) ? user.profile_pic_url : undefined;
    const isVerified = Boolean(user.is_verified);
    const caption = info.caption?.text || '';
    const thumb = mediaItems[0].thumbnailUrl || mediaItems[0].url;
    const isCarousel = mediaItems.length > 1;
    const resultType: InstagramResult['type'] = isCarousel
      ? 'carousel'
      : mediaItems[0].type === 'video'
        ? contentType === 'video'
          ? 'video'
          : 'reel'
        : 'post';

    return {
      id: shortcode,
      shortcode,
      type: resultType,
      title: `Video by ${username}`,
      caption,
      author: {
        username,
        fullName,
        avatarUrl,
        isVerified,
      },
      metrics: {
        likes: typeof info.like_count === 'number' ? info.like_count : undefined,
        comments: typeof info.comment_count === 'number' ? info.comment_count : undefined,
        views:
          typeof info.view_count === 'number'
            ? info.view_count
            : typeof info.play_count === 'number'
              ? info.play_count
              : undefined,
      },
      thumbnailUrl: thumb,
      mediaItems,
      downloadUrl: mediaItems[0].url,
    };
  } catch (err) {
    console.warn('Polaris GraphQL failed:', err);
    return null;
  }
}

/**
 * Engine 1: instagram-url-direct package (most reliable, no login needed)
 */
async function extractViaInstagramUrlDirect(url: string): Promise<InstagramResult | null> {
  try {
    const pkg = await import('instagram-url-direct');
    const fn = (pkg as any).default?.instagramGetUrl || (pkg as any).instagramGetUrl || (pkg as any).default;
    if (typeof fn === 'function') {
      const result = await fn(url);
      const rawList: string[] = result?.url_list || (Array.isArray(result) ? result.map((r: any) => r.url || r) : []);
      const urlList = rawList.filter((u) => isValidHttpUrl(u));
      if (urlList.length > 0) {
        const shortcode = extractInstagramShortcode(url)?.shortcode || `ig_${Date.now()}`;
        const firstUrl = urlList[0];

        const mediaItems: InstagramMediaItem[] = urlList.map((mediaUrl: string) => ({
          type: (mediaUrl.includes('.mp4') ? 'video' : 'photo') as 'video' | 'photo',
          url: mediaUrl,
          thumbnailUrl: mediaUrl,
        }));

        return {
          id: shortcode,
          shortcode,
          type: mediaItems.length > 1 ? 'carousel' : mediaItems[0].type === 'video' ? 'reel' : 'post',
          caption: 'Instagram Reel',
          author: { username: 'instagram_creator' },
          thumbnailUrl: firstUrl,
          mediaItems,
          downloadUrl: firstUrl,
        };
      }
    }
  } catch (err) {
    console.warn('instagram-url-direct failed:', err);
  }
  return null;
}

/**
 * Engine 2: SnapSave API (handles Reels, Videos, and Carousel Photos)
 */
async function extractViaSnapSave(url: string, shortcode: string): Promise<InstagramResult | null> {
  try {
    const { snapsave } = await import('snapsave-media-downloader');
    const snapData = (await snapsave(url)) as any;

    if (snapData?.success && snapData?.data?.media?.length > 0) {
      const mediaList = snapData.data.media;
      const mediaItems: InstagramMediaItem[] = [];

      for (const item of mediaList) {
        if (!isValidHttpUrl(item?.url)) continue;
        const isVid = item.url.includes('.mp4') || item.type === 'video';
        const itemThumb = isValidHttpUrl(item.thumbnail)
          ? item.thumbnail
          : isValidHttpUrl(snapData.data.preview)
            ? snapData.data.preview
            : item.url;
        mediaItems.push({
          type: isVid ? 'video' : 'photo',
          url: item.url,
          thumbnailUrl: itemThumb,
        });
      }

      if (mediaItems.length > 0) {
        const thumb = isValidHttpUrl(snapData.data.preview)
          ? snapData.data.preview
          : mediaItems[0].thumbnailUrl || '';
        const isMultiple = mediaItems.length > 1;
        const firstIsVideo = mediaItems[0].type === 'video';

        return {
          id: shortcode,
          shortcode,
          type: isMultiple ? 'carousel' : (firstIsVideo ? 'reel' : 'post'),
          caption: snapData.data.description || (isMultiple ? 'Instagram Carousel' : 'Instagram Media'),
          author: { username: 'instagram_creator' },
          thumbnailUrl: thumb,
          mediaItems,
          downloadUrl: mediaItems[0].url,
        };
      }
    }
  } catch {
    // silent
  }
  return null;
}

/**
 * Engine 3: GraphQL with optional env cookie
 */
async function extractViaGraphQL(shortcode: string): Promise<InstagramResult | null> {
  try {
    const cookieHeader = process.env.INSTAGRAM_COOKIE || '';
    const csrf = cookieHeader.match(/csrftoken=([^;]+)/)?.[1] || 'missing';

    const docIds = ['8845758582119845', '10015901848480474'];
    for (const docId of docIds) {
      const apiUrl = `https://www.instagram.com/graphql/query/?doc_id=${docId}&variables=${encodeURIComponent(JSON.stringify({ shortcode }))}`;
      const res = await fetch(apiUrl, {
        headers: {
          'User-Agent': USER_AGENT_DESKTOP,
          'X-IG-App-ID': '936619743392459',
          'X-CSRFToken': csrf,
          Cookie: cookieHeader,
          Accept: '*/*',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) continue;
      const json = await res.json();
      const media = json?.data?.xdt_shortcode_media || json?.data?.shortcode_media;
      if (!media) continue;

      const isVideo = media.is_video;
      const videoUrl = media.video_url || '';
      const displayUrl = media.display_url || '';
      const thumbnail = media.thumbnail_src || displayUrl;
      const captionEdge = media.edge_media_to_caption?.edges?.[0]?.node?.text || '';
      const ownerUsername = media.owner?.username || 'instagram_creator';

      if (isVideo && isValidHttpUrl(videoUrl)) {
        return {
          id: shortcode,
          shortcode,
          type: 'reel',
          caption: captionEdge,
          author: { username: ownerUsername },
          thumbnailUrl: isValidHttpUrl(thumbnail) ? thumbnail : videoUrl,
          mediaItems: [{ type: 'video', url: videoUrl, thumbnailUrl: isValidHttpUrl(thumbnail) ? thumbnail : videoUrl }],
          downloadUrl: videoUrl,
        };
      } else if (isValidHttpUrl(displayUrl)) {
        // Photo or carousel post
        const sidecarEdges = media.edge_sidecar_to_children?.edges || [];
        const mediaItems: InstagramMediaItem[] = sidecarEdges.length > 0
          ? sidecarEdges.map((e: any) => ({
              type: (e.node?.is_video ? 'video' : 'photo') as 'video' | 'photo',
              url: e.node?.video_url || e.node?.display_url || '',
              thumbnailUrl: e.node?.display_url || '',
            })).filter((m: any) => isValidHttpUrl(m.url))
          : [{ type: 'photo', url: displayUrl, thumbnailUrl: displayUrl }];

        if (mediaItems.length === 0) continue;

        return {
          id: shortcode,
          shortcode,
          type: sidecarEdges.length > 1 ? 'carousel' : 'post',
          caption: captionEdge,
          author: { username: ownerUsername },
          thumbnailUrl: isValidHttpUrl(thumbnail) ? thumbnail : displayUrl,
          mediaItems,
          downloadUrl: mediaItems[0].url,
        };
      }
    }
  } catch {
    // silent
  }
  return null;
}

/**
 * Engine 4: Embed endpoint approach (supports both /p/ posts and /reel/)
 */
async function extractViaEmbed(shortcode: string, isPost = false): Promise<InstagramResult | null> {
  try {
    const embedUrls = isPost
      ? [
          `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
          `https://www.instagram.com/reel/${shortcode}/embed/captioned/`
        ]
      : [
          `https://www.instagram.com/reel/${shortcode}/embed/captioned/`,
          `https://www.instagram.com/p/${shortcode}/embed/captioned/`
        ];

    for (const embedUrl of embedUrls) {
      const res = await fetch(embedUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram/303.0.0.11.111',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: 'https://www.instagram.com/',
        },
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) continue;
      const html = await res.text();
      const $ = cheerio.load(html);

      const videoSrc = $('video source').first().attr('src') || $('video').first().attr('src');
      const posterUrl = $('video').first().attr('poster') || $('img').first().attr('src') || '';
      const username = $('a.UsernameText').text().trim() || 'instagram_creator';
      const caption = $('.Caption').text().trim() || '';

      if (isValidHttpUrl(videoSrc)) {
        return {
          id: shortcode,
          shortcode,
          type: 'reel',
          caption,
          author: { username },
          thumbnailUrl: isValidHttpUrl(posterUrl) ? posterUrl : videoSrc,
          mediaItems: [{ type: 'video', url: videoSrc, thumbnailUrl: isValidHttpUrl(posterUrl) ? posterUrl : videoSrc }],
          downloadUrl: videoSrc,
        };
      }

      // Check JSON data in script tags for video_url or display_url
      const videoUrlMatches = [...html.matchAll(/"video_url"\s*:\s*"([^"]+)"/g)];
      if (videoUrlMatches.length > 0) {
        const cleanedUrl = videoUrlMatches[0][1].replace(/\\u0026/g, '&').replace(/\\/g, '');
        if (isValidHttpUrl(cleanedUrl)) {
          return {
            id: shortcode,
            shortcode,
            type: 'reel',
            caption,
            author: { username },
            thumbnailUrl: isValidHttpUrl(posterUrl) ? posterUrl : cleanedUrl,
            mediaItems: [{ type: 'video', url: cleanedUrl, thumbnailUrl: isValidHttpUrl(posterUrl) ? posterUrl : cleanedUrl }],
            downloadUrl: cleanedUrl,
          };
        }
      }

      // Extract all embedded images (for single photo or carousel)
      const foundImages: string[] = [];
      $('img.EmbeddedMediaImage, img').each((_, el) => {
        const src = $(el).attr('src');
        if (isValidHttpUrl(src) && !src.includes('rsrc.php') && !src.includes('150x150') && !foundImages.includes(src)) {
          foundImages.push(src);
        }
      });

      if (foundImages.length > 0) {
        const mediaItems: InstagramMediaItem[] = foundImages.map((u) => ({
          type: 'photo',
          url: u,
          thumbnailUrl: u,
        }));

        return {
          id: shortcode,
          shortcode,
          type: mediaItems.length > 1 ? 'carousel' : 'post',
          caption,
          author: { username },
          thumbnailUrl: foundImages[0],
          mediaItems,
          downloadUrl: foundImages[0],
        };
      }
    }
  } catch {
    // silent
  }
  return null;
}

async function resolveInstagramUrl(rawUrl: string): Promise<string> {
  if (rawUrl.includes('/s/') || rawUrl.includes('/share/') || rawUrl.includes('instagr.am')) {
    try {
      const res = await fetch(rawUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': USER_AGENT_DESKTOP,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(6000),
      });
      return res.url || rawUrl;
    } catch {
      return rawUrl;
    }
  }
  return rawUrl;
}

export async function extractInstagramMedia(inputUrl: string): Promise<InstagramResult> {
  const targetUrl = await resolveInstagramUrl(inputUrl);
  const match = extractInstagramShortcode(targetUrl) || extractInstagramShortcode(inputUrl);
  if (!match) {
    throw new Error('Please enter a valid Instagram reel, post, video, or story link.');
  }

  const { shortcode, type } = match;
  const isPost = type === 'post';

  // Engine 0: Instagram Polaris Logged-Out GraphQL (fast, works in serverless/Vercel without Python)
  const polarisResult = await extractViaPolarisGraphQL(shortcode, type);
  if (polarisResult) return polarisResult;

  // Engine 1: instagram-url-direct
  const directResult = await extractViaInstagramUrlDirect(targetUrl);
  if (directResult) return directResult;

  // Engine 2: yt-dlp (server must have yt-dlp installed)
  try {
    const ytdlp = await extractWithYtDlp(targetUrl, 20000);
    if (ytdlp?.videoUrl && isValidHttpUrl(ytdlp.videoUrl)) {
      return {
        id: ytdlp.id || shortcode,
        shortcode,
        type: 'reel',
        title: ytdlp.title,
        caption: ytdlp.description,
        author: {
          username: ytdlp.channel || ytdlp.uploader || 'instagram_creator',
          fullName: ytdlp.uploader,
        },
        metrics: { likes: ytdlp.likeCount, comments: ytdlp.commentCount },
        thumbnailUrl: ytdlp.thumbnailUrl,
        mediaItems: [{ type: 'video', url: ytdlp.videoUrl, thumbnailUrl: ytdlp.thumbnailUrl }],
        downloadUrl: ytdlp.videoUrl,
      };
    }
  } catch {
    // continue
  }

  // Engine 3: snapsave (supports Reels, Videos, and Carousel Photos; validates HTTP URLs)
  const snapResult = await extractViaSnapSave(targetUrl, shortcode);
  if (snapResult) return snapResult;

  // Engine 4: Legacy GraphQL
  const gqlResult = await extractViaGraphQL(shortcode);
  if (gqlResult) return gqlResult;

  // Engine 5: Embed (with /p/ and /reel/ support)
  const embedResult = await extractViaEmbed(shortcode, isPost);
  if (embedResult) return embedResult;

  throw new Error(
    'Instagram bot protection blocked this request. The post might be private or Instagram temporarily restricted access from this server. Try again in a few seconds.'
  );
}
