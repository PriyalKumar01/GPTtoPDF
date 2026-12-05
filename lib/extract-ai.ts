import * as cheerio from 'cheerio';
import { Agent, fetch as undiciFetch } from 'undici';
import { SAMPLE_CONVERSATIONS } from './sample-data';
import {
  ChatMessage,
  ConversationData,
  ApiExtractResponse,
  MessageRole,
} from './types';
import {
  isValidAiShareUrl,
  identifyPlatform,
  calculateAccurateEstimatedPages,
  type SupportedPlatform,
} from './ai-url-helpers';

const undiciAgent = new Agent({
  maxHeaderSize: 524288, // 512KB to prevent HeadersOverflowError on Google Gemini / Cloudflare
});

export {
  isValidAiShareUrl,
  identifyPlatform,
  calculateAccurateEstimatedPages,
  type SupportedPlatform,
};

/**
 * Filter out promotional search engine / Google template teaser carousels
 */
export function isPromotionalOrCarousel(text: string): boolean {
  const t = text.trim();
  if (t.includes('Generate an image of a futuristic car')) return true;
  if (t.includes('Rewrite this email draft')) return true;
  if (t.includes('Give me a list of 5 well-known sci-fi books')) return true;
  if (t.includes('Give me caption options to tell the world about my new fur baby')) return true;
  if (t.includes('The Neo-Glam Revival')) return true;
  if (t.includes('How to Set Up the Perfect Movie Marathon Night')) return true;
  if (t.includes('The leaf in the image is covered in rust')) return true;
  if (t.includes('WIZ_global_data')) return true;
  return false;
}

/**
 * Extracts the UUID or Share ID from ChatGPT URL
 */
export function extractChatGPTShareId(url: string): string | null {
  const match = url.trim().match(/\/share\/([a-zA-Z0-9_-]{10,80})/i);
  return match ? match[1] : null;
}

/**
 * Extracts the Share ID from Claude URL
 */
export function extractClaudeShareId(url: string): string | null {
  const match = url.trim().match(/\/share\/([a-zA-Z0-9_-]+)/i);
  return match ? match[1] : null;
}

/**
 * SSRF and safety validator
 */
export function validateUrlSafety(rawUrl: string): {
  safe: boolean;
  error?: string;
  urlObj?: URL;
} {
  try {
    let trimmed = rawUrl.trim();
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      trimmed = `https://${trimmed}`;
    }

    const parsed = new URL(trimmed);

    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('10.') ||
      hostname.startsWith('172.16.') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.local')
    ) {
      return { safe: false, error: 'Access to private internal network addresses is strictly prohibited.' };
    }

    return { safe: true, urlObj: parsed };
  } catch {
    return { safe: false, error: 'Malformed or invalid URL provided.' };
  }
}

/**
 * Strictly identifies and purges internal script artifacts, telemetry JSON blobs,
 * redacted plugin notices, or statsig auth configuration strings.
 */
