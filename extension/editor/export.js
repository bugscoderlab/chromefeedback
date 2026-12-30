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
    if (!meta || meta.summary) return 'Website Feedback Report';
    const parts = [];
    if (meta.title) parts.push(meta.title);
    if (meta.url) parts.push(meta.url);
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
    doc.text('Website Feedback Report', MARGIN, y + 4);
    doc.setFont(undefined, 'normal');
    doc.setFontSize(10);
    doc.setTextColor(110);
    doc.text(`Generated ${new Date().toLocaleString()}   ·   ${items.length} screenshot(s)`, MARGIN, y + 11);
    y += 18;
    doc.setTextColor(0);

    if (opts && opts.generalNote) {
      doc.setFont(undefined, 'bold');
      doc.text('Site note:', MARGIN, y);
      doc.setFont(undefined, 'normal');
      doc.setTextColor(80);
      const noteLines = doc.splitTextToSize(opts.generalNote, CONTENT_W - 22);
      doc.text(noteLines, MARGIN + 21, y);
      doc.setTextColor(0);
      y += noteLines.length * 4.6 + 6;
    }

    items.forEach((item, i) => {
      if (y > PAGE_H - MARGIN - FOOTER_RESERVE - 14) addPage({ summary: true });
      doc.setFontSize(11);
      doc.setFont(undefined, 'bold');
      doc.text(`#${i + 1}  ${truncate(item.title || '(no title)', 70)}`, MARGIN, y);
      doc.setFont(undefined, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(110);
      const urlLines = doc.splitTextToSize(item.url || '', CONTENT_W - 6);
      doc.text(urlLines, MARGIN + 6, y + 4.5);
      doc.text(`Captured ${new Date(item.createdAt).toLocaleString()}   ·   ${(item.comments || []).length} comment(s)`, MARGIN + 6, y + 4.5 + urlLines.length * 4);
      doc.setTextColor(0);
      y += 6 + urlLines.length * 4 + 5;
    });

    /* ---------------- screenshot sections ---------------- */

    const maxImgH = PAGE_H - 2 * MARGIN - FOOTER_RESERVE;

    /** Draw a (possibly tall) canvas across as many pages as needed. */
    function addImagePages(canvas, meta) {
      const imgHmm = (canvas.height * CONTENT_W) / canvas.width;
      const fits = imgHmm <= maxImgH;

      if (fits) {
        if (y + imgHmm > PAGE_H - MARGIN - FOOTER_RESERVE) addPage(meta);
        doc.addImage(toJpeg(canvas), 'JPEG', MARGIN, y, CONTENT_W, imgHmm);
        y += imgHmm + 4;
        return;
      }

      const slices = Math.ceil(imgHmm / maxImgH);
      const sliceHmm = imgHmm / slices;
      const slicePx = canvas.height / slices;
      for (let k = 0; k < slices; k++) {
        if (k === 0) {
          if (y + sliceHmm > PAGE_H - MARGIN - FOOTER_RESERVE) addPage(meta);
        } else {
          addPage(meta);
        }
        const tmp = document.createElement('canvas');
        tmp.width = canvas.width;
        tmp.height = Math.ceil(slicePx);
        tmp.getContext('2d').drawImage(
          canvas, 0, Math.round(k * slicePx), canvas.width, Math.ceil(slicePx),
          0, 0, canvas.width, Math.ceil(slicePx)
        );
        doc.addImage(toJpeg(tmp), 'JPEG', MARGIN, y, CONTENT_W, sliceHmm);
        y += sliceHmm;
      }
    }

    function addComments(item) {
      const comments = item.comments || [];
      if (!comments.length) return;
      const lines = [];
      comments.forEach((c, i) => {
        const wrapped = doc.splitTextToSize(c.text, CONTENT_W - 8);
        wrapped.forEach((line, j) => lines.push(j === 0 ? `${i + 1}.  ${line}` : `    ${line}`));
      });
      const blockH = 8 + lines.length * 4.6;
      if (y + blockH > PAGE_H - MARGIN - FOOTER_RESERVE) addPage(pageMeta[pageMeta.length - 1]);
      doc.setFont(undefined, 'bold');
      doc.setFontSize(11);
      doc.text('Comments', MARGIN, y + 5);
      doc.setFont(undefined, 'normal');
      doc.setFontSize(10);
      doc.text(lines, MARGIN, y + 10, { lineHeightFactor: 1.45 });
      y += blockH + 2;
    }

    function addTechnical(item) {
      const hasErrors = item.errors && item.errors.length;
      if (!item.env && !hasErrors) return;
      if (y + 16 > PAGE_H - MARGIN - FOOTER_RESERVE) addPage(pageMeta[pageMeta.length - 1]);
      doc.setFontSize(8);
      doc.setTextColor(140);
      if (item.env) {
        const e = item.env;
        doc.text(doc.splitTextToSize(
          `Technical details: ${e.browser} · ${e.os} · viewport ${e.viewport} @${e.dpr}x · ${e.language} · ${new Date(e.capturedAt).toLocaleString()}`,
          CONTENT_W), MARGIN, y + 4);
        y += 6;
      }
      if (hasErrors) {
        doc.setTextColor(190, 40, 40);
        const lines = [];
        item.errors.slice(0, 8).forEach((er, i) => lines.push(`${i + 1}. [${er.kind}] ${er.text}`));
        const wrapped = doc.splitTextToSize(lines.join('\n'), CONTENT_W);
        doc.text(wrapped, MARGIN, y + 4);
        y += wrapped.length * 3.6 + 4;
        doc.setTextColor(0);
      }
    }

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const meta = { url: item.url, title: item.title };

      addPage(meta);
      doc.setFont(undefined, 'bold');
      doc.setFontSize(13);
      doc.text(`Screenshot ${i + 1} of ${items.length}`, MARGIN, y + 2);
      doc.setFont(undefined, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(110);
      doc.text(truncate(item.title || '', 80), MARGIN, y + 7);
      doc.setTextColor(0);
      y += 11;

      const annotated = await renderCanvas(item, true);
      addImagePages(annotated, meta);
      addComments(item);
      addTechnical(item);

      if (opts && opts.includeClean) {
        addPage(meta);
        doc.setFontSize(11);
        doc.setFont(undefined, 'italic');
        doc.text(`Screenshot ${i + 1} — clean original (no annotations)`, MARGIN, y + 2);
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
