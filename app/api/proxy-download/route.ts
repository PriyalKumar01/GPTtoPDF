import { NextRequest, NextResponse } from 'next/server';
import { unsealMediaToken } from '@/lib/secure-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Universal Proxy Download Route
 * Supports both encrypted media tokens (`t`) and direct URLs (`url`) via GET or POST
 * so upstream CDN/scraper URLs never need to be exposed to client hover/copy actions.
 */
async function handleProxyStream(
  request: NextRequest,
  params: {
    token?: string | null;
    url?: string | null;
    filename?: string | null;
    inline?: boolean;
  }
) {
  try {
    let mediaUrl = params.url || '';
    let resolvedFilename = params.filename || '';

    if (params.token) {
      const unsealed = unsealMediaToken(params.token);
      if (!unsealed) {
        return NextResponse.json(
          { error: 'Download session expired or invalid. Please re-fetch the link.' },
          { status: 400 }
        );
      }
      mediaUrl = unsealed.url;
      if (!resolvedFilename && unsealed.filename) {
        resolvedFilename = unsealed.filename;
      }
    }

    if (!mediaUrl) {
      return NextResponse.json({ error: 'Missing media parameter' }, { status: 400 });
    }

    const filename = (resolvedFilename || 'download_media.mp4').replace(/[^a-zA-Z0-9._-]/g, '_');
    const isInline = Boolean(params.inline);

    // Parse URL to ensure it's a valid HTTP(S) URL
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(mediaUrl);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error('Invalid protocol');
      }
    } catch {
      return NextResponse.json({ error: 'Invalid URL provided' }, { status: 400 });
    }

    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
    };

    if (
      parsedUrl.hostname.includes('rapidcdn') ||
      parsedUrl.hostname.includes('snapsave') ||
      parsedUrl.hostname.includes('snapxcdn')
    ) {
      headers['Referer'] = 'https://snapsave.app/';
      headers['Origin'] = 'https://snapsave.app';
    } else if (parsedUrl.hostname.includes('cdninstagram') || parsedUrl.hostname.includes('instagram')) {
      headers['Referer'] = 'https://www.instagram.com/';
      headers['Origin'] = 'https://www.instagram.com';
    } else if (parsedUrl.hostname.includes('googlevideo') || parsedUrl.hostname.includes('youtube')) {
      headers['Referer'] = 'https://www.youtube.com/';
    }
    // Note: for fbcdn.net, omitting Referer avoids Facebook CDN hotlink 403

    const clientRange = request.headers.get('range');
    if (clientRange) {
      headers['Range'] = clientRange;
    }

    let response = await fetch(mediaUrl, {
      headers,
      redirect: 'follow',
    });

    // If upstream returns 403 or 401, retry with clean browser headers without referer
    if (!response.ok && (response.status === 403 || response.status === 401)) {
      const cleanHeaders: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: '*/*',
        ...(clientRange ? { Range: clientRange } : {}),
      };
      const retryResponse = await fetch(mediaUrl, {
        headers: cleanHeaders,
        redirect: 'follow',
      });
      if (retryResponse.ok && retryResponse.body) {
        response = retryResponse;
      }
    }

    if (!response.ok || !response.body) {
      return NextResponse.json(
        { error: `Upstream media server returned error: ${response.status} ${response.statusText}` },
        { status: response.status || 502 }
      );
    }

    let contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html') || contentType.includes('application/json')) {
      return NextResponse.json(
        { error: 'Upstream server returned an error page instead of media content.' },
        { status: 502 }
      );
    }

    if (filename.endsWith('.mp4') || !contentType || contentType === 'application/octet-stream') {
      if (filename.endsWith('.mp4')) contentType = 'video/mp4';
      else if (filename.endsWith('.mp3')) contentType = 'audio/mpeg';
      else if (filename.endsWith('.jpg') || filename.endsWith('.jpeg')) contentType = 'image/jpeg';
      else if (filename.endsWith('.png')) contentType = 'image/png';
      else if (filename.endsWith('.pdf')) contentType = 'application/pdf';
      else contentType = 'video/mp4';
    }

    const contentLength = response.headers.get('content-length');
    const contentRange = response.headers.get('content-range');

    const responseHeaders: Record<string, string> = {
      'Content-Type': contentType,
      'Content-Disposition': `${isInline ? 'inline' : 'attachment'}; filename="${filename}"`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
    };

    if (contentLength) {
      responseHeaders['Content-Length'] = contentLength;
    }
    if (contentRange) {
      responseHeaders['Content-Range'] = contentRange;
    }

    return new NextResponse(response.body as unknown as ReadableStream, {
      status: response.status === 206 ? 206 : 200,
      headers: responseHeaders,
    });
  } catch (error: any) {
    console.error('Proxy download error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to stream media file' },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  return handleProxyStream(request, {
    token: searchParams.get('t'),
    url: searchParams.get('url'),
    filename: searchParams.get('filename'),
    inline: searchParams.get('inline') === '1' || searchParams.get('preview') === '1',
  });
}

export async function POST(request: NextRequest) {
  const ct = request.headers.get('content-type') || '';
  if (ct.includes('application/json')) {
    const body = await request.json().catch(() => ({}));
    return handleProxyStream(request, {
      token: body.t || body.token,
      url: body.url,
      filename: body.filename,
      inline: body.inline === true || body.inline === '1',
    });
  }

  const formData = await request.formData().catch(() => null);
  return handleProxyStream(request, {
    token: formData?.get('t')?.toString() || formData?.get('token')?.toString() || null,
    url: formData?.get('url')?.toString() || null,
    filename: formData?.get('filename')?.toString() || null,
    inline: formData?.get('inline')?.toString() === '1',
  });
}