export function isGarbageScriptOrTelemetry(text: string): boolean {
  if (!text) return true;
  const t = text.trim();
  if (!t) return true;
  if (/^The output of this (?:plugin|tool|action) was redacted\.?$/i.test(t)) return true;
  if (/^This content is no longer available\.?$/i.test(t)) return true;
  if (t.startsWith('{"') || t.startsWith('{ "') || t.startsWith('[{"') || t.startsWith('{\\"')) return true;
  if (t.includes('dangerousOriginBypassScriptNonce')) return true;
  if (t.includes('statsig::') || t.includes('layer_exposure')) return true;
  if (t.includes('emailFieldPresentation') || t.includes('auth_login_signup_opt')) return true;
  if (t.includes('holdout-stable-id')) return true;
  if (t.includes('AF_initDataCallback') || t.includes('WLS_state') || t.includes('WIZ_global_data')) return true;
  if (t.includes('__next_f.push') || t.includes('streamController.enqueue')) return true;
  const jsonChars = (t.match(/[{}\\"\":]/g) || []).length;
  if (t.length > 100 && !t.includes('```') && jsonChars / t.length > 0.16) return true;
  return false;
}

/**
 * Strips ChatGPT Private Use Area (PUA) tokens (\ue200...\ue201) cleanly,
 * extracting entity display names when present and dropping internal cite/search keys.
 */
function stripChatGptPuaTokens(text: string): string {
  return text
    // \ue200entity\ue202["type","Display Name",...]\ue201 -> Display Name
    .replace(/\ue200entity\ue202(\[[^\]]*\])\ue201/g, (_m, arrStr) => {
      try {
        const parsed = JSON.parse(arrStr);
        if (Array.isArray(parsed) && typeof parsed[1] === 'string') {
          return parsed[1];
        }
      } catch {}
      return '';
    })
    // Other PUA structured tokens: \ue200cite\ue202...\ue201, \ue200filecite\ue202...\ue201, \ue200navlist\ue202...\ue201
    .replace(/\ue200[\s\S]*?\ue201/g, '')
    // Any remaining Private Use Area characters
    .replace(/[\uE000-\uF8FF]/g, '')
    // ChatGPT file/search citation markers like 【10†source】
    .replace(/【\d+(?:†[^】]*)?】/g, '');
}

/**
 * Cleans markdown text by stripping raw internal JSX, plugin redactions, PUA tokens,
 * and platform widget artifacts while preserving user-visible fenced code blocks, tables, and all Unicode languages.
 */
export function sanitizeMarkdownContent(raw: string): string {
  if (!raw) return '';
  if (isGarbageScriptOrTelemetry(raw)) return '';

  // Preserve fenced code blocks intact while sanitizing prose around them
  const codeBlocks: string[] = [];
  let work = raw.replace(/```[\s\S]*?```/g, (block) => {
    const token = `__QS_CODE_BLOCK_${codeBlocks.length}__`;
    codeBlocks.push(block);
    return token;
  });

  work = stripChatGptPuaTokens(work)
    // Remove redacted plugin / tool output lines
    .replace(/^[ \t]*The output of this (?:plugin|tool|action) was redacted\.?[ \t]*$/gim, '')
    .replace(/The output of this (?:plugin|tool|action) was redacted\.?/gi, '')
    // Remove internal reasoning / tool tags
    .replace(/<antThinking>[\s\S]*?<\/antThinking>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/<search_results>[\s\S]*?<\/search_results>/gi, '')
    .replace(/<tool_code>[\s\S]*?<\/tool_code>/gi, '')
    .replace(/<tool_output>[\s\S]*?<\/tool_output>/gi, '')
    // Convert Claude artifacts XML into clean markdown
    .replace(/<antArtifact[^>]*title="([^"]*)"[^>]*>([\s\S]*?)<\/antArtifact>/gi, '\n\n**$1**\n\n$2\n\n')
    .replace(/<antArtifact[^>]*>([\s\S]*?)<\/antArtifact>/gi, '\n\n$1\n\n')
    // Strip ChatGPT / platform internal widget tags
    .replace(/<Entity[^>]*\/?>/gi, '')
    .replace(/<divider[^>]*\/?>/gi, '')
    .replace(/<citation[^>]*\/?>/gi, '')
    .replace(/<AsyncImage[^>]*\/?>/gi, '')
    .replace(/<badge[^>]*>(.*?)<\/badge>/gi, '($1) ')
    .replace(/<text[^>]*>(.*?)<\/text>/gi, '$1')
    .replace(/\{@body[\s\S]*?\}/g, '')
    .replace(/<\/?(?:grid|grid-item|box|row|checkbox|button)[^>]*>/gi, '')
    .replace(/<[A-Za-z][A-Za-z0-9_-]*(?:\s+[^>]*?)?\/?>/gi, (tag) => {
      if (/^<\/?(?:b|i|u|strong|em|p|br|code|pre|sub|sup)\b/i.test(tag)) return tag;
      return '';
    })
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '') // strip surrogate emoji pairs cleanly
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // Restore fenced code blocks
  work = work.replace(/__QS_CODE_BLOCK_(\d+)__/g, (_m, idx) => codeBlocks[Number(idx)] || '');

  return work.trim();
}

/**
 * Downloads image buffers concurrently and converts them to base64 Data URLs
 */
async function prefetchImagesAsBase64(imageUrls: string[]): Promise<Map<string, string>> {
  const imageMap = new Map<string, string>();
  if (!imageUrls || imageUrls.length === 0) return imageMap;

  const unique = [...new Set(imageUrls.filter((u) => typeof u === 'string' && u.startsWith('http')))].slice(0, 35);
  await Promise.all(
    unique.map(async (url) => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        const res = await fetch(url, {
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
        });
        clearTimeout(timeout);
        if (res.ok) {
          const mime = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
          if (!mime.startsWith('image/')) return;
          const ab = await res.arrayBuffer();
          if (ab.byteLength < 100) return;
          const b64 = Buffer.from(ab).toString('base64');
          imageMap.set(url, `data:${mime};base64,${b64}`);
        }
      } catch {
        // Silently continue if an image fails to download
      }
    })
  );
  return imageMap;
}

const SKIPPED_CHATGPT_CONTENT_TYPES = new Set([
  'code',
  'thoughts',
  'reasoning_recap',
  'model_editable_context',
  'user_editable_context',
  'execution_output',
  'tether_browsing_display',
  'tether_quote',
  'system_error',
  'sonic_webpage',
  'super_widget',
]);

function isImageCandidateUrl(u: string): boolean {
  if (!u || !u.startsWith('http')) return false;
  return (
    u.includes('images.openai.com') ||
    u.includes('oaiusercontent.com') ||
    u.includes('sdmntpr') ||
    /\.(?:png|jpe?g|webp|gif)(?:\?|$)/i.test(u)
  );
}

/**
 * Extracts ordered ChatGPT messages from either linear_conversation or mapping tree
 */
