/* Shared annotation drawing + hit testing.
 * Annotation points are normalized (0..1) relative to the image.
 * Loaded by both the editor stage and the PDF exporter. */
(function () {
  function px(ann, w, h) {
    return ann.points.map((p) => ({ x: p.x * w, y: p.y * h }));
  }

  /** Estimated pixel bounding box of a text annotation on a w×h image. */
  function textBoxPx(ann, w, h) {
    const p = px(ann, w, h)[0];
    const fontPx = Math.max(8, (ann.fontSize || 0.032) * w);
    const lines = String(ann.text || '').split('\n');
    let maxLen = 1;
    for (const line of lines) if (line.length > maxLen) maxLen = line.length;
    const tw = maxLen * fontPx * 0.55;
    const th = Math.max(lines.length, 1) * fontPx * 1.25;
    return { x: p.x, y: p.y, w: tw, h: th };
  }

  function draw(ctx, ann, w, h) {
    const pts = px(ann, w, h);
    ctx.save();
    ctx.strokeStyle = ann.color;
    ctx.fillStyle = ann.color;
    ctx.lineWidth = ann.width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    switch (ann.type) {
      case 'pen': {
        if (pts.length < 2) {
          ctx.beginPath();
          ctx.arc(pts[0].x, pts[0].y, ann.width / 2, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
        ctx.stroke();
        break;
      }
      case 'rect': {
        if (pts.length < 2) break;
        const [a, b] = pts;
        ctx.strokeRect(
          Math.min(a.x, b.x), Math.min(a.y, b.y),
          Math.abs(b.x - a.x), Math.abs(b.y - a.y)
        );
        break;
      }
      case 'highlight': {
        if (pts.length < 2) break;
        const [a, b] = pts;
        ctx.globalAlpha = 0.35;
        ctx.fillRect(
          Math.min(a.x, b.x), Math.min(a.y, b.y),
          Math.abs(b.x - a.x), Math.abs(b.y - a.y)
        );
        break;
      }
      case 'arrow': {
        if (pts.length < 2) break;
        const [a, b] = pts;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        // arrowhead at the tip
        const angle = Math.atan2(b.y - a.y, b.x - a.x);
        const size = Math.max(12, ann.width * 3.5);
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - size * Math.cos(angle - Math.PI / 6), b.y - size * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(b.x - size * Math.cos(angle + Math.PI / 6), b.y - size * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'text': {
        const p = pts[0];
        const fontPx = Math.max(8, (ann.fontSize || 0.032) * w);
        ctx.font = `${fontPx}px system-ui, sans-serif`;
        ctx.textBaseline = 'top';
        String(ann.text || '').split('\n').forEach((line, i) => {
          ctx.fillText(line, p.x, p.y + i * fontPx * 1.2);
        });
        break;
      }
    }
    ctx.restore();
  }

  function bounds(ann, w, h) {
    if (ann.type === 'text') {
      const b = textBoxPx(ann, w || 1000, h || 1000);
      return { x: ann.points[0].x, y: ann.points[0].y, w: b.w / (w || 1000), h: b.h / (h || 1000) };
    }
    // Loop, not Math.min(...xs): dense pen strokes have thousands of points
    // and the spread form overflows the call stack.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of ann.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function distToSegment(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  }

  /** Distance-based hit test in pixel space. `w`/`h` are the drawn image size. */
  function hitTest(ann, x, y, w, h) {
    const tol = 10 + ann.width / 2;
    const pts = px(ann, w, h);
    const p = { x, y };

    switch (ann.type) {
      case 'pen':
        for (let i = 0; i < pts.length - 1; i++) {
          if (distToSegment(p, pts[i], pts[i + 1]) <= tol) return true;
        }
        return false;
      case 'arrow':
        return distToSegment(p, pts[0], pts[1]) <= tol;
      case 'rect': {
        const [a, b] = pts;
        const rx = Math.min(a.x, b.x), ry = Math.min(a.y, b.y);
        const rw = Math.abs(b.x - a.x), rh = Math.abs(b.y - a.y);
        const inside = x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
        if (!inside) return false;
        const nearBorder =
          x - rx <= tol || rx + rw - x <= tol || y - ry <= tol || ry + rh - y <= tol;
        return nearBorder;
      }
      case 'highlight': {
        const [a, b] = pts;
        const rx = Math.min(a.x, b.x), ry = Math.min(a.y, b.y);
        const rw = Math.abs(b.x - a.x), rh = Math.abs(b.y - a.y);
        return x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
      }
      case 'text': {
        const b = textBoxPx(ann, w, h);
        return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
      }
      default:
        return false;
    }
  }

  window.CFAnnotation = { draw, hitTest, bounds };
})();
