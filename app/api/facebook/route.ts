import { NextRequest, NextResponse } from 'next/server';
import { extractFacebookMedia } from '@/lib/extract-facebook';
import { buildPreviewStreamUrl, sealMediaToken } from '@/lib/secure-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { url } = body;

    if (!url || typeof url !== 'string' || !url.trim()) {
      return NextResponse.json(
        { error: 'Please provide a valid Facebook URL' },
        { status: 400 }
      );
    }

    const trimmedUrl = url.trim();

    if (
      !trimmedUrl.includes('facebook.com') &&
      !trimmedUrl.includes('fb.watch') &&
      !trimmedUrl.includes('fb.gg')
    ) {
      return NextResponse.json(
        { error: 'The link must be from facebook.com or fb.watch' },
        { status: 400 }
      );
    }

    const result = await extractFacebookMedia(trimmedUrl);

    const sealedFormats = result.formats.map((fmt) => {
      const filename = `facebook_${fmt.quality.toLowerCase()}_${result.id}.mp4`;
      const token = sealMediaToken(fmt.url, filename);
      return {
        ...fmt,
        token,
        url: fmt.needsRender ? '' : buildPreviewStreamUrl(fmt.url, filename),
      };
    });

    const thumbFilename = `facebook_thumbnail_${result.id}.jpg`;
    const thumbnailToken = result.thumbnailUrl ? sealMediaToken(result.thumbnailUrl, thumbFilename) : '';
    const sealedThumb = result.thumbnailUrl ? buildPreviewStreamUrl(result.thumbnailUrl, thumbFilename) : '';
    const sealedPreviewVideo = result.downloadUrl
      ? buildPreviewStreamUrl(result.downloadUrl, `facebook_preview_${result.id}.mp4`)
      : '';

    return NextResponse.json({
      success: true,
      data: {
        ...result,
        thumbnailUrl: sealedThumb,
        thumbnailToken,
        previewUrl: sealedPreviewVideo,
        downloadUrl: sealedPreviewVideo,
        formats: sealedFormats,
      },
    });
  } catch (error: any) {
    console.error('Facebook extraction error:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error?.message ||
          'Failed to extract Facebook video. Please verify the video is public and try again.',
      },
      { status: 422 }
    );
  }
}