async function parseChatGptPayload(
  data: any,
  url: string,
  shareId: string
): Promise<ConversationData | null> {
  const title = data?.title || 'ChatGPT Conversation Notes';
  const safeUrls: string[] = Array.isArray(data?.safe_urls) ? data.safe_urls : [];
  const openAiImgs = safeUrls.filter((u) => typeof u === 'string' && isImageCandidateUrl(u));

  // Collect raw items in chronological order
  let rawItems: any[] = [];
  if (Array.isArray(data?.linear_conversation) && data.linear_conversation.length > 0) {
    rawItems = data.linear_conversation;
  } else if (data?.mapping && typeof data.mapping === 'object') {
    const mapping = data.mapping;
    if (data.current_node && mapping[data.current_node]) {
      const chain: any[] = [];
      let curId: string | null = data.current_node;
      const visited = new Set<string>();
      while (curId && mapping[curId] && !visited.has(curId)) {
        visited.add(curId);
        chain.push(mapping[curId]);
        curId = mapping[curId].parent || null;
      }
      rawItems = chain.reverse();
    } else {
      rawItems = Object.values(mapping).sort(
        (a: any, b: any) => (a?.message?.create_time || 0) - (b?.message?.create_time || 0)
      );
    }
  }

  // Also scan markdown image URLs and attachment URLs inside messages
  const discoveredImgUrls: string[] = [...openAiImgs];
  for (const item of rawItems) {
    const msg = item?.message;
    if (!msg) continue;
    const parts = Array.isArray(msg.content?.parts) ? msg.content.parts : [];
    for (const p of parts) {
      if (typeof p === 'string') {
        const mdImgs = [...p.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/gi)];
        for (const m of mdImgs) discoveredImgUrls.push(m[1]);
      } else if (p && typeof p === 'object') {
        const directUrl = p.url || p.download_url || p.src;
        if (typeof directUrl === 'string' && directUrl.startsWith('http')) {
          discoveredImgUrls.push(directUrl);
        }
      }
    }
    const atts = Array.isArray(msg.metadata?.attachments) ? msg.metadata.attachments : [];
    for (const att of atts) {
      const attUrl = att?.url || att?.download_url;
      if (typeof attUrl === 'string' && attUrl.startsWith('http') && isImageCandidateUrl(attUrl)) {
        discoveredImgUrls.push(attUrl);
      }
    }
  }

  const imageMap = await prefetchImagesAsBase64(discoveredImgUrls);
  const messages: ChatMessage[] = [];
  let asyncImgCounter = 0;

  for (const item of rawItems) {
    const msg = item?.message;
    if (!msg) continue;

    const role = msg.author?.role;
    const contentType = msg.content?.content_type;
    const isHidden = msg.metadata?.is_visually_hidden_from_conversation;
    const recipient = msg.recipient;

    if (role !== 'user' && role !== 'assistant') continue;
    if (isHidden === true) continue;
    if (recipient && recipient !== 'all') continue;
    if (contentType && SKIPPED_CHATGPT_CONTENT_TYPES.has(contentType)) continue;

    let text = '';
    const extraImageLines: string[] = [];

    if (Array.isArray(msg.content?.parts)) {
      const stringParts: string[] = [];
      for (const p of msg.content.parts) {
        if (typeof p === 'string' && p.trim().length > 0) {
          stringParts.push(p);
        } else if (p && typeof p === 'object') {
          const directUrl = p.url || p.download_url || p.src;
          if (typeof directUrl === 'string' && directUrl.startsWith('http')) {
            const resolved = imageMap.get(directUrl) || directUrl;
            extraImageLines.push(`![Image](${resolved})`);
          }
        }
      }
      text = stringParts.join('\n\n');
    } else if (typeof msg.content?.text === 'string') {
      text = msg.content.text;
    }

    // Map <AsyncImage query="..." /> to embedded markdown image with base64 data URL
    text = text.replace(
      /<AsyncImage\s+query="([^"]+)"[^>]*\/>/g,
      (_match: string, query: string) => {
        const assignedUrl = openAiImgs[asyncImgCounter] || '';
        asyncImgCounter++;
        const dataUrl = imageMap.get(assignedUrl) || assignedUrl;
        const cleanQuery = query.replace(/\s+logo\b/gi, '').replace(/^diagram:\s*/i, '').trim();
        if (dataUrl) {
          return `\n\n![Diagram: ${cleanQuery}](${dataUrl})\n\n`;
        }
        return `\n\n**[Diagram: ${cleanQuery}]**\n\n`;
      }
    );

    // Replace inline http image links with prefetched base64 data URLs when available
    text = text.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/gi, (match, alt, imgUrl) => {
      const resolved = imageMap.get(imgUrl);
      return resolved ? `![${alt}](${resolved})` : match;
    });

    if (extraImageLines.length > 0) {
      text = [text, ...extraImageLines].filter(Boolean).join('\n\n');
    }

    const cleaned = sanitizeMarkdownContent(text);
    if (cleaned) {
      messages.push({
        id: msg.id || `msg-${messages.length + 1}`,
        role: role as MessageRole,
        authorName: role === 'user' ? 'USER' : 'ASSISTANT',
        content: cleaned,
        timestamp: msg.create_time ? msg.create_time * 1000 : undefined,
      });
    }
  }

  if (messages.length === 0) return null;

  const userCount = messages.filter((m) => m.role === 'user').length;
  const assistantCount = messages.filter((m) => m.role === 'assistant').length;
  return {
    id: shareId,
    title,
    sourceUrl: url,
    createdAt: data.create_time
      ? new Date(data.create_time * 1000).toISOString()
      : new Date().toISOString(),
    messages,
    stats: {
      userMessages: userCount,
      assistantMessages: assistantCount,
      totalMessages: messages.length,
      estimatedPages: calculateAccurateEstimatedPages(messages),
    },
  };
}

