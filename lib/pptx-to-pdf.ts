import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { COLLEGE_STUDY_LOGO_B64 } from './college-study-logo-b64';
import { APP_CONFIG } from './config';

export interface PptxSlideData {
  slideNumber: number;
  title: string;
  bullets: Array<{ level: number; text: string }>;
  tables: string[][][];
  notes: string;
  images: Array<{ name: string; dataUrl: string; format: 'PNG' | 'JPEG' }>;
}

function getLocalText(el: Element): string {
  const texts: string[] = [];
  const tNodes = el.getElementsByTagNameNS('*', 't');
  for (let i = 0; i < tNodes.length; i++) {
    const val = tNodes[i].textContent || '';
    if (val) texts.push(val);
  }
  return texts.join('').replace(/\s+/g, ' ').trim();
}

export async function parsePptxFile(file: File): Promise<PptxSlideData[]> {
  const nameLower = file.name.toLowerCase();
  if (nameLower.endsWith('.ppt') && !nameLower.endsWith('.pptx')) {
    throw new Error(
      'Legacy binary .ppt format is not supported in browser. Please open in PowerPoint or Google Slides and Save/Download as .pptx first.'
    );
  }

  const zip = await JSZip.loadAsync(await file.arrayBuffer());

  // Collect ordered slide paths
  let slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml/i)?.[1] || '0', 10);
      return na - nb;
    });

  if (slidePaths.length === 0) {
    throw new Error('No readable slides found inside this PowerPoint file.');
  }

  const parser = new DOMParser();
  const slides: PptxSlideData[] = [];

  for (let idx = 0; idx < slidePaths.length; idx++) {
    const slidePath = slidePaths[idx];
    const slideNum = idx + 1;
    const xmlStr = await zip.files[slidePath].async('string');
    const doc = parser.parseFromString(xmlStr, 'application/xml');

    let title = '';
    const bullets: Array<{ level: number; text: string }> = [];
    const tables: string[][][] = [];

    // Extract shapes (title & body text)
    const shapes = doc.getElementsByTagNameNS('*', 'sp');
    for (let s = 0; s < shapes.length; s++) {
      const sp = shapes[s];
      const ph = sp.getElementsByTagNameNS('*', 'ph')[0];
      const phType = ph?.getAttribute('type') || '';

      const paras = sp.getElementsByTagNameNS('*', 'p');
      for (let p = 0; p < paras.length; p++) {
        const para = paras[p];
        const lineText = getLocalText(para);
        if (!lineText) continue;

        const pPr = para.getElementsByTagNameNS('*', 'pPr')[0];
        const lvl = parseInt(pPr?.getAttribute('lvl') || '0', 10) || 0;

        if ((phType === 'title' || phType === 'ctrTitle') && !title) {
          title = lineText;
        } else if (phType === 'sldNum') {
          continue;
        } else if (!title && p === 0 && s === 0 && lineText.length <= 110) {
          title = lineText;
        } else {
          bullets.push({ level: lvl, text: lineText });
        }
      }
    }

    // Extract tables
    const tblEls = doc.getElementsByTagNameNS('*', 'tbl');
    for (let t = 0; t < tblEls.length; t++) {
      const rows: string[][] = [];
      const trs = tblEls[t].getElementsByTagNameNS('*', 'tr');
      for (let r = 0; r < trs.length; r++) {
        const rowCells: string[] = [];
        const tcs = trs[r].getElementsByTagNameNS('*', 'tc');
        for (let c = 0; c < tcs.length; c++) {
          rowCells.push(getLocalText(tcs[c]));
        }
        if (rowCells.some((c) => c.length > 0)) rows.push(rowCells);
      }
      if (rows.length > 0) tables.push(rows);
    }

    // Extract embedded images & speaker notes from slide rels
    const images: PptxSlideData['images'] = [];
    let notes = '';
    const relsPath = slidePath.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
    const relsFile = zip.files[relsPath];
    if (relsFile) {
      const relsStr = await relsFile.async('string');
      const relsDoc = parser.parseFromString(relsStr, 'application/xml');
      const rels = relsDoc.getElementsByTagName('Relationship');
      for (let r = 0; r < rels.length; r++) {
        const relType = rels[r].getAttribute('Type') || '';
        const target = rels[r].getAttribute('Target') || '';
        const resolved = target.replace(/^\.\.\//, 'ppt/').replace(/^ppt\/ppt\//, 'ppt/');

        if (relType.includes('/image') && zip.files[resolved]) {
          const ext = resolved.split('.').pop()?.toLowerCase() || '';
          if (['png', 'jpg', 'jpeg'].includes(ext)) {
            const b64 = await zip.files[resolved].async('base64');
            const format: 'PNG' | 'JPEG' = ext === 'png' ? 'PNG' : 'JPEG';
            const mime = format === 'PNG' ? 'image/png' : 'image/jpeg';
            images.push({
              name: resolved.split('/').pop() || `slide_${slideNum}_img_${images.length + 1}.${ext}`,
              dataUrl: `data:${mime};base64,${b64}`,
              format,
            });
          }
        } else if (relType.includes('/notesSlide') && zip.files[resolved]) {
          const notesStr = await zip.files[resolved].async('string');
          const notesDoc = parser.parseFromString(notesStr, 'application/xml');
          const nParas = notesDoc.getElementsByTagNameNS('*', 'p');
          const noteLines: string[] = [];
          for (let np = 0; np < nParas.length; np++) {
            const txt = getLocalText(nParas[np]);
            if (txt && !/^\d+$/.test(txt)) noteLines.push(txt);
          }
          notes = noteLines.join('\n').trim();
        }
      }
    }

    slides.push({
      slideNumber: slideNum,
      title: title || `Slide ${slideNum}`,
      bullets,
      tables,
      notes,
      images,
    });
  }

  return slides;
}

