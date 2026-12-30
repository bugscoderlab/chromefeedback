/* PDF export: summary page + one section per screenshot.
 * Tall screenshots are sliced across multiple A4 pages (Chrome print-style),
 * never shrunk below readable size. URL/title footer on every page. */
(function () {
  const PAGE_W = 210, PAGE_H = 297, MARGIN = 12, CONTENT_W = PAGE_W - 2 * MARGIN;
  const FOOTER_RESERVE = 16; // mm reserved at the bottom of every page
  const MAX_IMG_W = 2480;    // px cap for embedded images (~300dpi at A4 width)

  function blobToImage(blob) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode screenshot')); };
      img.src = url;
    });
  }

  /** Render an item's image (with or without annotations) onto a canvas. */
  async function renderCanvas(item, withAnnotations, maxW) {
    const img = await blobToImage(item.image);
    const scale = Math.min(1, (maxW || MAX_IMG_W) / img.naturalWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (withAnnotations) {
      for (const ann of item.annotations || []) {
        window.CFAnnotation.draw(ctx, ann, canvas.width, canvas.height);
      }
    }
    return canvas;
  }

  function toJpeg(canvas) {
    return canvas.toDataURL('image/jpeg', 0.92);
  }

  function footerText(meta) {
    if (!meta || meta.summary) return '# Website Feedback Report';
    const parts = [];
    if (meta.url) parts.push(`<${meta.url}>`);
    if (meta.title) parts.push(meta.title);
    return parts.join(' — ');
  }

  /**
   * Build and download the PDF.
   * @param items session items from CFDB.getAll()
   * @param opts  { includeClean: boolean }
   * @returns the filename used
   */
  async function exportPdf(items, opts) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageMeta = [{ summary: true }]; // page 1
    let y = MARGIN;

    const addPage = (meta) => {
      doc.addPage();
      pageMeta.push(meta || {});
      y = MARGIN;
    };

    /* ---------------- summary page ---------------- */

    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    doc.text('# Website Feedback Report', MARGIN, y + 4);
    doc.setFont(undefined, 'normal');
    doc.setFontSize(10);
    doc.setTextColor(110);
    doc.text(`Generated ${new Date().toLocaleString()}   ·   ${items.length} screenshot(s)`, MARGIN, y + 11);
    y += 18;
    doc.setTextColor(0);

    if (opts && opts.generalNote) {
      doc.setFont(undefined, 'bold');
      doc.setFontSize(11);
      doc.text('## Site note', MARGIN, y);
      doc.setFont(undefined, 'normal');
      doc.setFontSize(10);
      doc.setTextColor(80);
      const noteLines = doc.splitTextToSize(opts.generalNote, CONTENT_W);
      doc.text(noteLines, MARGIN, y + 5, { lineHeightFactor: 1.45 });
      doc.setTextColor(0);
      y += noteLines.length * 4.6 + 8;
    }

    items.forEach((item, i) => {
      if (y > PAGE_H - MARGIN - FOOTER_RESERVE - 14) addPage({ summary: true });
      doc.setFontSize(10);
      doc.setFont(undefined, 'bold');
      doc.text(`${i + 1}. ${truncate(item.title || '(no title)', 70)}`, MARGIN, y);
      doc.setFont(undefined, 'normal');
      doc.setFontSize(8);
      doc.setTextColor(110);
      const urlLines = doc.splitTextToSize(`   <${item.url || ''}>`, CONTENT_W - 6);
      doc.text(urlLines, MARGIN + 4, y + 4);
      doc.text(`   Captured ${new Date(item.createdAt).toLocaleString()}   ·   ${(item.comments || []).length} comment(s)`, MARGIN + 4, y + 4 + urlLines.length * 4);
      doc.setTextColor(0);
      y += 6 + urlLines.length * 4 + 5;
    });

    /* ---------------- screenshot sections ---------------- */

    /** Vertical space a comments block will occupy (0 if none). */
    function measureComments(item) {
      const comments = item.comments || [];
      if (!comments.length) return 0;
      let lines = 0;
      comments.forEach((c) => { lines += doc.splitTextToSize(c.text, CONTENT_W - 8).length; });
      return 10 + lines * 4.6 + 2;
    }

    /** Vertical space the technical-details block will occupy (0 if none). */
    function measureTechnical(item) {
      const hasErrors = item.errors && item.errors.length;
      if (!item.env && !hasErrors) return 0;
      let envLines = 0;
      if (item.env) {
        const e = item.env;
        envLines = doc.splitTextToSize([
          `- Browser: ${e.browser}`, `- OS: ${e.os}`, `- Viewport: ${e.viewport} @${e.dpr}x`,
          `- Language: ${e.language}`, `- Captured: ${new Date(e.capturedAt).toLocaleString()}`,
        ].join('\n'), CONTENT_W).length;
      }
      let errLines = 0;
      if (hasErrors) {
        const lines = [];
        item.errors.slice(0, 8).forEach((er) => lines.push(`[${er.kind}] ${er.text}`));
        errLines = doc.splitTextToSize(lines.join('\n'), CONTENT_W).length;
      }
      return 8 + envLines * 4.6 + (errLines ? 6 + errLines * 4.2 : 0);
    }

    /** Draw a screenshot scaled to fit this page, leaving `reserve` mm at
     *  the bottom for its comments/technical block (one shot, one page). */
    function addImagePages(canvas, meta, reserve) {
      const availH = PAGE_H - y - FOOTER_RESERVE - 4 - (reserve || 0);
      const hAtFull = (canvas.height * CONTENT_W) / canvas.width;
      const scale = Math.min(1, availH / hAtFull);
      const w = CONTENT_W * scale;
      const h = hAtFull * scale;
      if (h <= 0 || w <= 0) return;
      doc.addImage(toJpeg(canvas), 'JPEG', MARGIN + (CONTENT_W - w) / 2, y, w, h);
      y += h + 4;
    }

    function addComments(item) {
      const comments = item.comments || [];
      if (!comments.length) return;
      const lines = [];
      comments.forEach((c, i) => {
        const wrapped = doc.splitTextToSize(c.text, CONTENT_W - 8);
        wrapped.forEach((line, j) => lines.push(j === 0 ? `${i + 1}. ${line}` : `   ${line}`));
      });
      const blockH = 10 + lines.length * 4.6;
      if (y + blockH > PAGE_H - MARGIN - FOOTER_RESERVE) addPage(pageMeta[pageMeta.length - 1]);
      doc.setFont(undefined, 'bold');
      doc.setFontSize(11);
      doc.text('### Comments', MARGIN, y + 5);
      doc.setFont(undefined, 'normal');
      doc.setFontSize(10);
      doc.text(lines, MARGIN, y + 10, { lineHeightFactor: 1.45 });
      y += blockH + 2;
    }

    function addTechnical(item) {
      const hasErrors = item.errors && item.errors.length;
      if (!item.env && !hasErrors) return;
      doc.setFontSize(9);
      const envBullets = item.env ? [
        `- Browser: ${item.env.browser}`,
        `- OS: ${item.env.os}`,
        `- Viewport: ${item.env.viewport} @${item.env.dpr}x`,
        `- Language: ${item.env.language}`,
        `- Captured: ${new Date(item.env.capturedAt).toLocaleString()}`,
      ] : [];
      const errLines = [];
      if (hasErrors) {
        item.errors.slice(0, 8).forEach((er, i) => {
          errLines.push(`${i + 1}. [${er.kind}] ${er.text}${er.count > 1 ? ` (×${er.count})` : ''}`);
        });
      }
      const envWrapped = envBullets.length ? doc.splitTextToSize(envBullets.join('\n'), CONTENT_W) : [];
      const errWrapped = errLines.length ? doc.splitTextToSize(errLines.join('\n'), CONTENT_W) : [];
      const needed = 10 + envWrapped.length * 4.6 + (errWrapped.length ? 8 + errWrapped.length * 4.2 : 0);
      if (y + needed > PAGE_H - MARGIN - FOOTER_RESERVE) addPage(pageMeta[pageMeta.length - 1]);
      let cy = y + 5;
      doc.setFont(undefined, 'bold');
      doc.text('### Technical details', MARGIN, cy);
      doc.setFont(undefined, 'normal');
      doc.setTextColor(90);
      if (envWrapped.length) {
        doc.text(envWrapped, MARGIN, cy + 4, { lineHeightFactor: 1.45 });
        cy += envWrapped.length * 4.6 + 3;
      }
      if (errWrapped.length) {
        doc.setTextColor(190, 40, 40);
        doc.text(errWrapped, MARGIN, cy + 4, { lineHeightFactor: 1.4 });
        cy += errWrapped.length * 4.2 + 4;
        doc.setTextColor(0);
      }
      y = cy;
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const meta = { url: item.url, title: item.title };

      addPage(meta);
      doc.setFont(undefined, 'bold');
      doc.setFontSize(13);
      doc.text(`## Screenshot ${i + 1} of ${items.length}${item.title ? ': ' + truncate(item.title, 60) : ''}`, MARGIN, y + 2);
      doc.setFont(undefined, 'normal');
      y += 8;

      const annotated = await renderCanvas(item, true);
      addImagePages(annotated, meta, measureComments(item) + measureTechnical(item));
      addComments(item);
      addTechnical(item);

      if (opts && opts.includeClean) {
        addPage(meta);
        doc.setFontSize(11);
        doc.setFont(undefined, 'italic');
        doc.text(`## Screenshot ${i + 1} — clean original (no annotations)`, MARGIN, y + 2);
        doc.setFont(undefined, 'normal');
        y += 7;
        const clean = await renderCanvas(item, false);
        addImagePages(clean, meta);
      }
    }

    /* ---------------- footers on every page ---------------- */

    const total = doc.getNumberOfPages();
    for (let p = 1; p <= total; p++) {
      doc.setPage(p);
      doc.setFontSize(8);
      doc.setTextColor(140);
      const text = doc.splitTextToSize(footerText(pageMeta[p - 1]), CONTENT_W - 30);
      doc.text(text, MARGIN, PAGE_H - 8);
      doc.text(`Page ${p} / ${total}`, PAGE_W - MARGIN, PAGE_H - 8, { align: 'right' });
      doc.setTextColor(0);
    }

    const stamp = new Date()
      .toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
    const filename = `pagenote-${stamp}.pdf`;
    doc.save(filename);
    return filename;
  }

  function truncate(s, n) {
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  window.CFExport = { exportPdf };
})();
