'use client';

/**
 * Triggers a native browser file download without exposing any URL on <a href> hover
 * or right-click "Copy link address", and without buffering large files in JS memory.
 */
export async function triggerSecureDownload(options: {
  token?: string;
  url?: string;
  filename: string;
}): Promise<{ ok: boolean; error?: string }> {
  const { token, url, filename } = options;
  const payload: Record<string, string> = { filename };

  if (token) {
    payload.t = token;
  } else if (url) {
    // Support already-sealed /api/proxy-download?t=... URLs seamlessly
    if (url.startsWith('/api/proxy-download')) {
      try {
        const parsed = new URL(url, window.location.origin);
        const embeddedToken = parsed.searchParams.get('t');
        const embeddedUrl = parsed.searchParams.get('url');
        if (embeddedToken) payload.t = embeddedToken;
        else if (embeddedUrl) payload.url = embeddedUrl;
      } catch {
        payload.url = url;
      }
    } else {
      payload.url = url;
    }
  }

  if (!payload.t && !payload.url) {
    return { ok: false, error: 'Download source is unavailable.' };
  }

  // 2-byte Range pre-flight check so upstream errors are shown cleanly in the UI
  // instead of navigating the user to a JSON error response.
  try {
    const checkRes = await fetch('/api/proxy-download', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Range: 'bytes=0-1',
      },
      body: JSON.stringify(payload),
    });

    const contentType = checkRes.headers.get('content-type') || '';
    if (!checkRes.ok || contentType.includes('application/json')) {
      const errJson = await checkRes.json().catch(() => null);
      return {
        ok: false,
        error: errJson?.error || `Download failed (${checkRes.status}). Please try again.`,
      };
    }
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Network error while preparing download.',
    };
  }

  // Submit a hidden POST form so the browser handles the full media stream natively
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = '/api/proxy-download';
  form.style.display = 'none';

  for (const [key, value] of Object.entries(payload)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = key;
    input.value = value;
    form.appendChild(input);
  }

  document.body.appendChild(form);
  form.submit();
  setTimeout(() => {
    form.remove();
  }, 1000);

  return { ok: true };
}