export interface PptxPdfOptions {
  layout: 'slides-landscape' | 'handout-portrait';
  includeNotes: boolean;
  deckTitle: string;
}

export function generatePptxPdfBlob(
  slides: PptxSlideData[],
  options: PptxPdfOptions
): Blob {
  const isLandscape = options.layout === 'slides-landscape';
  const doc = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentW = pageW - marginX * 2;

  const stampSlideChrome = (slideNum: number, totalSlides: number) => {
    // Border
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(7, 7, pageW - 14, pageH - 14, 1.5, 1.5, 'D');

    // College Study crisp header badge on top right
    try {
      const bW = 46;
      const bH = 10.5;
      const bX = pageW - marginX - bW;
      const bY = 9;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(bX, bY, bW, bH, 1.2, 1.2, 'FD');
      doc.addImage(COLLEGE_STUDY_LOGO_B64, 'JPEG', bX + 1.4, bY + 1.3, 7.8, 7.8);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(15, 23, 42);
      doc.text('College Study', bX + 10.8, bY + 4.8);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.4);
      doc.setTextColor(71, 85, 105);
      doc.text('Your Study Hub', bX + 10.8, bY + 8.3);
      if ((doc as any).link) {
        (doc as any).link(bX, bY, bW, bH, { url: APP_CONFIG.partner.url });
      }
    } catch {}

    // Bottom footer
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageH - 14, pageW - marginX, pageH - 14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(37, 99, 235);
    doc.textWithLink('Qwik Save • Save in One Click', marginX, pageH - 9.5, {
      url: APP_CONFIG.appUrl,
    });
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    const pgLabel = `Slide ${slideNum} of ${totalSlides}`;
    doc.text(pgLabel, pageW - marginX - doc.getTextWidth(pgLabel), pageH - 9.5);
  };

  if (isLandscape) {
    slides.forEach((slide, idx) => {
      if (idx > 0) doc.addPage();
      let y = 14;

      // Slide title bar
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.setTextColor(15, 23, 42);
      const titleLines = doc.splitTextToSize(`${slide.slideNumber}. ${slide.title}`, contentW - 52);
      doc.text(titleLines, marginX, y + 3);
      y += titleLines.length * 5.8 + 4;

      doc.setDrawColor(37, 99, 235);
      doc.setLineWidth(0.5);
      doc.line(marginX, y, marginX + 26, y);
      y += 5;

      const hasImages = slide.images.length > 0;
      const textColW = hasImages ? contentW * 0.58 : contentW;

      // Body bullets
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(30, 41, 59);
      for (const b of slide.bullets) {
        if (y > pageH - 28) break;
        const indent = Math.min(b.level, 3) * 5;
        doc.setFillColor(37, 99, 235);
        doc.circle(marginX + indent + 1.5, y - 1, 0.7, 'F');
        const lines = doc.splitTextToSize(b.text, textColW - indent - 6);
        doc.text(lines, marginX + indent + 4.5, y);
        y += lines.length * 4.5 + 2.2;
      }

      // Tables
      for (const tbl of slide.tables) {
        if (y > pageH - 30) break;
        doc.setFontSize(8.5);
        for (const row of tbl) {
          if (y > pageH - 24) break;
          doc.text(row.join('  |  ').slice(0, 110), marginX + 2, y);
          y += 4.2;
        }
        y += 2;
      }

      // Embedded slide images on right column
      if (hasImages) {
        let imgY = 26;
        const imgX = marginX + textColW + 6;
        const imgMaxW = contentW - textColW - 6;
        for (const img of slide.images.slice(0, 2)) {
          if (imgY > pageH - 35) break;
          try {
            const props = doc.getImageProperties(img.dataUrl);
            const aspect = props.width && props.height ? props.width / props.height : 1.4;
            let w = imgMaxW;
            let h = w / aspect;
            if (h > 65) {
              h = 65;
              w = h * aspect;
            }
            doc.addImage(img.dataUrl, img.format, imgX, imgY, w, h);
            imgY += h + 4;
          } catch {}
        }
      }

      // Speaker notes
      if (options.includeNotes && slide.notes && y < pageH - 26) {
        const noteY = Math.max(y + 2, pageH - 34);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(marginX, noteY, contentW, 14, 1, 1, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(71, 85, 105);
        const nLines = doc.splitTextToSize(`Notes: ${slide.notes}`, contentW - 6).slice(0, 3);
        doc.text(nLines, marginX + 3, noteY + 4.5);
      }

      stampSlideChrome(slide.slideNumber, slides.length);
    });
  } else {
    // Compact Portrait Handout Mode: fits multiple slides cleanly per A4 page
    let y = 24;
    const headerTitle = options.deckTitle || 'Presentation Study Handout';
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(15, 23, 42);
    doc.text(doc.splitTextToSize(headerTitle, contentW - 50), marginX, 15);
    y = 24;

    const colGap = 6;
    const halfW = (contentW - colGap) / 2;

    for (const slide of slides) {
      if (y > pageH - 36) {
        doc.addPage();
        y = 23;
      }

      // Slide header pill
      doc.setFillColor(239, 246, 255);
      doc.setDrawColor(191, 219, 254);
      doc.roundedRect(marginX, y, contentW, 7, 1, 1, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(29, 78, 216);
      doc.text(`Slide ${slide.slideNumber}: ${slide.title}`.slice(0, 95), marginX + 3, y + 4.8);
      y += 10;

      // Two-column compact flow for short bullets!
      const allShort =
        slide.bullets.length >= 2 &&
        slide.bullets.every((b) => b.text.length <= 52);

      if (allShort) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(30, 41, 59);
        for (let i = 0; i < slide.bullets.length; i += 2) {
          const left = slide.bullets[i];
          const right = slide.bullets[i + 1];
          const lLines = doc.splitTextToSize(`• ${left.text}`, halfW - 2);
          const rLines = right ? doc.splitTextToSize(`• ${right.text}`, halfW - 2) : [];
          const rowH = Math.max(lLines.length, rLines.length) * 3.5 + 1.2;
          if (y + rowH > pageH - 22) {
            doc.addPage();
            y = 23;
          }
          doc.text(lLines, marginX + 1, y);
          if (right) doc.text(rLines, marginX + halfW + colGap + 1, y);
          y += rowH;
        }
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.8);
        doc.setTextColor(30, 41, 59);
        for (const b of slide.bullets) {
          const lines = doc.splitTextToSize(`• ${b.text}`, contentW - 6);
          const h = lines.length * 3.6 + 1.2;
          if (y + h > pageH - 22) {
            doc.addPage();
            y = 23;
          }
          doc.text(lines, marginX + 3, y);
          y += h;
        }
      }

      if (slide.images.length > 0) {
        if (y + 38 > pageH - 22) {
          doc.addPage();
          y = 23;
        }
        let imgX = marginX;
        for (const img of slide.images.slice(0, 2)) {
          try {
            const props = doc.getImageProperties(img.dataUrl);
            const aspect = props.width && props.height ? props.width / props.height : 1.4;
            const h = 34;
            const w = Math.min(halfW - 2, h * aspect);
            doc.addImage(img.dataUrl, img.format, imgX, y, w, h);
            imgX += w + 4;
          } catch {}
        }
        y += 37;
      }

      if (options.includeNotes && slide.notes) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        const nLines = doc.splitTextToSize(`Notes: ${slide.notes}`, contentW - 4);
        if (y + nLines.length * 3.4 > pageH - 22) {
          doc.addPage();
          y = 23;
        }
        doc.text(nLines, marginX + 2, y);
        y += nLines.length * 3.4 + 2;
      }

      y += 3;
    }

    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      stampSlideChrome(p, total);
    }
  }

  return doc.output('blob');
}
