import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { APP_CONFIG } from './config';
import { ConversationData, PdfOptions } from './types';
import { COLLEGE_STUDY_LOGO_B64 } from './college-study-logo-b64';
import { APP_LOGO_BASE64 } from './app-logo-b64';
import { QWIK_SAVE_BANNER_B64 } from './qwik-save-banner-b64';

/**
 * Checks if text contains characters outside WinAnsi (e.g. Hindi/Devanagari, Indic, Arabic, CJK, or extended math symbols)
 * that jsPDF built-in fonts would otherwise corrupt into garbled ASCII bytes like "$A.M9>0G".
 */
function needsUnicodeCanvas(text: string): boolean {
  if (!text) return false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // Allow ASCII printable + newline/tab + common Latin-1 supplement (degree °, etc.)
    if (code === 9 || code === 10 || code === 13) continue;
    if (code >= 32 && code <= 126) continue;
    if (code === 0x00b0 || code === 0x00b1 || code === 0x00d7 || code === 0x00f7 || code === 0x00b5 || code === 0x00b2 || code === 0x00b3) continue;
    return true;
  }
  return false;
}

/**
 * Normalizes common Unicode punctuation into crisp WinAnsi equivalents when the rest of a line is pure Latin,
 * while leaving actual non-Latin scripts (Devanagari, etc.) untouched for the Unicode Canvas renderer.
 */
function normalizeSafePunctuation(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u00A0/g, ' ')
    .replace(/\t/g, '  ');
}

/**
 * Converts LaTeX math expressions (e.g. \boxed{HLB=\frac{A}{5}}) into clean readable academic notation
 */
function latexToReadable(expr: string): string {
  let s = expr.trim();

  // Unwrap \boxed{...}, \text{...}, \mathrm{...}, \mathbf{...}, \textit{...}
  for (let pass = 0; pass < 3; pass++) {
    s = s
      .replace(/\\boxed\{([^{}]*)\}/g, '$1')
      .replace(/\\(?:text|mathrm|mathbf|textit|textbf|operatorname)\{([^{}]*)\}/g, '$1')
      .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
      .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, (_m, num, den) => {
        const n = num.trim();
        const d = den.trim();
        const nWrap = n.includes(' ') || n.includes('+') || n.includes('-') ? `(${n})` : n;
        const dWrap = d.includes(' ') || d.includes('+') || d.includes('-') ? `(${d})` : d;
        return `${nWrap} / ${dWrap}`;
      });
  }

  s = s
    .replace(/\\times\b/g, '×')
    .replace(/\\div\b/g, '÷')
    .replace(/\\pm\b/g, '±')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\approx\b/g, '≈')
    .replace(/\\neq\b/g, '≠')
    .replace(/\\leq?\b/g, '≤')
    .replace(/\\geq?\b/g, '≥')
    .replace(/\\rightarrow\b|\\to\b/g, '→')
    .replace(/\\leftarrow\b/g, '←')
    .replace(/\\Rightarrow\b/g, '⇒')
    .replace(/\\leftrightarrow\b/g, '↔')
    .replace(/\\infty\b/g, '∞')
    .replace(/\\degree\b|\^\\circ/g, '°')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\Delta\b/g, 'Δ')
    .replace(/\\theta\b/g, 'θ')
    .replace(/\\lambda\b/g, 'λ')
    .replace(/\\mu\b/g, 'μ')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\sigma\b/g, 'σ')
    .replace(/\\omega\b/g, 'ω')
    .replace(/\\Omega\b/g, 'Ω')
    .replace(/\\sum\b/g, 'Σ')
    .replace(/\\left|\\right|\\big|\\Big/g, '')
    .replace(/\^\{2\}|\^2\b/g, '²')
    .replace(/\^\{3\}|\^3\b/g, '³')
    .replace(/\^\{([^{}]+)\}/g, '^($1)')
    .replace(/_\{([^{}]+)\}/g, '_$1')
    .replace(/\\([a-zA-Z]+)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return s;
}

export class NotesPdfGenerator {
  private doc: jsPDF;
  private options: PdfOptions;
  private conversation: ConversationData;
  private currentY: number;
  private marginX: number = 14;
  private marginTop: number = 14;
  private marginBottom: number = 24;
  private pageWidth: number;
  private pageHeight: number;
  private contentWidth: number;
  private baseFont: string;

