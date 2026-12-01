import { NextRequest, NextResponse } from 'next/server';
import { sealMediaToken, unsealMediaToken } from '@/lib/secure-link';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * POST /api/facebook/render
 * Starts or polls an HD/2K muxed render job without exposing upstream render URLs to the client.
 * Body: { token: string } (sealed render.php URL) OR { taskId: string, filename?: string }
 */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { token, taskId, filename } = body;

    if (taskId && typeof taskId === 'string') {
      const taskRes = await fetch(
        `https://snapsave.app/task.php?token=${encodeURIComponent(taskId)}`,
        {
          headers: {
            'User-Agent': UA,
            Referer: 'https://snapsave.app/',
          },
          signal: AbortSignal.timeout(8000),
        }
      );

      if (!taskRes.ok) {
        return NextResponse.json(
          { success: false, error: `Render status check failed (${taskRes.status})` },
          { status: 502 }
        );
      }

      const taskJson: any = await taskRes.json().catch(() => null);
      if (!taskJson) {
        return NextResponse.json(
          { success: false, error: 'Invalid response from HD render server' },
          { status: 502 }
        );
      }

      const progress = typeof taskJson.progress === 'number' ? taskJson.progress : 0;
      const fileSize = typeof taskJson.file_size === 'number' ? taskJson.file_size : 0;

      if (progress >= 100 && taskJson.download_url) {
        const downloadToken = sealMediaToken(taskJson.download_url, filename || 'facebook_hd.mp4');
        const exactMb =
          fileSize > 0
            ? fileSize / (1024 * 1024) >= 1000
              ? `${(fileSize / (1024 * 1024 * 1024)).toFixed(2)} GB`
              : `${(fileSize / (1024 * 1024)).toFixed(2)} MB`
            : undefined;
        return NextResponse.json({
          success: true,
          ready: true,
          progress: 100,
          downloadToken,
          filesizeMb: exactMb,
        });
      }

      return NextResponse.json({
        success: true,
        ready: false,
        progress,
        taskId,
      });
    }

    if (!token || typeof token !== 'string') {
      return NextResponse.json({ success: false, error: 'Missing render token' }, { status: 400 });
    }

    const unsealed = unsealMediaToken(token);
    if (!unsealed?.url) {
      return NextResponse.json({ success: false, error: 'Invalid or expired media token' }, { status: 400 });
    }

    const renderRes = await fetch(unsealed.url, {
      headers: {
        'User-Agent': UA,
        Referer: 'https://snapsave.app/',
        Origin: 'https://snapsave.app',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!renderRes.ok) {
      return NextResponse.json(
        { success: false, error: `Failed to start HD muxing (${renderRes.status})` },
        { status: 502 }
      );
    }

    const renderJson: any = await renderRes.json().catch(() => null);
    if (!renderJson?.task_id) {
      return NextResponse.json(
        { success: false, error: 'HD muxing service did not return a task ID' },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      ready: false,
      progress: 0,
      taskId: renderJson.task_id,
    });
  } catch (err: any) {
    console.error('Facebook render route error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to prepare HD video stream' },
      { status: 500 }
    );
  }
}