/**
 * Extracts conversation from ChatGPT using the official backend-api endpoint
 * and falls back cleanly to HTML/flight payloads.
 */
async function extractChatGPT(url: string, shareId: string): Promise<ApiExtractResponse> {
  const apiUrl = `https://chatgpt.com/backend-api/share/${shareId}`;
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
  };

  try {
    const apiRes = await fetch(apiUrl, { headers });

    if (apiRes.status === 200) {
      const data = await apiRes.json();
      const conversation = await parseChatGptPayload(data, url, shareId);
      if (conversation) {
        return { success: true, conversation };
      }
    }

    if (apiRes.status === 404) {
      return {
        success: false,
        error: 'Conversation not found. The share link may have expired or been deleted by the author.',
        errorCode: 'NOT_FOUND',
      };
    }
  } catch (err) {
    console.warn('ChatGPT API fetch error, attempting HTML fallback:', err);
  }

  return extractHtmlFallback(url);
}

/**
 * Extracts conversation from Claude public share links via Claude's chat_shares API
 * with HTML/RSC fallback.
 */
async function extractClaude(url: string, shareId: string): Promise<ApiExtractResponse> {
  const normalizedUrl = url.trim().match(/^https?:\/\//i) ? url.trim() : `https://${url.trim()}`;
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json, text/html, */*',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  try {
    const apiUrl = `https://claude.ai/api/chat_shares/${shareId}`;
    const apiRes = await undiciFetch(apiUrl, {
      dispatcher: undiciAgent,
      headers: {
        ...headers,
        Accept: 'application/json',
        Referer: normalizedUrl,
        'Cache-Control': 'no-cache',
      },
    });

    const parseClaudeMessages = async (rawMessages: any[], srcTitle: string, createdAt?: string) => {
      const imgUrls: string[] = [];
      for (const m of rawMessages) {
        const allFiles = [
          ...(Array.isArray(m?.files) ? m.files : []),
          ...(Array.isArray(m?.files_v2) ? m.files_v2 : []),
        ];
        for (const f of allFiles) {
          if (typeof f?.thumbnail_url === 'string' && f.thumbnail_url.startsWith('http')) imgUrls.push(f.thumbnail_url);
          if (typeof f?.preview_url === 'string' && f.preview_url.startsWith('http')) imgUrls.push(f.preview_url);
        }
        if (Array.isArray(m?.content)) {
          for (const c of m.content) {
            const srcUrl = c?.source?.url || c?.url;
            if (c?.type === 'image' && typeof srcUrl === 'string' && srcUrl.startsWith('http')) {
              imgUrls.push(srcUrl);
            }
          }
        }
      }
      const imageMap = await prefetchImagesAsBase64(imgUrls);

      const messages: ChatMessage[] = [];
      for (const m of rawMessages) {
        const role: MessageRole = m?.sender === 'human' || m?.role === 'user' ? 'user' : 'assistant';
        const parts: string[] = [];

        if (typeof m?.text === 'string' && m.text.trim()) {
          parts.push(sanitizeMarkdownContent(m.text));
        } else if (Array.isArray(m?.content)) {
          for (const c of m.content) {
            if (c?.type === 'text' && typeof c?.text === 'string' && c.text.trim()) {
              parts.push(sanitizeMarkdownContent(c.text));
            } else if (
              c?.type === 'tool_use' &&
              (c?.name === 'artifacts' || c?.name === 'create_artifact') &&
              c?.input?.content
            ) {
              const lang = c.input.language || '';
              const artTitle = c.input.title ? `**${c.input.title}**\n\n` : '';
              parts.push(`${artTitle}\`\`\`${lang}\n${c.input.content}\n\`\`\``);
            } else if (c?.type === 'image') {
              const srcUrl = c?.source?.url || c?.url || '';
              const resolved = imageMap.get(srcUrl) || srcUrl;
              if (resolved) parts.push(`![Image](${resolved})`);
            }
          }
        }

        if (Array.isArray(m?.attachments)) {
          for (const att of m.attachments) {
            if (typeof att?.extracted_content === 'string' && att.extracted_content.trim()) {
              const fName = att.file_name ? `**Attachment: ${att.file_name}**\n\n` : '';
              parts.push(`${fName}\`\`\`\n${att.extracted_content.slice(0, 8000)}\n\`\`\``);
            }
          }
        }

        const allFiles = [
          ...(Array.isArray(m?.files) ? m.files : []),
          ...(Array.isArray(m?.files_v2) ? m.files_v2 : []),
        ];
        for (const f of allFiles) {
          const srcUrl = f?.preview_url || f?.thumbnail_url || '';
          if (srcUrl) {
            const resolved = imageMap.get(srcUrl) || srcUrl;
            parts.push(`![${f.file_name || 'Attachment'}](${resolved})`);
          }
        }

        const content = parts.filter(Boolean).join('\n\n').trim();
        if (content) {
          messages.push({
            id: m.uuid || `claude-${messages.length + 1}`,
            role,
            authorName: role === 'user' ? 'USER' : 'ASSISTANT',
            content,
            timestamp: m.created_at,
          });
        }
      }

      if (messages.length === 0) return null;
      return {
        id: shareId,
        title: srcTitle,
        sourceUrl: normalizedUrl,
        createdAt: createdAt || new Date().toISOString(),
        messages,
        stats: {
          userMessages: messages.filter((m) => m.role === 'user').length,
          assistantMessages: messages.filter((m) => m.role === 'assistant').length,
          totalMessages: messages.length,
          estimatedPages: calculateAccurateEstimatedPages(messages),
        },
      };
    };

    if (apiRes.status === 200) {
      const data: any = await apiRes.json();
      const snapshot = data?.snapshot || data;
      const title = snapshot?.name || snapshot?.title || data?.name || 'Claude Conversation Notes';
      const rawMessages: any[] = snapshot?.chat_messages || data?.chat_messages || snapshot?.messages || [];
      const parsedConv = await parseClaudeMessages(rawMessages, title, snapshot?.created_at);
      if (parsedConv) {
        return { success: true, conversation: parsedConv };
      }
    } else if (apiRes.status === 404) {
      return {
        success: false,
        error: 'Claude shared conversation not found. The share link may be private, deleted, or invalid.',
        errorCode: 'NOT_FOUND',
      };
    }

    const res = await undiciFetch(normalizedUrl, { dispatcher: undiciAgent, headers, redirect: 'follow' });
    if (res.status === 403 || res.status === 401) {
      return {
        success: false,
        error: 'Claude blocked automated access to this share page (Cloudflare protection). Please paste the conversation in "Direct Text / Markdown".',
        errorCode: 'BOT_PROTECTED',
      };
    }
    if (!res.ok) {
      return {
        success: false,
        error: `Could not fetch Claude shared chat (HTTP ${res.status}). Link may be private.`,
        errorCode: 'NOT_FOUND',
      };
    }

    const html = await res.text();
    const $ = cheerio.load(html);
    let title = $('title').text().replace(/[-|]\s*Claude.*$/i, '').trim() || 'Claude Conversation';
    const messages: ChatMessage[] = [];

    const nextDataScript = $('#__NEXT_DATA__').html();
    if (nextDataScript) {
      try {
        const json = JSON.parse(nextDataScript);
        const chatData =
          json?.props?.pageProps?.sharedConversation ||
          json?.props?.pageProps?.sharedChat ||
          json?.props?.pageProps?.chat;
        if (chatData) {
          if (chatData.name || chatData.title) title = chatData.name || chatData.title;
          const chatMessages = chatData.chat_messages || chatData.messages || [];
          const parsedConv = await parseClaudeMessages(chatMessages, title, chatData.created_at);
          if (parsedConv) {
            return { success: true, conversation: parsedConv };
          }
        }
      } catch {}
    }

    const scriptText = $('script')
      .map((_, el) => $(el).html() || '')
      .get()
      .join('\n');
    const escapedMsgsMatch = scriptText.match(/\\?"chat_messages\\?":\s*(\[\{[\s\S]{20,}?\}\])/);
    if (escapedMsgsMatch) {
      try {
        const rawArrStr = escapedMsgsMatch[1].startsWith('[{')
          ? escapedMsgsMatch[1]
          : escapedMsgsMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        const arrMatch = rawArrStr.match(/^\[[\s\S]*?\](?=\s*[,}])/)?.[0] || rawArrStr;
        const parsedArr = JSON.parse(arrMatch);
        if (Array.isArray(parsedArr)) {
          const parsedConv = await parseClaudeMessages(parsedArr, title);
          if (parsedConv) {
            return { success: true, conversation: parsedConv };
          }
        }
      } catch {}
    }

    $('script, style, noscript, template').remove();

    if (messages.length === 0) {
      $('[data-testid="user-message"], [data-testid="claude-message"], .font-user-message, .font-claude-message').each((i, el) => {
        const $el = $(el);
        const text = sanitizeMarkdownContent($el.text().trim());
        if (!text) return;
        const isUser = $el.is('[data-testid="user-message"]') || $el.hasClass('font-user-message');
        const role: MessageRole = isUser ? 'user' : 'assistant';
        messages.push({
          id: `claude-${role}-${i + 1}`,
          role,
          authorName: role === 'user' ? 'USER' : 'ASSISTANT',
          content: text,
        });
      });
    }

    if (messages.length > 0) {
      return {
        success: true,
        conversation: {
          id: shareId,
          title,
          sourceUrl: normalizedUrl,
          createdAt: new Date().toISOString(),
          messages,
          stats: {
            userMessages: messages.filter((m) => m.role === 'user').length,
            assistantMessages: messages.filter((m) => m.role === 'assistant').length,
            totalMessages: messages.length,
            estimatedPages: calculateAccurateEstimatedPages(messages),
          },
        },
      };
    }

    return {
      success: false,
      error:
        'Could not extract conversation from this Claude share link automatically. Please verify it is a valid public claude.ai/share link or paste the conversation into Direct Text / Markdown.',
      errorCode: 'EMPTY_CONVERSATION',
    };
  } catch (err: any) {
    return {
      success: false,
      error: `Error extracting Claude share link: ${err.message}`,
      errorCode: 'INTERNAL_ERROR',
    };
  }
}

/**
 * Recursively collects Google Gemini image URLs (and optional image_generation_content placeholders)
 */
function collectGeminiImages(
  node: unknown,
  found: Array<{ url: string; filename: string; placeholder?: string }> = [],
  seenUrls = new Set<string>()
): Array<{ url: string; filename: string; placeholder?: string }> {
  if (!node || !Array.isArray(node)) return found;

  const isUsefulGeminiImg = (u: string) =>
    u.startsWith('https://lh3.googleusercontent.com/') && !/=s(?:16|24|32|48|64)(?:-|$)/.test(u);

  if (
    Array.isArray(node[0]) &&
    !Array.isArray(node[0][3]) &&
    typeof node[0][3] === 'string' &&
    isUsefulGeminiImg(node[0][3])
  ) {
    const imgUrl = node[0][3];
    const filename = typeof node[0][2] === 'string' ? node[0][2] : 'gemini_image.png';
    const placeholder =
      Array.isArray(node[1]) && typeof node[1][0] === 'string' ? node[1][0] : undefined;
    if (!seenUrls.has(imgUrl)) {
      seenUrls.add(imgUrl);
      found.push({ url: imgUrl, filename, placeholder });
    }
  }

  if (typeof node[3] === 'string' && isUsefulGeminiImg(node[3])) {
    const imgUrl = node[3];
    const filename = typeof node[2] === 'string' ? node[2] : 'gemini_image.png';
    if (!seenUrls.has(imgUrl)) {
      seenUrls.add(imgUrl);
      found.push({ url: imgUrl, filename });
    }
  }

  for (const child of node) {
    if (Array.isArray(child)) {
      collectGeminiImages(child, found, seenUrls);
    }
  }
  return found;
}

/**
 * Extracts real conversation turns & images from Google Gemini public share links
 * via Gemini's batchexecute RPC (`ujx1Bf`).
 */
async function extractGemini(url: string): Promise<ApiExtractResponse> {
  const normalizedUrl = url.trim().match(/^https?:\/\//i) ? url.trim() : `https://${url.trim()}`;
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  try {
    let currentUrl = normalizedUrl;
    let res = await undiciFetch(currentUrl, {
      dispatcher: undiciAgent,
      headers,
      redirect: 'follow',
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (loc) {
        currentUrl = loc.startsWith('http') ? loc : new URL(loc, currentUrl).href;
        res = await undiciFetch(currentUrl, {
          dispatcher: undiciAgent,
          headers,
          redirect: 'follow',
        });
      }
    }

    const finalUrl = res.url || currentUrl;
    const html = await res.text();

    const shareId =
      finalUrl.match(/\/share\/([a-zA-Z0-9_-]+)/)?.[1] ||
      html.match(/https:\/\/gemini\.google\.com\/share\/([a-zA-Z0-9_-]+)/)?.[1] ||
      normalizedUrl.match(/(?:share\.gemini\.google|\/share)\/([a-zA-Z0-9_-]+)/)?.[1];

    if (!shareId) {
      return {
        success: false,
        error: 'Invalid Google Gemini share link format.',
        errorCode: 'INVALID_URL',
      };
    }

    const bl =
      html.match(/"cfb2h":"([^"]+)"/)?.[1] || 'boq_gemini-web-uiserver_20261202.14_p0';
    const fSid = html.match(/"FdrFJe":"([^"]+)"/)?.[1] || '';

    const rpcBody = new URLSearchParams({
      'f.req': JSON.stringify([[['ujx1Bf', JSON.stringify([null, shareId]), null, 'generic']]]),
    });

    const rpcUrl = `https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=ujx1Bf&source-path=${encodeURIComponent(
      '/share/' + shareId
    )}&bl=${encodeURIComponent(bl)}&f.sid=${encodeURIComponent(fSid)}&hl=en&rt=c`;

    const rpcRes = await undiciFetch(rpcUrl, {
      method: 'POST',
      dispatcher: undiciAgent,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': headers['User-Agent'],
        Origin: 'https://gemini.google.com',
        Referer: `https://gemini.google.com/share/${shareId}`,
      },
      body: rpcBody.toString(),
    });

    if (rpcRes.ok) {
      const rpcRaw = await rpcRes.text();
      let parsedInner: any = null;

      for (const line of rpcRaw.split('\n')) {
        const trimmedLine = line.trim();
        if (!trimmedLine.startsWith('[[')) continue;
        try {
          const outer = JSON.parse(trimmedLine);
          for (const frame of outer) {
            if (Array.isArray(frame) && frame[0] === 'wrb.fr' && frame[1] === 'ujx1Bf' && typeof frame[2] === 'string') {
              parsedInner = JSON.parse(frame[2]);
              break;
            }
          }
          if (parsedInner) break;
        } catch {}
      }

      const rawTurns = parsedInner?.[0]?.[1];
      if (Array.isArray(rawTurns) && rawTurns.length > 0) {
        const rawTitle =
          (typeof parsedInner?.[0]?.[2]?.[1] === 'string' && parsedInner[0][2][1].trim()) ||
          'Gemini Shared Conversation';

        const allImageUrls: string[] = [];
        const parsedTurnEntries = rawTurns.map((turn: any) => {
          const userParts: string[] = [];
          const userBlock = turn?.[2]?.[0];
          if (Array.isArray(userBlock)) {
            for (const p of userBlock) {
              if (typeof p === 'string' && p.trim()) {
                userParts.push(p.trim());
              } else if (Array.isArray(p)) {
                for (const sub of p) {
                  if (typeof sub === 'string' && sub.trim() && !/^(?:c|r|rc)_[a-f0-9]+$/i.test(sub.trim())) {
                    userParts.push(sub.trim());
                  }
                }
              }
            }
          }
          const userImages = collectGeminiImages(turn?.[2]?.[0]?.[4]);
          userImages.forEach((img) => allImageUrls.push(img.url));

          const candidate = turn?.[3]?.[0]?.[0];
          const modelParts: string[] = Array.isArray(candidate?.[1])
            ? candidate[1].filter((x: unknown) => typeof x === 'string' && x.trim().length > 0)
            : [];
          const modelImages = collectGeminiImages(candidate);
          modelImages.forEach((img) => allImageUrls.push(img.url));

          for (const mp of modelParts) {
            const mdImgs = [...mp.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/gi)];
            for (const m of mdImgs) allImageUrls.push(m[1]);
          }

          return {
            userText: userParts.join('\n\n'),
            userImages,
            modelText: modelParts.join('\n\n'),
            modelImages,
          };
        });

        const imageMap = await prefetchImagesAsBase64([...new Set(allImageUrls)]);
        const messages: ChatMessage[] = [];

        parsedTurnEntries.forEach((entry, idx) => {
          const cleanedUser = sanitizeMarkdownContent(entry.userText);
          const userImgLines = entry.userImages
            .map((img) => {
              const resolved = imageMap.get(img.url) || img.url;
              return `![${img.filename}](${resolved})`;
            })
            .join('\n\n');

          const fullUserContent = [cleanedUser, userImgLines].filter(Boolean).join('\n\n').trim();
          if (fullUserContent) {
            messages.push({
              id: `gemini-u-${idx + 1}`,
              role: 'user',
              authorName: 'USER',
              content: fullUserContent,
            });
          }

          let cleanedModel = sanitizeMarkdownContent(entry.modelText);
          const usedUrls = new Set<string>();

          for (const img of entry.modelImages) {
            const resolved = imageMap.get(img.url) || img.url;
            if (img.placeholder && cleanedModel.includes(img.placeholder)) {
              cleanedModel = cleanedModel.split(img.placeholder).join(`\n\n![${img.filename}](${resolved})\n\n`);
              usedUrls.add(img.url);
            }
          }

          // Replace inline http markdown images with base64
          cleanedModel = cleanedModel.replace(/!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/gi, (match, alt, imgUrl) => {
            const resolved = imageMap.get(imgUrl);
            return resolved ? `![${alt}](${resolved})` : match;
          });

          cleanedModel = cleanedModel
            .replace(/https?:\/\/googleusercontent\.com\/image_generation_content\/[^\s)]+/g, '')
            .trim();
          const remainingModelImgs = entry.modelImages
            .filter((img) => !usedUrls.has(img.url))
            .map((img) => {
              const resolved = imageMap.get(img.url) || img.url;
              return `![${img.filename}](${resolved})`;
            })
            .join('\n\n');

          const fullModelContent = [cleanedModel, remainingModelImgs].filter(Boolean).join('\n\n').trim();
          if (fullModelContent) {
            messages.push({
              id: `gemini-a-${idx + 1}`,
              role: 'assistant',
              authorName: 'ASSISTANT',
              content: fullModelContent,
            });
          }
        });

        if (messages.length > 0) {
          return {
            success: true,
            conversation: {
              id: shareId,
              title: rawTitle,
              sourceUrl: normalizedUrl,
              createdAt: new Date().toISOString(),
              messages,
              stats: {
                userMessages: messages.filter((m) => m.role === 'user').length,
                assistantMessages: messages.filter((m) => m.role === 'assistant').length,
                totalMessages: messages.length,
                estimatedPages: calculateAccurateEstimatedPages(messages),
              },
            },
          };
        }
      }
    }

    return {
      success: false,
      error:
        'Could not extract conversation turns from this Gemini share link. Please verify the link is public and not expired, or use Direct Text / Markdown.',
      errorCode: 'EMPTY_CONVERSATION',
    };
  } catch (err: any) {
    console.warn('Gemini extraction error:', err);
    return {
      success: false,
      error: `Failed to fetch Gemini share link: ${err.message || 'Network error'}`,
      errorCode: 'INTERNAL_ERROR',
    };
  }
}