  constructor(conversation: ConversationData, options: PdfOptions) {
    this.conversation = conversation;
    this.options = options;

    const format = options.paperSize === 'Letter' ? 'letter' : 'a4';
    this.doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format,
    });

    this.pageWidth = this.doc.internal.pageSize.getWidth();
    this.pageHeight = this.doc.internal.pageSize.getHeight();
    this.contentWidth = this.pageWidth - this.marginX * 2;
    this.currentY = this.marginTop;

    this.baseFont =
      options.fontFamily === 'Times'
        ? 'times'
        : options.fontFamily === 'Courier'
        ? 'courier'
        : 'helvetica';
  }

  private getScale() {
    switch (this.options.fontSize) {
      case 'small':
        return { body: 8.0, h1: 11.5, h2: 9.8, h3: 8.8, lineH: 3.1, gap: 1.2, caption: 6.8 };
      case 'large':
        return { body: 10.2, h1: 14.5, h2: 12, h3: 10.5, lineH: 4.0, gap: 2.0, caption: 7.8 };
      case 'medium':
      default:
        return { body: 8.8, h1: 13, h2: 10.5, h3: 9.2, lineH: 3.4, gap: 1.5, caption: 7.2 };
    }
  }

  private checkBreak(needed: number) {
    if (this.currentY + needed > this.pageHeight - this.marginBottom) {
      this.doc.addPage();
      this.currentY = this.options.partnerBadgeScope === 'all-pages' ? 23.5 : this.marginTop;
    }
  }

  private detectImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
    const lower = dataUrl.slice(0, 40).toLowerCase();
    if (lower.includes('image/png')) return 'PNG';
    if (lower.includes('image/webp')) return 'WEBP';
    return 'JPEG';
  }

  /**
   * Renders multi-script / Devanagari / extended-Unicode text cleanly via high-DPI browser Canvas
   * so Hindi, regional scripts, and math symbols never turn into garbled "$A.M9>0G" bytes.
   */
  private renderUnicodeCanvasBlock(
    text: string,
    opts: {
      maxWidthMm: number;
      fontSizePt: number;
      fontStyle?: 'normal' | 'bold' | 'italic';
      colorHex?: string;
      lineHeightMm: number;
      fontFamilyCss?: string;
    }
  ): { lines: string[]; dataUrl: string; widthMm: number; heightMm: number; lineCount: number } | null {
    if (typeof document === 'undefined') return null;
    try {
      const MM_TO_PX = 96 / 25.4;
      const PT_TO_PX = 96 / 72;
      const SCALE = 3.5; // High-DPI (~336 DPI) crisp output
      const maxWidthPx = Math.max(40, opts.maxWidthMm * MM_TO_PX);
      const fontSizePx = opts.fontSizePt * PT_TO_PX;
      const lineHeightPx = opts.lineHeightMm * MM_TO_PX;
      const fontFamily =
        opts.fontFamilyCss ||
        '"Nirmala UI", "Noto Sans Devanagari", "Noto Sans", "Segoe UI", system-ui, -apple-system, sans-serif';
      const stylePrefix =
        opts.fontStyle === 'bold'
          ? '700 '
          : opts.fontStyle === 'italic'
          ? 'italic '
          : '400 ';
      const fontCss = `${stylePrefix}${fontSizePx}px ${fontFamily}`;

      const measureCanvas = document.createElement('canvas');
      const mCtx = measureCanvas.getContext('2d');
      if (!mCtx) return null;
      mCtx.font = fontCss;

      // Word-wrap respecting explicit newlines & breaking overly long tokens cleanly
      const wrappedLines: string[] = [];
      const paragraphs = text.split('\n');
      for (const para of paragraphs) {
        if (!para.trim()) {
          wrappedLines.push('');
          continue;
        }
        const words = para.split(/\s+/);
        let cur = '';
        for (const w of words) {
          const candidate = cur ? `${cur} ${w}` : w;
          if (mCtx.measureText(candidate).width <= maxWidthPx) {
            cur = candidate;
          } else {
            if (cur) wrappedLines.push(cur);
            if (mCtx.measureText(w).width > maxWidthPx) {
              // Break long word/URL character by character
              let chunk = '';
              for (const ch of w) {
                if (mCtx.measureText(chunk + ch).width > maxWidthPx && chunk) {
                  wrappedLines.push(chunk);
                  chunk = ch;
                } else {
                  chunk += ch;
                }
              }
              cur = chunk;
            } else {
              cur = w;
            }
          }
        }
        if (cur) wrappedLines.push(cur);
      }

      if (wrappedLines.length === 0) return null;

      const totalHeightPx = Math.max(lineHeightPx, wrappedLines.length * lineHeightPx + 2);
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(maxWidthPx * SCALE);
      canvas.height = Math.ceil(totalHeightPx * SCALE);
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.scale(SCALE, SCALE);
      ctx.font = fontCss;
      ctx.fillStyle = opts.colorHex || '#1E293B';
      ctx.textBaseline = 'top';

      wrappedLines.forEach((lineStr, idx) => {
        if (lineStr) {
          ctx.fillText(lineStr, 0, idx * lineHeightPx + 0.5);
        }
      });

      const dataUrl = canvas.toDataURL('image/png');
      return {
        lines: wrappedLines,
        dataUrl,
        widthMm: opts.maxWidthMm,
        heightMm: totalHeightPx / MM_TO_PX,
        lineCount: wrappedLines.length,
      };
    } catch {
      return null;
    }
  }

  /**
   * Unified text writer that uses vector jsPDF for WinAnsi Latin and seamlessly switches
   * to high-DPI HarfBuzz Canvas rendering for Devanagari / Indic / Unicode math lines.
   */
  private drawSmartText(
    rawText: string,
    x: number,
    y: number,
    opts: {
      maxWidth: number;
      fontSize: number;
      fontStyle?: 'normal' | 'bold' | 'italic';
      color?: [number, number, number];
      lineH: number;
      font?: string;
    }
  ): number {
    const color = opts.color || [30, 41, 59];
    const font = opts.font || this.baseFont;
    const style = opts.fontStyle || 'normal';

    const preNormalized = normalizeSafePunctuation(rawText);

    if (needsUnicodeCanvas(preNormalized)) {
      const hex = `#${color.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
      const rendered = this.renderUnicodeCanvasBlock(preNormalized, {
        maxWidthMm: opts.maxWidth,
        fontSizePt: opts.fontSize,
        fontStyle: style,
        colorHex: hex,
        lineHeightMm: opts.lineH,
      });
      if (rendered) {
        // jsPDF baseline for text(lines, x, y) is near top + ~fontSize*0.28mm, so offset slightly upward
        const topOffset = Math.max(0, opts.fontSize * 0.25);
        this.doc.addImage(rendered.dataUrl, 'PNG', x, y - topOffset, rendered.widthMm, rendered.heightMm);
        return rendered.heightMm;
      }
    }

    this.doc.setFont(font, style);
    this.doc.setFontSize(opts.fontSize);
    this.doc.setTextColor(color[0], color[1], color[2]);
    const lines = this.doc.splitTextToSize(preNormalized, opts.maxWidth);
    this.doc.text(lines, x, y);
    return lines.length * opts.lineH;
  }

  /**
   * Measures height & lines accurately whether pure Latin or Unicode Canvas
   */
  private measureSmartText(
    rawText: string,
    opts: {
      maxWidth: number;
      fontSize: number;
      fontStyle?: 'normal' | 'bold' | 'italic';
      lineH: number;
      font?: string;
    }
  ): { lineCount: number; heightMm: number } {
    const preNormalized = normalizeSafePunctuation(rawText);
    if (needsUnicodeCanvas(preNormalized)) {
      const rendered = this.renderUnicodeCanvasBlock(preNormalized, {
        maxWidthMm: opts.maxWidth,
        fontSizePt: opts.fontSize,
        fontStyle: opts.fontStyle || 'normal',
        lineHeightMm: opts.lineH,
      });
      if (rendered) {
        return { lineCount: rendered.lineCount, heightMm: rendered.heightMm };
      }
    }
    this.doc.setFont(opts.font || this.baseFont, opts.fontStyle || 'normal');
    this.doc.setFontSize(opts.fontSize);
    const lines = this.doc.splitTextToSize(preNormalized, opts.maxWidth);
    return { lineCount: lines.length, heightMm: lines.length * opts.lineH };
  }

  /**
   * Renders the polished College Study partner badge with logo & tagline ("Your Study Hub")
   */
  private drawCollegeStudyBadge(x: number, y: number, compact = false) {
    try {
      const badgeW = compact ? 47 : 51;
      const badgeH = compact ? 10.6 : 13.0;

      this.doc.setFillColor(248, 250, 252);
      this.doc.setDrawColor(203, 213, 225);
      this.doc.setLineWidth(0.22);
      this.doc.roundedRect(x, y, badgeW, badgeH, 1.4, 1.4, 'FD');

      this.doc.setFillColor(37, 99, 235);
      this.doc.rect(x, y + 1.2, 1.1, badgeH - 2.4, 'F');

      const logoSize = compact ? 7.8 : 9.6;
      const logoY = y + (badgeH - logoSize) / 2;
      this.doc.addImage(COLLEGE_STUDY_LOGO_B64, 'JPEG', x + 2.2, logoY, logoSize, logoSize);

      const textX = x + 2.2 + logoSize + 2.0;
      if (!compact) {
        this.doc.setFont('helvetica', 'bold');
        this.doc.setFontSize(5.0);
        this.doc.setTextColor(37, 99, 235);
        this.doc.text('ACADEMIC PARTNER', textX, y + 3.8);

        this.doc.setFont('helvetica', 'bold');
        this.doc.setFontSize(7.8);
        this.doc.setTextColor(15, 23, 42);
        this.doc.text(APP_CONFIG.partner.name, textX, y + 7.6);

        this.doc.setFont('helvetica', 'normal');
        this.doc.setFontSize(5.6);
        this.doc.setTextColor(100, 116, 139);
        this.doc.text(APP_CONFIG.partner.tagline, textX, y + 10.8);
      } else {
        this.doc.setFont('helvetica', 'bold');
        this.doc.setFontSize(7.2);
        this.doc.setTextColor(15, 23, 42);
        this.doc.text(APP_CONFIG.partner.name, textX, y + 4.8);

        this.doc.setFont('helvetica', 'normal');
        this.doc.setFontSize(5.4);
        this.doc.setTextColor(100, 116, 139);
        this.doc.text(APP_CONFIG.partner.tagline, textX, y + 8.3);
      }

      if ((this.doc as any).link) {
        (this.doc as any).link(x, y, badgeW, badgeH, {
          url: APP_CONFIG.partner.url,
        });
      }
    } catch {
      // Continue gracefully if image rendering fails
    }
  }

  /**
   * Cleans inline markdown, HTML entities, PUA tokens, and formats LaTeX math into clean readable text.
   */
  private cleanText(raw: string): string {
    if (!raw) return '';
    return raw
      // Strip Private Use Area tokens & citation artifacts if any survived extraction
      .replace(/\ue200[\s\S]*?\ue201/g, '')
      .replace(/[\uE000-\uF8FF]/g, '')
      .replace(/【\d+(?:†[^】]*)?】/g, '')
      .replace(/The output of this (?:plugin|tool|action) was redacted\.?/gi, '')
      // Markdown formatting
      .replace(/#{1,6}\s+/g, '')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/\*(.*?)\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\[(.*?)\]\(.*?\)/g, '$1')
      // Entities
      .replace(/&#x20;/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      // LaTeX display & inline math blocks -> crisp readable notation
      .replace(/\\\[([\s\S]*?)\\\]/g, (_m, expr) => latexToReadable(expr))
      .replace(/\\\(([\s\S]*?)\\\)/g, (_m, expr) => latexToReadable(expr))
      .replace(/\$\$([\s\S]*?)\$\$/g, (_m, expr) => latexToReadable(expr))
      .replace(/\$([^$\n]+?)\$/g, (_m, expr) => latexToReadable(expr))
      // Any residual HTML/XML tags & surrogate emoji pairs
      .replace(/<[^>]+>/g, '')
      .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')
      .replace(/\t/g, '  ')
      .trim();
  }

  /**
   * Document Title & Metadata Header with Polished College Study Partner Badge
   */
  private renderHeader() {
    if (!this.options.includeTitle) return;

    const scale = this.getScale();
    const badgeW = 51;
    const badgeH = 13.0;
    const badgeX = this.pageWidth - this.marginX - badgeW;
    const badgeY = this.marginTop - 1;

    this.drawCollegeStudyBadge(badgeX, badgeY, false);

    const titleWidth = this.contentWidth - badgeW - 6;
    const cleanTitle = this.cleanText(this.conversation.title || 'AI Study Notes');
    const titleH = this.drawSmartText(cleanTitle, this.marginX, this.currentY + 2.5, {
      maxWidth: titleWidth,
      fontSize: scale.h1 + 1.0,
      fontStyle: 'bold',
      color: [15, 23, 42],
      lineH: 4.5,
    });
    this.currentY += Math.max(4.5, titleH) + 1.8;

    if (this.options.includeDate) {
      this.doc.setFont(this.baseFont, 'normal');
      this.doc.setFontSize(7.2);
      this.doc.setTextColor(100, 116, 139);
      const dateStr = new Date(this.conversation.createdAt || Date.now()).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
      this.doc.text(`${dateStr} - Typeset for Academic Study`, this.marginX, this.currentY);
      this.currentY += 3.2;
    }

    this.currentY = Math.max(this.currentY, badgeY + badgeH + 2.5);

    this.doc.setDrawColor(226, 232, 240);
    this.doc.setLineWidth(0.2);
    this.doc.line(this.marginX, this.currentY, this.marginX + this.contentWidth, this.currentY);
    this.currentY += 3.5;
  }

  /**
   * Helper to render 1 or 2 images cleanly (packs pairs side-by-side to save page space)
   */
  private renderImageGroup(items: Array<{ alt: string; src: string }>) {
    if (items.length === 0) return;
    const scale = this.getScale();

    let idx = 0;
    while (idx < items.length) {
      const pair = items.slice(idx, idx + 2);
      const isPair = pair.length === 2;
      const colGap = 5;
      const slotMaxW = isPair ? (this.contentWidth - colGap) / 2 : Math.min(125, this.contentWidth - 8);
      const maxH = isPair ? 48 : 54;

      const measured: Array<{
        item: { alt: string; src: string };
        w: number;
        h: number;
        fmt: 'PNG' | 'JPEG' | 'WEBP';
      }> = [];

      for (const it of pair) {
        try {
          const props = this.doc.getImageProperties(it.src);
          const aspect = props.width && props.height ? props.width / props.height : 1.5;
          let w = slotMaxW;
          let h = w / aspect;
          if (h > maxH) {
            h = maxH;
            w = h * aspect;
          }
          measured.push({ item: it, w, h, fmt: this.detectImageFormat(it.src) });
        } catch {
          measured.push({ item: it, w: 0, h: 0, fmt: 'JPEG' });
        }
      }

      const rowH = Math.max(...measured.map((m) => m.h), 10);
      this.checkBreak(rowH + 6);

      measured.forEach((m, pIdx) => {
        if (m.w <= 0 || m.h <= 0) return;
        const slotX = isPair
          ? this.marginX + pIdx * (slotMaxW + colGap) + (slotMaxW - m.w) / 2
          : this.marginX + (this.contentWidth - m.w) / 2;

        try {
          this.doc.setFillColor(255, 255, 255);
          this.doc.setDrawColor(226, 232, 240);
          this.doc.setLineWidth(0.25);
          this.doc.roundedRect(slotX - 0.8, this.currentY - 0.4, m.w + 1.6, m.h + 0.8, 1, 1, 'FD');
          this.doc.addImage(m.item.src, m.fmt, slotX, this.currentY, m.w, m.h);
        } catch {
          this.doc.setFont(this.baseFont, 'italic');
          this.doc.setFontSize(scale.caption);
          this.doc.setTextColor(100, 116, 139);
          this.doc.text(`[Image: ${this.cleanText(m.item.alt)}]`, slotX, this.currentY + 5);
        }
      });

      this.currentY += rowH + 3.0;
      idx += pair.length;
    }
  }

  /**
   * Academic Question / Topic Heading (renders both WinAnsi and Devanagari/Unicode cleanly)
   */
  private renderUserBox(content: string) {
    if (!this.options.includeUserMessages) return;

    const attachedImgs: Array<{ alt: string; src: string }> = [];
    const textWithoutImgs = content
      .replace(/!\[([^\]]*)\]\s*\(([^)]+)\)/gi, (match, alt, src) => {
        const cleanSrc = String(src || '').replace(/[\r\n\s]+/g, '').trim();
        if (cleanSrc.startsWith('data:image/') || cleanSrc.startsWith('http')) {
          attachedImgs.push({ alt: alt || 'Attachment', src: cleanSrc });
          return '';
        }
        return match;
      })
      .trim();

    const scale = this.getScale();
    const cleanPrompt = this.cleanText(textWithoutImgs);

    if (cleanPrompt) {
      const m = this.measureSmartText(cleanPrompt, {
        maxWidth: this.contentWidth - 9,
        fontSize: scale.h3,
        fontStyle: 'bold',
        lineH: scale.lineH + 0.35,
      });
      const boxHeight = m.heightMm + 4.8;

      this.checkBreak(boxHeight + 2.5);

      this.doc.setFillColor(248, 250, 252);
      this.doc.setDrawColor(226, 232, 240);
      this.doc.setLineWidth(0.25);
      this.doc.roundedRect(this.marginX, this.currentY, this.contentWidth, boxHeight, 1.2, 1.2, 'FD');

      this.doc.setFillColor(37, 99, 235);
      this.doc.rect(this.marginX, this.currentY, 2.2, boxHeight, 'F');

      this.drawSmartText(cleanPrompt, this.marginX + 5.5, this.currentY + 4.5, {
        maxWidth: this.contentWidth - 9,
        fontSize: scale.h3,
        fontStyle: 'bold',
        color: [15, 23, 42],
        lineH: scale.lineH + 0.35,
      });

      this.currentY += boxHeight + 2.8;
    }

    if (attachedImgs.length > 0) {
      this.renderImageGroup(attachedImgs);
    }
  }

  /**
   * Renders multi-line display math blocks (\[ ... \] or $$ ... $$) cleanly
   */
  private normalizeDisplayMathBlocks(raw: string): string {
    return raw
      .replace(/\\\[([\s\S]*?)\\\]/g, (_m, expr) => `\n${latexToReadable(expr)}\n`)
      .replace(/\$\$([\s\S]*?)\$\$/g, (_m, expr) => `\n${latexToReadable(expr)}\n`);
  }

  /**
   * Markdown Content Stream for Academic Explanations
   */
  private renderAssistantContent(content: string) {
    if (!this.options.includeAssistantMessages) return;

    const scale = this.getScale();
    this.checkBreak(4);

    // Strip any raw XML tags & redacted notices
    content = content
      .replace(/<Entity[^>]*\/?>/gi, '')
      .replace(/<divider[^>]*\/?>/gi, '')
      .replace(/<citation[^>]*\/?>/gi, '')
      .replace(/^[ \t]*The output of this (?:plugin|tool|action) was redacted\.?[ \t]*$/gim, '')
      .replace(/The output of this (?:plugin|tool|action) was redacted\.?/gi, '');

    // Extract embedded images into tokens
    const imgTokenMap = new Map<string, { alt: string; src: string }>();
    let tokenIndex = 0;

    let normalized = content.replace(/!\[([\s\S]*?)\]\s*\(([\s\S]*?)\)/gi, (match, alt, src) => {
      const cleanSrc = src.replace(/[\r\n\s]+/g, '').trim();
      const cleanAlt = (alt || '').replace(/\s+logo\b/gi, '').replace(/^diagram:\s*/i, '').trim();
      if (cleanSrc.startsWith('data:image/') || cleanSrc.startsWith('http')) {
        const token = `__IMG_DIAGRAM_TOKEN_${tokenIndex++}__`;
        imgTokenMap.set(token, { alt: cleanAlt, src: cleanSrc });
        return `\n\n${token}\n\n`;
      }
      return match;
    });

    normalized = normalized
      .replace(/data:image\/[^;\s"'>]+;base64,[A-Za-z0-9+/=\s\r\n_-]+/gi, '')
      .replace(/!\[([^\]]*)\]\s*\(\s*\)/g, '');

    // Format multi-line LaTeX math blocks outside fenced code blocks
    const codeStash: string[] = [];
    normalized = normalized.replace(/```[\s\S]*?```/g, (blk) => {
      const tok = `__CODE_STASH_${codeStash.length}__`;
      codeStash.push(blk);
      return tok;
    });
    normalized = this.normalizeDisplayMathBlocks(normalized);
    normalized = normalized.replace(/__CODE_STASH_(\d+)__/g, (_m, idx) => codeStash[Number(idx)] || '');

    const rawLines = normalized.split('\n');
    let i = 0;

    while (i < rawLines.length) {
      const line = rawLines[i];
      const trimmed = line.trim();

      if (
        (!trimmed.startsWith('__IMG_DIAGRAM_TOKEN_') &&
          trimmed.length >= 24 &&
          /^[A-Za-z0-9+/=]+$/.test(trimmed) &&
          !trimmed.includes(' ')) ||
        trimmed.startsWith('![Diagram:') ||
        trimmed.startsWith('data:image') ||
        (trimmed.startsWith('![') && trimmed.includes('data:image/')) ||
        /^The output of this (?:plugin|tool|action) was redacted\.?$/i.test(trimmed)
      ) {
        i++;
        continue;
      }

      // 1. Table (supports Hindi/Unicode cells via Canvas overlay inside autoTable didDrawCell)
      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        const tableLines: string[] = [];
        while (i < rawLines.length && rawLines[i].trim().startsWith('|') && rawLines[i].trim().endsWith('|')) {
          tableLines.push(rawLines[i]);
          i++;
        }

        if (tableLines.length >= 2) {
          this.checkBreak(18);
          const parseRow = (l: string) =>
            l.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => this.cleanText(c.trim()));

          const rawHead = parseRow(tableLines[0]);
          const rawBody = tableLines.slice(2).map(parseRow).filter((r) => r.some((c) => c.length > 0));
          const colCount = Math.max(rawHead.length, ...rawBody.map((r) => r.length), 1);
          const estColWidthMm = Math.max(20, this.contentWidth / colCount - 4);

          const unicodeOverlays = new Map<string, { dataUrl: string; w: number; h: number }>();

          const prepCell = (val: string, key: string, isHead: boolean): string => {
            const norm = normalizeSafePunctuation(val);
            if (!needsUnicodeCanvas(norm)) return norm;
            const rendered = this.renderUnicodeCanvasBlock(norm, {
              maxWidthMm: estColWidthMm,
              fontSizePt: scale.body - 1,
              fontStyle: isHead ? 'bold' : 'normal',
              colorHex: isHead ? '#0F172A' : '#1E293B',
              lineHeightMm: scale.lineH - 0.1,
            });
            if (rendered) {
              unicodeOverlays.set(key, {
                dataUrl: rendered.dataUrl,
                w: rendered.widthMm,
                h: rendered.heightMm,
              });
              // Provide placeholder lines so autoTable reserves exact vertical height
              return rendered.lines.map(() => ' ').join('\n');
            }
            return norm;
          };

          const head = [rawHead.map((c, cIdx) => prepCell(c, `head-0-${cIdx}`, true))];
          const body = rawBody.map((row, rIdx) =>
            row.map((c, cIdx) => prepCell(c, `body-${rIdx}-${cIdx}`, false))
          );

          autoTable(this.doc, {
            head,
            body,
            startY: this.currentY,
            margin: { left: this.marginX, right: this.marginX, bottom: this.marginBottom },
            theme: 'grid',
            headStyles: {
              fillColor: [241, 245, 249],
              textColor: [15, 23, 42],
              font: this.baseFont as any,
              fontStyle: 'bold',
              fontSize: scale.body - 1,
              cellPadding: 1.8,
            },
            bodyStyles: {
              textColor: [30, 41, 59],
              font: this.baseFont as any,
              fontSize: scale.body - 1,
              cellPadding: 1.6,
            },
            alternateRowStyles: {
              fillColor: [255, 255, 255],
            },
            tableLineColor: [226, 232, 240],
            tableLineWidth: 0.15,
            didDrawCell: (data) => {
              const key = `${data.section}-${data.row.index}-${data.column.index}`;
              const overlay = unicodeOverlays.get(key);
              if (overlay) {
                const pad = 1.6;
                const availW = Math.max(8, data.cell.width - pad * 2);
                const drawW = Math.min(availW, overlay.w);
                const drawH = overlay.h * (drawW / overlay.w);
                this.doc.addImage(overlay.dataUrl, 'PNG', data.cell.x + pad, data.cell.y + pad, drawW, drawH);
              }
            },
          });

          const finalY = (this.doc as any).lastAutoTable?.finalY;
          if (finalY) this.currentY = finalY + 3.5;
        }
        continue;
      }

      // 2. Code Block (paginated safely so long code blocks never clip past footer)
      if (trimmed.startsWith('```')) {
        const codeLines: string[] = [];
        i++;
        while (i < rawLines.length && !rawLines[i].trim().startsWith('```')) {
          codeLines.push(rawLines[i]);
          i++;
        }
        i++; // skip closing ```

        if (this.options.includeCodeBlocks && codeLines.length > 0) {
          const codeText = codeLines.join('\n').replace(/\t/g, '  ');
          this.doc.setFont('courier', 'normal');
          this.doc.setFontSize(scale.body - 1);
          const lineStep = scale.lineH - 0.2;
          const allSplit: string[] = this.doc.splitTextToSize(
            normalizeSafePunctuation(codeText),
            this.contentWidth - 6
          );

          let lineOffset = 0;
          while (lineOffset < allSplit.length) {
            const availH = this.pageHeight - this.marginBottom - this.currentY - 5;
            const maxFitLines = Math.max(1, Math.floor(availH / lineStep));
            if (availH < 12) {
              this.doc.addPage();
              this.currentY = this.options.partnerBadgeScope === 'all-pages' ? 23.5 : this.marginTop;
              continue;
            }
            const chunk = allSplit.slice(lineOffset, lineOffset + maxFitLines);
            const boxH = chunk.length * lineStep + 4;

            this.doc.setFillColor(248, 250, 252);
            this.doc.setDrawColor(226, 232, 240);
            this.doc.setLineWidth(0.2);
            this.doc.roundedRect(this.marginX, this.currentY, this.contentWidth, boxH, 1, 1, 'FD');

            this.doc.setFont('courier', 'normal');
            this.doc.setFontSize(scale.body - 1);
            this.doc.setTextColor(30, 41, 59);
            this.doc.text(chunk, this.marginX + 3, this.currentY + 3.5);
            this.currentY += boxH + 2.0;
            lineOffset += chunk.length;
          }
        }
        continue;
      }

      // 2b. Markdown Images & Diagrams
      const isImageLine = (t: string) =>
        /^__IMG_DIAGRAM_TOKEN_(\d+)__$/.test(t) ||
        /^!\[(.*?)\]\s*\((data:image\/[^;]+;base64,[^)]+|https?:\/\/[^)]+)\)$/i.test(t);

      if (isImageLine(trimmed)) {
        const imgBatch: Array<{ alt: string; src: string }> = [];
        while (i < rawLines.length) {
          const cur = rawLines[i].trim();
          if (cur === '') {
            let nextIdx = i + 1;
            while (nextIdx < rawLines.length && rawLines[nextIdx].trim() === '') nextIdx++;
            if (nextIdx < rawLines.length && isImageLine(rawLines[nextIdx].trim())) {
              i = nextIdx;
              continue;
            }
            break;
          }
          const tMatch = cur.match(/^__IMG_DIAGRAM_TOKEN_(\d+)__$/);
          if (tMatch) {
            const tokenItem = imgTokenMap.get(cur);
            if (tokenItem?.src) imgBatch.push(tokenItem);
            i++;
            continue;
          }
          const dMatch = cur.match(/^!\[(.*?)\]\s*\((data:image\/[^;]+;base64,[^)]+|https?:\/\/[^)]+)\)$/i);
          if (dMatch) {
            imgBatch.push({ alt: dMatch[1] || 'Diagram', src: dMatch[2] });
            i++;
            continue;
          }
          break;
        }

        if (imgBatch.length > 0) {
          this.renderImageGroup(imgBatch);
        }
        continue;
      }

      // 3. Headings
      if (line.startsWith('# ')) {
        const text = this.cleanText(line.slice(2));
        const m = this.measureSmartText(text, {
          maxWidth: this.contentWidth,
          fontSize: scale.h1,
          fontStyle: 'bold',
          lineH: 4.2,
        });
        this.checkBreak(m.heightMm + 3);
        this.currentY += 1.4;
        const h = this.drawSmartText(text, this.marginX, this.currentY, {
          maxWidth: this.contentWidth,
          fontSize: scale.h1,
          fontStyle: 'bold',
          color: [15, 23, 42],
          lineH: 4.2,
        });
        this.currentY += h + 1.6;
        i++;
        continue;
      }

      if (line.startsWith('## ') || line.startsWith('### ')) {
        const headingLevel = line.startsWith('## ') ? 2 : 3;
        const parseShortHeadingBlock = (startIdx: number): {
          title: string;
          sub: string;
          nextIdx: number;
          level: number;
        } | null => {
          const cur = rawLines[startIdx]?.trim() || '';
          const match = cur.match(/^(#{2,3})\s+(.*)$/);
          if (!match) return null;
          const title = this.cleanText(match[2]);
          if (title.length > 42 || needsUnicodeCanvas(title)) return null;
          let k = startIdx + 1;
          while (k < rawLines.length && rawLines[k].trim() === '') k++;
          const nextTrim = k < rawLines.length ? rawLines[k].trim() : '';
          if (/^#{2,3}\s+/.test(nextTrim)) {
            return { title, sub: '', nextIdx: k, level: match[1].length };
          }
          if (
            nextTrim &&
            nextTrim.length <= 48 &&
            !needsUnicodeCanvas(nextTrim) &&
            !nextTrim.startsWith('```') &&
            !nextTrim.startsWith('|') &&
            !/^__IMG_DIAGRAM_TOKEN_/.test(nextTrim) &&
            !nextTrim.startsWith('![')
          ) {
            let after = k + 1;
            while (after < rawLines.length && rawLines[after].trim() === '') after++;
            if (after < rawLines.length && /^#{2,3}\s+/.test(rawLines[after].trim())) {
              return {
                title,
                sub: this.cleanText(nextTrim.replace(/^[-*]\s+/, '')),
                nextIdx: after,
                level: match[1].length,
              };
            }
          }
          return null;
        };

        const blocks: Array<{ title: string; sub: string; level: number }> = [];
        let scan = i;
        while (scan < rawLines.length && blocks.length < 16) {
          const parsed = parseShortHeadingBlock(scan);
          if (!parsed) break;
          blocks.push({ title: parsed.title, sub: parsed.sub, level: parsed.level });
          scan = parsed.nextIdx;
        }
        if (blocks.length >= 1 && scan < rawLines.length) {
          const tailMatch = rawLines[scan].trim().match(/^(#{2,3})\s+(.*)$/);
          if (tailMatch && this.cleanText(tailMatch[2]).length <= 42 && !needsUnicodeCanvas(tailMatch[2])) {
            let k = scan + 1;
            while (k < rawLines.length && rawLines[k].trim() === '') k++;
            const nt = k < rawLines.length ? rawLines[k].trim() : '';
            if (!nt || /^#{1,3}\s+/.test(nt) || nt === '---') {
              blocks.push({ title: this.cleanText(tailMatch[2]), sub: '', level: tailMatch[1].length });
              scan = k;
            } else if (
              nt.length <= 48 &&
              !needsUnicodeCanvas(nt) &&
              !nt.startsWith('```') &&
              !nt.startsWith('|') &&
              !/^__IMG_DIAGRAM_TOKEN_/.test(nt) &&
              !nt.startsWith('![')
            ) {
              let after = k + 1;
              while (after < rawLines.length && rawLines[after].trim() === '') after++;
              const afterT = after < rawLines.length ? rawLines[after].trim() : '';
              if (!afterT || /^#{1,3}\s+/.test(afterT) || afterT === '---') {
                blocks.push({
                  title: this.cleanText(tailMatch[2]),
                  sub: this.cleanText(nt.replace(/^[-*]\s+/, '')),
                  level: tailMatch[1].length,
                });
                scan = after;
              }
            }
          }
        }

        if (blocks.length >= 2) {
          const colGap = 5;
          const colW = (this.contentWidth - colGap) / 2;
          for (let b = 0; b < blocks.length; b += 2) {
            const left = blocks[b];
            const right = blocks[b + 1];
            const measureCard = (blk?: { title: string; sub: string; level: number }) => {
              if (!blk) return { tLines: [] as string[], sLines: [] as string[], h: 0 };
              this.doc.setFont(this.baseFont, 'bold');
              this.doc.setFontSize(blk.level === 2 ? scale.h2 : scale.h3);
              const tLines = this.doc.splitTextToSize(blk.title, colW - 4);
              this.doc.setFont(this.baseFont, 'normal');
              this.doc.setFontSize(scale.body - 0.3);
              const sLines = blk.sub ? this.doc.splitTextToSize(blk.sub, colW - 4) : [];
              const h =
                tLines.length * 3.5 +
                (sLines.length > 0 ? sLines.length * (scale.lineH - 0.1) + 0.8 : 0) +
                2.4;
              return { tLines, sLines, h };
            };
            const mL = measureCard(left);
            const mR = measureCard(right);
            const rowH = Math.max(mL.h, mR.h);
            this.checkBreak(rowH + 1.5);

            [
              { blk: left, m: mL, x: this.marginX },
              ...(right ? [{ blk: right, m: mR, x: this.marginX + colW + colGap }] : []),
            ].forEach(({ blk, m, x }) => {
              this.doc.setFillColor(248, 250, 252);
              this.doc.setDrawColor(226, 232, 240);
              this.doc.setLineWidth(0.18);
              this.doc.roundedRect(x, this.currentY, colW, rowH, 1, 1, 'FD');

              this.doc.setFont(this.baseFont, 'bold');
              this.doc.setFontSize(blk.level === 2 ? scale.h2 : scale.h3);
              this.doc.setTextColor(15, 23, 42);
              this.doc.text(m.tLines, x + 2.2, this.currentY + 3.4);

              if (m.sLines.length > 0) {
                this.doc.setFont(this.baseFont, 'normal');
                this.doc.setFontSize(scale.body - 0.3);
                this.doc.setTextColor(71, 85, 105);
                this.doc.text(m.sLines, x + 2.2, this.currentY + 3.4 + m.tLines.length * 3.5 + 0.6);
              }
            });

            this.currentY += rowH + 1.6;
          }
          i = scan;
          continue;
        }

        if (headingLevel === 2) {
          const text = this.cleanText(line.slice(3));
          const m = this.measureSmartText(text, {
            maxWidth: this.contentWidth,
            fontSize: scale.h2,
            fontStyle: 'bold',
            lineH: 3.7,
          });
          this.checkBreak(m.heightMm + 3);
          this.currentY += 1.2;
          const h = this.drawSmartText(text, this.marginX, this.currentY, {
            maxWidth: this.contentWidth,
            fontSize: scale.h2,
            fontStyle: 'bold',
            color: [15, 23, 42],
            lineH: 3.7,
          });
          this.currentY += h + 1.3;
        } else {
          const text = this.cleanText(line.slice(4));
          const m = this.measureSmartText(text, {
            maxWidth: this.contentWidth,
            fontSize: scale.h3,
            fontStyle: 'bold',
            lineH: 3.4,
          });
          this.checkBreak(m.heightMm + 2.5);
          this.currentY += 1.0;
          const h = this.drawSmartText(text, this.marginX, this.currentY, {
            maxWidth: this.contentWidth,
            fontSize: scale.h3,
            fontStyle: 'bold',
            color: [15, 23, 42],
            lineH: 3.4,
          });
          this.currentY += h + 1.1;
        }
        i++;
        continue;
      }

      // 4. Callout / Blockquote
      if (line.startsWith('>')) {
        const qText = this.cleanText(line.replace(/^>\s*/, ''));
        const m = this.measureSmartText(qText, {
          maxWidth: this.contentWidth - 8,
          fontSize: scale.body - 0.5,
          fontStyle: 'italic',
          lineH: scale.lineH,
        });
        const qBoxH = m.heightMm + 3.5;
        this.checkBreak(qBoxH + 2);

        this.doc.setFillColor(248, 250, 252);
        this.doc.setDrawColor(226, 232, 240);
        this.doc.setLineWidth(0.2);
        this.doc.roundedRect(this.marginX, this.currentY, this.contentWidth, qBoxH, 1, 1, 'FD');

        this.doc.setFillColor(59, 130, 246);
        this.doc.rect(this.marginX, this.currentY, 1.2, qBoxH, 'F');

        this.drawSmartText(qText, this.marginX + 4, this.currentY + 3.2, {
          maxWidth: this.contentWidth - 8,
          fontSize: scale.body - 0.5,
          fontStyle: 'italic',
          color: [71, 85, 105],
          lineH: scale.lineH,
        });
        this.currentY += qBoxH + 2.5;
        i++;
        continue;
      }

      // 5. Horizontal rule
      if (line.trim() === '---' || line.trim() === '***') {
        this.checkBreak(4);
        this.currentY += 1.5;
        this.doc.setDrawColor(226, 232, 240);
        this.doc.setLineWidth(0.2);
        this.doc.line(this.marginX, this.currentY, this.marginX + this.contentWidth, this.currentY);
        this.currentY += 3.2;
        i++;
        continue;
      }

      // 6. Numbered List
      const numMatch = line.trim().match(/^(\d+)\.\s+(.*)/);
      if (numMatch) {
        const shortRun: Array<{ num: string; text: string }> = [];
        let k = i;
        while (k < rawLines.length) {
          const curT = rawLines[k].trim();
          if (curT === '') {
            if (k + 1 < rawLines.length && /^\d+\.\s+/.test(rawLines[k + 1].trim())) {
              k++;
              continue;
            }
            break;
          }
          const m = curT.match(/^(\d+)\.\s+(.*)/);
          if (!m) break;
          const cleanIt = this.cleanText(m[2]);
          if (cleanIt.length > 48 || needsUnicodeCanvas(cleanIt)) break;
          shortRun.push({ num: m[1], text: cleanIt });
          k++;
        }

        if (shortRun.length >= 2) {
          const colGap = 5;
          const colW = (this.contentWidth - colGap) / 2;
          this.doc.setFontSize(scale.body);
          for (let r = 0; r < shortRun.length; r += 2) {
            const left = shortRun[r];
            const right = shortRun[r + 1];
            const lLines = this.doc.splitTextToSize(left.text, colW - 6);
            const rLines = right ? this.doc.splitTextToSize(right.text, colW - 6) : [];
            const rowH = Math.max(lLines.length, rLines.length, 1) * scale.lineH;
            this.checkBreak(rowH + 1.0);

            this.doc.setFont(this.baseFont, 'bold');
            this.doc.setTextColor(37, 99, 235);
            this.doc.text(`${left.num}.`, this.marginX, this.currentY);
            this.doc.setFont(this.baseFont, 'normal');
            this.doc.setTextColor(30, 41, 59);
            this.doc.text(lLines, this.marginX + 5, this.currentY);

            if (right) {
              const rx = this.marginX + colW + colGap;
              this.doc.setFont(this.baseFont, 'bold');
              this.doc.setTextColor(37, 99, 235);
              this.doc.text(`${right.num}.`, rx, this.currentY);
              this.doc.setFont(this.baseFont, 'normal');
              this.doc.setTextColor(30, 41, 59);
              this.doc.text(rLines, rx + 5, this.currentY);
            }
            this.currentY += rowH + 1.0;
          }
          i = k;
          continue;
        }

        const cleanItem = this.cleanText(numMatch[2]);
        const m = this.measureSmartText(cleanItem, {
          maxWidth: this.contentWidth - 6,
          fontSize: scale.body,
          fontStyle: 'normal',
          lineH: scale.lineH,
        });
        this.checkBreak(m.heightMm + 1.0);
        this.doc.setFont(this.baseFont, 'bold');
        this.doc.setFontSize(scale.body);
        this.doc.setTextColor(37, 99, 235);
        this.doc.text(`${numMatch[1]}.`, this.marginX, this.currentY);

        const drawnH = this.drawSmartText(cleanItem, this.marginX + 5, this.currentY, {
          maxWidth: this.contentWidth - 6,
          fontSize: scale.body,
          fontStyle: 'normal',
          color: [30, 41, 59],
          lineH: scale.lineH,
        });
        this.currentY += drawnH + 1.0;
        i++;
        continue;
      }

      // 7. Bullet List
      if (line.trim().startsWith('- ') || line.trim().startsWith('* ') || line.trim().startsWith('• ')) {
        const shortBullets: string[] = [];
        let k = i;
        while (k < rawLines.length) {
          const curT = rawLines[k].trim();
          if (curT === '') {
            if (
              k + 1 < rawLines.length &&
              (rawLines[k + 1].trim().startsWith('- ') ||
                rawLines[k + 1].trim().startsWith('* ') ||
                rawLines[k + 1].trim().startsWith('• '))
            ) {
              k++;
              continue;
            }
            break;
          }
          if (!curT.startsWith('- ') && !curT.startsWith('* ') && !curT.startsWith('• ')) break;
          const cleanB = this.cleanText(curT.replace(/^[-*•]\s+/, ''));
          if (cleanB.length > 48 || needsUnicodeCanvas(cleanB)) break;
          shortBullets.push(cleanB);
          k++;
        }

        if (shortBullets.length >= 2) {
          const colGap = 5;
          const colW = (this.contentWidth - colGap) / 2;
          this.doc.setFont(this.baseFont, 'normal');
          this.doc.setFontSize(scale.body);
          for (let r = 0; r < shortBullets.length; r += 2) {
            const left = shortBullets[r];
            const right = shortBullets[r + 1];
            const lLines = this.doc.splitTextToSize(left, colW - 5);
            const rLines = right ? this.doc.splitTextToSize(right, colW - 5) : [];
            const rowH = Math.max(lLines.length, rLines.length, 1) * scale.lineH;
            this.checkBreak(rowH + 1.0);

            this.doc.setFillColor(37, 99, 235);
            this.doc.circle(this.marginX + 1.5, this.currentY - 0.9, 0.45, 'F');
            this.doc.setTextColor(30, 41, 59);
            this.doc.text(lLines, this.marginX + 4, this.currentY);

            if (right) {
              const rx = this.marginX + colW + colGap;
              this.doc.setFillColor(37, 99, 235);
              this.doc.circle(rx + 1.5, this.currentY - 0.9, 0.45, 'F');
              this.doc.setTextColor(30, 41, 59);
              this.doc.text(rLines, rx + 4, this.currentY);
            }
            this.currentY += rowH + 1.0;
          }
          i = k;
          continue;
        }

        const cleanBullet = this.cleanText(line.trim().replace(/^[-*•]\s+/, ''));
        const m = this.measureSmartText(cleanBullet, {
          maxWidth: this.contentWidth - 5,
          fontSize: scale.body,
          fontStyle: 'normal',
          lineH: scale.lineH,
        });
        this.checkBreak(m.heightMm + 1.0);
        this.doc.setFillColor(37, 99, 235);
        this.doc.circle(this.marginX + 1.5, this.currentY - 0.9, 0.45, 'F');

        const drawnH = this.drawSmartText(cleanBullet, this.marginX + 4, this.currentY, {
          maxWidth: this.contentWidth - 5,
          fontSize: scale.body,
          fontStyle: 'normal',
          color: [30, 41, 59],
          lineH: scale.lineH,
        });
        this.currentY += drawnH + 1.0;
        i++;
        continue;
      }

      // 8. Standard Paragraph
      if (line.trim().length > 0) {
        const tLine = line.trim();
        if (
          (!tLine.startsWith('__IMG_DIAGRAM_TOKEN_') &&
            tLine.length >= 24 &&
            /^[A-Za-z0-9+/=]+$/.test(tLine) &&
            !tLine.includes(' ')) ||
          tLine.startsWith('data:image') ||
          tLine.startsWith('![Diagram:') ||
          (tLine.startsWith('![') && tLine.includes('data:image/'))
        ) {
          i++;
          continue;
        }

        const cleanP = this.cleanText(line);
        if (cleanP) {
          const m = this.measureSmartText(cleanP, {
            maxWidth: this.contentWidth,
            fontSize: scale.body,
            fontStyle: 'normal',
            lineH: scale.lineH,
          });
          this.checkBreak(m.heightMm + 1.4);
          const drawnH = this.drawSmartText(cleanP, this.marginX, this.currentY, {
            maxWidth: this.contentWidth,
            fontSize: scale.body,
            fontStyle: 'normal',
            color: [30, 41, 59],
            lineH: scale.lineH,
          });
          this.currentY += drawnH + scale.gap;
        }
      } else {
        this.currentY += 0.9;
      }

      i++;
    }
  }

  /**
   * Stamp MS Word Shadow border or clean border & headers on every page
   */
  private stampPageDecorations() {
    const totalPages = this.doc.getNumberOfPages();

    for (let p = 1; p <= totalPages; p++) {
      this.doc.setPage(p);

      if (this.options.borderStyle === 'shadow') {
        const bInset = 7;
        const bX = bInset;
        const bY = bInset;
        const bW = this.pageWidth - bInset * 2;
        const bH = this.pageHeight - bInset * 2;
        const shadowThick = 1.0;

        this.doc.setFillColor(15, 23, 42);
        this.doc.rect(bX + bW, bY + shadowThick, shadowThick, bH, 'F');
        this.doc.rect(bX + shadowThick, bY + bH, bW, shadowThick, 'F');

        this.doc.setDrawColor(15, 23, 42);
        this.doc.setLineWidth(0.4);
        this.doc.rect(bX, bY, bW, bH, 'D');
      } else if (this.options.borderStyle === 'clean') {
        const bInset = 7;
        this.doc.setDrawColor(226, 232, 240);
        this.doc.setLineWidth(0.25);
        this.doc.roundedRect(bInset, bInset, this.pageWidth - bInset * 2, this.pageHeight - bInset * 2, 1.2, 1.2, 'D');
      }

      if (this.options.partnerBadgeScope === 'all-pages' && p > 1) {
        try {
          const titleStr = this.cleanText(this.conversation.title || 'Academic Study Notes');
          const truncTitle = titleStr.length > 52 ? `${titleStr.slice(0, 49)}...` : titleStr;
          this.drawSmartText(truncTitle, this.marginX, 14.5, {
            maxWidth: this.contentWidth - 52,
            fontSize: 7.5,
            fontStyle: 'bold',
            color: [71, 85, 105],
            lineH: 3.0,
            font: 'helvetica',
          });

          this.drawCollegeStudyBadge(this.pageWidth - this.marginX - 47, 8.6, true);

          this.doc.setDrawColor(226, 232, 240);
          this.doc.setLineWidth(0.2);
          this.doc.line(this.marginX, 20.8, this.pageWidth - this.marginX, 20.8);
        } catch {}
      }

      try {
        const GState = (this.doc as any).GState;
        if (GState) {
          this.doc.setGState(new GState({ opacity: 0.18 }));
        }

        const centerX = this.pageWidth / 2;
        const centerY = this.pageHeight / 2;

        try {
          const wmWidth = 72;
          const wmHeight = 18;
          this.doc.addImage(
            QWIK_SAVE_BANNER_B64,
            'PNG',
            centerX - wmWidth / 2,
            centerY - wmHeight / 2,
            wmWidth,
            wmHeight
          );
        } catch {
          this.doc.setFont('helvetica', 'bold');
          this.doc.setFontSize(30);
          this.doc.setTextColor(148, 163, 184);
          this.doc.text('Qwik Save', centerX - 28, centerY, { angle: 35 });
        }

        if (GState) {
          this.doc.setGState(new GState({ opacity: 1.0 }));
        }
      } catch {}
    }
  }

  /**
   * Stamp Mandatory Clickable Footer on every single page
   */
  private stampMandatoryFooter() {
    const totalPages = this.doc.getNumberOfPages();

    for (let p = 1; p <= totalPages; p++) {
      this.doc.setPage(p);
      const footY = 274.5;

      this.doc.setDrawColor(226, 232, 240);
      this.doc.setLineWidth(0.2);
      this.doc.line(this.marginX, footY, this.pageWidth - this.marginX, footY);

      const logoX = this.marginX;
      const logoY = 276.5;
      const logoBoxSize = 8.0;

      this.doc.setFillColor(255, 255, 255);
      this.doc.setDrawColor(226, 232, 240);
      this.doc.setLineWidth(0.2);
      this.doc.roundedRect(logoX, logoY, logoBoxSize, logoBoxSize, 0.8, 0.8, 'FD');

      try {
        this.doc.addImage(
          APP_LOGO_BASE64,
          'PNG',
          logoX + 0.6,
          logoY + 0.6,
          logoBoxSize - 1.2,
          logoBoxSize - 1.2
        );
      } catch {}

      if ((this.doc as any).link) {
        (this.doc as any).link(logoX, logoY, logoBoxSize, logoBoxSize, {
          url: APP_CONFIG.appUrl,
        });
      }

      const textX = logoX + logoBoxSize + 2.5;
      const titleStr = 'Qwik Save';
      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(8.2);
      this.doc.setTextColor(15, 23, 42);
      this.doc.textWithLink(titleStr, textX, 280.4, {
        url: APP_CONFIG.appUrl,
      });

      const titleW = this.doc.getTextWidth(titleStr);
      if ((this.doc as any).link) {
        (this.doc as any).link(textX, 276.8, titleW, 4.5, {
          url: APP_CONFIG.appUrl,
        });
      }

      const badgeX = textX + titleW + 1.8;
      const badgeY = 277.6;
      const badgeW = 7.0;
      const badgeH = 3.3;

      this.doc.setFillColor(254, 226, 226);
      this.doc.setDrawColor(252, 165, 165);
      this.doc.setLineWidth(0.18);
      this.doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 0.5, 0.5, 'FD');

      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(5.5);
      this.doc.setTextColor(220, 38, 38);
      this.doc.text('PDF', badgeX + 1.3, badgeY + 2.4);

      const devStr = 'Developer: Priyal Kumar';
      this.doc.setFont('helvetica', 'bold');
      this.doc.setFontSize(7.0);
      this.doc.setTextColor(2, 132, 199);
      this.doc.textWithLink(devStr, textX, 284.4, {
        url: APP_CONFIG.author.linkedinUrl,
      });

      const devW = this.doc.getTextWidth(devStr);
      if ((this.doc as any).link) {
        (this.doc as any).link(textX, 281.5, devW, 3.8, {
          url: APP_CONFIG.author.linkedinUrl,
        });
      }

      if (this.options.includePageNumbers) {
        this.doc.setFont('helvetica', 'bold');
        this.doc.setFontSize(8.0);
        this.doc.setTextColor(71, 85, 105);

        const pageStr = `Page ${p} of ${totalPages}`;
        const pWidth = this.doc.getTextWidth(pageStr);
        this.doc.text(pageStr, this.pageWidth - this.marginX - pWidth, 282.2);
      }
    }
  }

  public generate(): jsPDF {
    this.renderHeader();

    for (const msg of this.conversation.messages) {
      if (msg.role === 'user') {
        this.renderUserBox(msg.content);
      } else {
        this.renderAssistantContent(msg.content);
      }
    }

    this.stampPageDecorations();
    this.stampMandatoryFooter();
    return this.doc;
  }
}

export function downloadConversationPdf(
  conversation: ConversationData,
  options: PdfOptions
): void {
  const generator = new NotesPdfGenerator(conversation, options);
  const doc = generator.generate();

  const cleanTitle = (conversation.title || 'ChatGPT_Notes')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 45);

  const filename = `${cleanTitle}_gpttopdf.pdf`;
  doc.save(filename);
}
