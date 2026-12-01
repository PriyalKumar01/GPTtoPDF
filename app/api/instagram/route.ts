import { NextRequest, NextResponse } from 'next/server';
import { extractInstagramMedia } from '@/lib/extract-instagram';
import { buildPreviewStreamUrl, sealMediaToken } from '@/lib/secure-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { url } = body;

    if (!url || typeof url !== 'string' || !url.trim()) {
      return NextResponse.json(
        { error: 'Please provide a valid Instagram URL' },
        { status: 400 }
      );
    }

    const trimmedUrl = url.trim();

    if (!trimmedUrl.includes('instagram.com') && !trimmedUrl.includes('instagr.am')) {
      return NextResponse.json(
        { error: 'The link must be from instagram.com' },
        { status: 400 }
      );
    }

    const result = await extractInstagramMedia(trimmedUrl);

    const sealedItems = result.mediaItems.map((item, idx) => {
      const ext = item.type === 'video' ? 'mp4' : 'jpg';
      const filename =
        result.mediaItems.length === 1
          ? `instagram_${result.type}_${result.shortcode}.${ext}`
          : `instagram_${result.shortcode}_part${idx + 1}.${ext}`;
      const thumbFilename = `instagram_thumb_${result.shortcode}_${idx + 1}.jpg`;
      return {
        ...item,
        token: sealMediaToken(item.url, filename),
        url: buildPreviewStreamUrl(item.url, filename),
        thumbnailToken: item.thumbnailUrl ? sealMediaToken(item.thumbnailUrl, thumbFilename) : undefined,
        thumbnailUrl: item.thumbnailUrl ? buildPreviewStreamUrl(item.thumbnailUrl, thumbFilename) : undefined,
      };
    });

    const coverFilename = `instagram_cover_${result.shortcode}.jpg`;
    const thumbnailToken = result.thumbnailUrl ? sealMediaToken(result.thumbnailUrl, coverFilename) : undefined;
    const sealedThumb = result.thumbnailUrl ? buildPreviewStreamUrl(result.thumbnailUrl, coverFilename) : '';
    const sealedAvatar = result.author?.avatarUrl
      ? buildPreviewStreamUrl(result.author.avatarUrl, `avatar_${result.author.username}.jpg`)
      : undefined;

    return NextResponse.json({
      success: true,
      data: {
        ...result,
        author: {
          ...result.author,
          avatarUrl: sealedAvatar,
        },
        thumbnailUrl: sealedThumb,
        thumbnailToken,
        mediaItems: sealedItems,
        downloadUrl: sealedItems[0]?.url || '',
      },
    });
  } catch (error: any) {
    console.error('Instagram extraction error:', error);
    return NextResponse.json(
      {
        success: false,
        error:
          error?.message ||
          'Failed to extract Instagram media. Please ensure the post is public and try again.',
      },
      { status: 422 }
    );
  }
}