/**
 * Universal HTML fallback extractor for any public AI share link.
 * Strictly strips <script>, <style>, <noscript>, <template> before reading text so code never leaks!
 */
async function extractHtmlFallback(url: string): Promise<ApiExtractResponse> {
  const normalizedUrl = url.trim().match(/^https?:\/\//i) ? url.trim() : `https://${url.trim()}`;

  try {
    const res = await undiciFetch(normalizedUrl, {
      dispatcher: undiciAgent,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      redirect: 'follow',
    });

    const html = await res.text();
    const $ = cheerio.load(html);

    // Strip all executable / non-content tags FIRST so JS/telemetry never leaks into extracted text
    $('script, style, noscript, template, svg').remove();

    const title =
      $('title').text().replace(/[-|].*$/, '').trim() ||
      $('h1').first().text().trim() ||
      'AI Conversation Notes';

    const messages: ChatMessage[] = [];

    $('article, [data-message-author-role], .prose, .markdown, div[class*="message"], div[class*="turn"]').each((i, el) => {
      const $el = $(el);
      const roleAttr = $el.attr('data-message-author-role');
      const text = sanitizeMarkdownContent($el.text().trim());
      if (text.length > 20 && !isPromotionalOrCarousel(text)) {
        const role: MessageRole = roleAttr === 'user' ? 'user' : roleAttr === 'assistant' ? 'assistant' : i % 2 === 0 ? 'user' : 'assistant';
        messages.push({
          id: `gen-msg-${i + 1}`,
          role,
          authorName: role === 'user' ? 'USER' : 'ASSISTANT',
          content: text,
        });
      }
    });

    if (messages.length === 0) {
      const paras: string[] = [];
      $('p, h2, h3, blockquote, li').each((_, el) => {
        const text = sanitizeMarkdownContent($(el).text().trim());
        if (text.length > 30 && !isPromotionalOrCarousel(text)) {
          paras.push(text);
        }
      });

      if (paras.length > 0) {
        messages.push({
          id: 'gen-u-1',
          role: 'user',
          authorName: 'USER',
          content: title,
        });
        messages.push({
          id: 'gen-a-1',
          role: 'assistant',
          authorName: 'ASSISTANT',
          content: paras.join('\n\n'),
        });
      }
    }

    if (messages.length > 0) {
      return {
        success: true,
        conversation: {
          id: `shared-${Date.now()}`,
          title,
          sourceUrl: normalizedUrl,
          createdAt: new Date().toISOString(),
          messages,
          stats: {
            userMessages: messages.filter((m) => m.role === 'user').length,
            assistantMessages: messages.filter((m) => m.role === 'assistant').length,
            totalMessages: messages.length,
            estimatedPages: calculateAccurateEstimatedPages(messages),
          },
        },
      };
    }

    return {
      success: false,
      error:
        'Could not automatically parse messages from this specific link. Please use the Direct Text / Markdown tab to paste your conversation text directly—it will format instantly into the exact same PDF!',
      errorCode: 'EMPTY_CONVERSATION',
    };
  } catch (err: any) {
    return {
      success: false,
      error: `Network error: ${err.message || 'Unable to access shared URL.'}`,
      errorCode: 'INTERNAL_ERROR',
    };
  }
}

/**
 * Master public function to extract any AI shared conversation link
 */
export async function extractAiConversation(url: string): Promise<ApiExtractResponse> {
  const normalizedUrl = url.trim().match(/^https?:\/\//i) ? url.trim() : `https://${url.trim()}`;
  const safety = validateUrlSafety(normalizedUrl);
  if (!safety.safe || !safety.urlObj) {
    return {
      success: false,
      error: safety.error || 'Invalid URL provided.',
      errorCode: 'INVALID_URL',
    };
  }

  for (const sample of Object.values(SAMPLE_CONVERSATIONS)) {
    if (normalizedUrl.includes(sample.id) || sample.sourceUrl === normalizedUrl) {
      return {
        success: true,
        conversation: sample,
      };
    }
  }

  const platform = identifyPlatform(normalizedUrl);

  if (platform === 'chatgpt') {
    const shareId = extractChatGPTShareId(normalizedUrl);
    if (!shareId) {
      return extractHtmlFallback(normalizedUrl);
    }
    const res = await extractChatGPT(normalizedUrl, shareId);
    if (!res.success && res.errorCode !== 'NOT_FOUND') {
      return extractHtmlFallback(normalizedUrl);
    }
    return res;
  }

  if (platform === 'claude') {
    const shareId = extractClaudeShareId(normalizedUrl);
    if (!shareId) {
      return {
        success: false,
        error: 'Invalid Claude share URL format. Expected https://claude.ai/share/<id>.',
        errorCode: 'INVALID_URL',
      };
    }
    return extractClaude(normalizedUrl, shareId);
  }

  if (platform === 'gemini') {
    return extractGemini(normalizedUrl);
  }

  return extractHtmlFallback(normalizedUrl);
}
