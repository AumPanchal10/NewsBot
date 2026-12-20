import { jsPDF } from 'jspdf';
import { PARAMOUNT_RELEVANCE_DISCLAIMER } from '../shared/industryRelevance';
import type { ExecutiveDiscussionPack } from '../shared/types';

function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizePdfFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const datePart = new Date().toISOString().slice(0, 10);
  return `${slug || 'executive-discussion-pack'}-${datePart}.pdf`;
}

/**
 * Exports an ExecutiveDiscussionPack as a formatted multi-page PDF with
 * selectable text, clickable source URLs, and executive layout.
 * Uses jsPDF Blob download so it works cleanly inside sandboxed iframes
 * without relying on window.open().
 */
export function buildDiscussionPackPdf(pack: ExecutiveDiscussionPack): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 48;
  const marginBottom = 52;
  const contentWidth = pageWidth - marginX * 2;
  const bodyColor: [number, number, number] = [51, 65, 85];
  const headingColor: [number, number, number] = [24, 34, 53];
  const mutedColor: [number, number, number] = [100, 116, 139];
  const accentColor: [number, number, number] = [101, 88, 245];
  const borderColor: [number, number, number] = [229, 234, 242];
  const softBg: [number, number, number] = [248, 250, 252];
  const softAccentBg: [number, number, number] = [245, 244, 255];

  let y = 0;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - marginBottom) {
      doc.addPage();
      y = 48;
    }
  };

  const drawWrappedText = (
    text: string,
    x: number,
    width: number,
    options: {
      fontSize?: number;
      lineHeight?: number;
      color?: [number, number, number];
      bold?: boolean;
      italic?: boolean;
    } = {}
  ): number => {
    const fontSize = options.fontSize ?? 9.5;
    const lineHeight = options.lineHeight ?? fontSize * 1.42;
    doc.setFont('helvetica', options.bold ? 'bold' : options.italic ? 'italic' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(...(options.color ?? bodyColor));
    const lines = doc.splitTextToSize(text || '—', width) as string[];
    for (const line of lines) {
      ensureSpace(lineHeight + 2);
      doc.text(line, x, y);
      y += lineHeight;
    }
    return lines.length * lineHeight;
  };

  const drawSectionHeading = (label: string, subtitle?: string) => {
    ensureSpace(44);
    y += 10;
    doc.setDrawColor(...accentColor);
    doc.setLineWidth(1.5);
    doc.line(marginX, y - 9, marginX + 26, y - 9);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...headingColor);
    doc.text(label, marginX, y + 6);
    y += 20;
    if (subtitle) {
      drawWrappedText(subtitle, marginX, contentWidth, {
        fontSize: 8,
        color: mutedColor,
        italic: true,
      });
      y += 4;
    }
  };

  const drawSourceLink = (publisher: string, rawUrl: string, x: number, width: number) => {
    const safeUrl = safeExternalUrl(rawUrl);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    if (safeUrl) {
      const display = `Source (${publisher}): ${safeUrl}`;
      const lines = doc.splitTextToSize(display, width) as string[];
      for (const line of lines) {
        ensureSpace(12);
        doc.setTextColor(...accentColor);
        doc.textWithLink(line, x, y, { url: safeUrl });
        y += 11;
      }
    } else {
      drawWrappedText(`Source: ${publisher}`, x, width, { fontSize: 8, color: mutedColor });
    }
  };

  // --- Editorial Cover Banner ---
  doc.setFillColor(11, 18, 32);
  doc.rect(0, 0, pageWidth, 128, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(33, 184, 213);
  doc.text('AI INTELLIGENCE DAILY  ·  EXECUTIVE DISCUSSION PACK', marginX, 38);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  doc.setTextColor(255, 255, 255);
  const titleLines = doc.splitTextToSize(pack.title || 'Weekly AI & Media Intelligence', contentWidth) as string[];
  doc.text(titleLines.slice(0, 2), marginX, 64);

  const metaY = titleLines.length > 1 ? 104 : 92;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  const generatedLabel = new Date(pack.generatedAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  doc.text(
    `${pack.sessionDurationLabel}  ·  ${pack.periodLabel}  ·  ${pack.articleCountAnalyzed} articles reviewed  ·  Generated ${generatedLabel}`,
    marginX,
    metaY
  );

  y = 152;

  // --- Executive Summary & Disclaimer Callout ---
  const summaryIntro =
    `Executive briefing prepared for a ${pack.sessionDurationLabel.toLowerCase()} team session covering ` +
    `${pack.topDevelopments.length} verified top ${pack.topDevelopments.length === 1 ? 'development' : 'developments'}, ` +
    `1 dedicated technology deep dive, Media & Entertainment applications, structured discussion questions, and suggested experiments.`;
  const summaryLines = doc.splitTextToSize(summaryIntro, contentWidth - 24) as string[];
  const disclaimerText = `Important: AI-generated interpretation — verify claims against the linked publisher sources. ${PARAMOUNT_RELEVANCE_DISCLAIMER}`;
  const disclaimerLines = doc.splitTextToSize(disclaimerText, contentWidth - 24) as string[];
  const boxHeight = 32 + summaryLines.length * 13 + disclaimerLines.length * 11;

  doc.setFillColor(...softAccentBg);
  doc.setDrawColor(199, 195, 252);
  doc.setLineWidth(0.75);
  doc.roundedRect(marginX, y - 10, contentWidth, boxHeight, 6, 6, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...accentColor);
  doc.text('EXECUTIVE SUMMARY', marginX + 12, y + 6);
  y += 20;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(...headingColor);
  for (const line of summaryLines) {
    doc.text(line, marginX + 12, y);
    y += 13;
  }
  y += 3;
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(8);
  doc.setTextColor(...mutedColor);
  for (const line of disclaimerLines) {
    doc.text(line, marginX + 12, y);
    y += 11;
  }
  y += 14;

  // --- Section 1: Top Verified Developments ---
  drawSectionHeading(
    `1. Top Developments (${pack.topDevelopments.length} Verified)`,
    'Key stories synthesized from verified publisher sources.'
  );

  pack.topDevelopments.forEach((dev, idx) => {
    const headlineLines = doc.splitTextToSize(`${idx + 1}. ${dev.headline}`, contentWidth - 22) as string[];
    const whyLines = doc.splitTextToSize(`Why it matters: ${dev.whyItMatters}`, contentWidth - 22) as string[];
    const estimatedHeight = 28 + headlineLines.length * 13 + whyLines.length * 12.5 + 16;
    ensureSpace(estimatedHeight);

    const cardTop = y - 8;
    doc.setFillColor(...softBg);
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.75);
    // Reserve card background height dynamically after measuring
    const urlText = safeExternalUrl(dev.articleUrl)
      ? `Source (${dev.publisher}): ${safeExternalUrl(dev.articleUrl)}`
      : `Source: ${dev.publisher}`;
    const urlLines = doc.splitTextToSize(urlText, contentWidth - 22) as string[];
    const actualHeight = 20 + headlineLines.length * 13 + whyLines.length * 12.5 + urlLines.length * 11 + 8;

    doc.roundedRect(marginX, cardTop, contentWidth, actualHeight, 5, 5, 'FD');

    y += 6;
    drawWrappedText(`${idx + 1}. ${dev.headline}`, marginX + 11, contentWidth - 22, {
      fontSize: 10,
      lineHeight: 13,
      color: headingColor,
      bold: true,
    });
    y += 3;
    drawWrappedText(`Why it matters: ${dev.whyItMatters}`, marginX + 11, contentWidth - 22, {
      fontSize: 9,
      lineHeight: 12.5,
      color: bodyColor,
    });
    y += 3;
    drawSourceLink(dev.publisher, dev.articleUrl, marginX + 11, contentWidth - 22);
    y = cardTop + actualHeight + 10;
  });

  // --- Section 2: Technology Deep Dive ---
  drawSectionHeading('2. Technology Deep Dive');
  ensureSpace(120);
  const ddCardTop = y - 8;
  const ddHeadlineLines = doc.splitTextToSize(pack.technologyDeepDive.headline, contentWidth - 22) as string[];
  const ddHowLines = doc.splitTextToSize(pack.technologyDeepDive.howItWorks, contentWidth - 22) as string[];
  const ddLimLines = doc.splitTextToSize(
    pack.technologyDeepDive.limitationsAndMaturity,
    contentWidth - 22
  ) as string[];
  const ddUrlText = safeExternalUrl(pack.technologyDeepDive.articleUrl)
    ? `Source (${pack.technologyDeepDive.publisher}): ${safeExternalUrl(pack.technologyDeepDive.articleUrl)}`
    : `Source: ${pack.technologyDeepDive.publisher}`;
  const ddUrlLines = doc.splitTextToSize(ddUrlText, contentWidth - 22) as string[];
  const ddHeight =
    54 + ddHeadlineLines.length * 13 + ddHowLines.length * 12.5 + ddLimLines.length * 12.5 + ddUrlLines.length * 11;

  doc.setFillColor(...softBg);
  doc.setDrawColor(...borderColor);
  doc.setLineWidth(0.75);
  doc.roundedRect(marginX, ddCardTop, contentWidth, ddHeight, 5, 5, 'FD');

  y += 6;
  drawWrappedText(pack.technologyDeepDive.headline, marginX + 11, contentWidth - 22, {
    fontSize: 10.5,
    lineHeight: 13,
    color: headingColor,
    bold: true,
  });
  y += 4;
  drawWrappedText('HOW IT WORKS', marginX + 11, contentWidth - 22, {
    fontSize: 7.5,
    lineHeight: 10,
    color: accentColor,
    bold: true,
  });
  drawWrappedText(pack.technologyDeepDive.howItWorks, marginX + 11, contentWidth - 22, {
    fontSize: 9,
    lineHeight: 12.5,
    color: bodyColor,
  });
  y += 4;
  drawWrappedText('CURRENT LIMITATIONS & MATURITY', marginX + 11, contentWidth - 22, {
    fontSize: 7.5,
    lineHeight: 10,
    color: accentColor,
    bold: true,
  });
  drawWrappedText(pack.technologyDeepDive.limitationsAndMaturity, marginX + 11, contentWidth - 22, {
    fontSize: 9,
    lineHeight: 12.5,
    color: bodyColor,
  });
  y += 4;
  drawSourceLink(
    pack.technologyDeepDive.publisher,
    pack.technologyDeepDive.articleUrl,
    marginX + 11,
    contentWidth - 22
  );
  y = ddCardTop + ddHeight + 10;

  // --- Section 3: M&E Application Assessment ---
  drawSectionHeading(
    '3. Media & Entertainment Application Assessment',
    PARAMOUNT_RELEVANCE_DISCLAIMER
  );

  const meRows: Array<{ label: string; value: string }> = [
    { label: 'Production', value: pack.mediaApplications.production },
    { label: 'Streaming', value: pack.mediaApplications.streaming },
    { label: 'Advertising', value: pack.mediaApplications.advertising },
    { label: 'Localization', value: pack.mediaApplications.localization },
  ];
  const labelColWidth = 96;
  const valColWidth = contentWidth - labelColWidth - 22;

  for (const row of meRows) {
    const valLines = doc.splitTextToSize(row.value || '—', valColWidth) as string[];
    const rowH = Math.max(24, valLines.length * 12.5 + 12);
    ensureSpace(rowH + 4);
    const rowTop = y - 8;
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.6);
    doc.rect(marginX, rowTop, contentWidth, rowH, 'S');
    doc.setFillColor(...softBg);
    doc.rect(marginX, rowTop, labelColWidth, rowH, 'F');
    doc.line(marginX + labelColWidth, rowTop, marginX + labelColWidth, rowTop + rowH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...headingColor);
    doc.text(row.label, marginX + 10, rowTop + 15);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...bodyColor);
    let ry = rowTop + 15;
    for (const line of valLines) {
      doc.text(line, marginX + labelColWidth + 11, ry);
      ry += 12.5;
    }
    y = rowTop + rowH + 8;
  }

  // Opportunities & Risks bullets
  ensureSpace(64);
  y += 4;
  drawWrappedText('Potential Opportunities', marginX, contentWidth, {
    fontSize: 9.5,
    color: [33, 166, 122],
    bold: true,
  });
  for (const item of pack.mediaApplications.opportunities) {
    drawWrappedText(`•  ${item}`, marginX + 8, contentWidth - 8, {
      fontSize: 9,
      lineHeight: 12.5,
      color: bodyColor,
    });
  }
  y += 6;
  drawWrappedText('Risks to Watch', marginX, contentWidth, {
    fontSize: 9.5,
    color: [220, 85, 85],
    bold: true,
  });
  for (const item of pack.mediaApplications.risks) {
    drawWrappedText(`•  ${item}`, marginX + 8, contentWidth - 8, {
      fontSize: 9,
      lineHeight: 12.5,
      color: bodyColor,
    });
  }
  y += 6;

  // --- Section 4: Discussion Questions ---
  drawSectionHeading('4. Discussion Questions');
  const qItems = [
    { label: 'Workflow Implementation', text: pack.discussionQuestions.workflowImplementation },
    { label: 'Technical & Commercial Barriers', text: pack.discussionQuestions.barriers },
    { label: 'Experiment Idea', text: pack.discussionQuestions.experimentIdea },
  ];
  for (const q of qItems) {
    const qLines = doc.splitTextToSize(q.text || '—', contentWidth - 20) as string[];
    const qH = 26 + qLines.length * 12.5;
    ensureSpace(qH + 8);
    const qTop = y - 8;
    doc.setFillColor(...softBg);
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.75);
    doc.roundedRect(marginX, qTop, contentWidth, qH, 4, 4, 'FD');

    y += 5;
    drawWrappedText(q.label.toUpperCase(), marginX + 10, contentWidth - 20, {
      fontSize: 7.5,
      lineHeight: 10,
      color: accentColor,
      bold: true,
    });
    drawWrappedText(q.text, marginX + 10, contentWidth - 20, {
      fontSize: 9.2,
      lineHeight: 12.5,
      color: headingColor,
    });
    y = qTop + qH + 9;
  }

  // --- Section 5: Suggested Experiments & Next Steps ---
  drawSectionHeading('5. Suggested Experiments & Next Steps');
  const nextItems = [
    { label: 'Research Task', text: pack.suggestedNextSteps.researchTask },
    { label: 'Prototype Opportunity', text: pack.suggestedNextSteps.prototypeOpportunity },
    { label: 'Follow-Up Topic', text: pack.suggestedNextSteps.followUpTopic },
  ];
  for (const item of nextItems) {
    ensureSpace(34);
    drawWrappedText(item.label, marginX, contentWidth, {
      fontSize: 9,
      color: accentColor,
      bold: true,
    });
    drawWrappedText(item.text, marginX + 8, contentWidth - 8, {
      fontSize: 9,
      lineHeight: 12.5,
      color: bodyColor,
    });
    y += 4;
  }

  // --- Section 6: Consolidated Verified Sources ---
  const uniqueSources: Array<{ headline: string; publisher: string; url: string }> = [];
  const seenUrls = new Set<string>();
  const addSource = (headline: string, publisher: string, url: string) => {
    const key = (url || `${publisher}:${headline}`).toLowerCase();
    if (seenUrls.has(key)) return;
    seenUrls.add(key);
    uniqueSources.push({ headline, publisher, url });
  };
  for (const dev of pack.topDevelopments) {
    addSource(dev.headline, dev.publisher, dev.articleUrl);
  }
  addSource(
    pack.technologyDeepDive.headline,
    pack.technologyDeepDive.publisher,
    pack.technologyDeepDive.articleUrl
  );

  drawSectionHeading(
    `6. Supporting Article Links (${uniqueSources.length})`,
    'Original publisher references included for verification and internal sharing.'
  );
  uniqueSources.forEach((src, idx) => {
    ensureSpace(28);
    drawWrappedText(`${idx + 1}. ${src.headline}`, marginX, contentWidth, {
      fontSize: 9,
      lineHeight: 12,
      color: headingColor,
      bold: true,
    });
    drawSourceLink(src.publisher, src.url, marginX + 12, contentWidth - 12);
    y += 4;
  });

  // --- Page Footers ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...borderColor);
    doc.setLineWidth(0.5);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...mutedColor);
    doc.text(
      `AI Intelligence Daily  ·  Executive Discussion Pack  ·  AI-generated interpretation`,
      marginX,
      pageHeight - 23
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 23, { align: 'right' });
  }

  return doc;
}

export function exportDiscussionPackPdf(pack: ExecutiveDiscussionPack): string {
  const doc = buildDiscussionPackPdf(pack);
  const filename = sanitizePdfFilename(pack.title);
  doc.save(filename);
  return filename;
}
