/* Editor page: annotation stage, comments, thumbnails, export. */
(function () {
  const stage = document.getElementById('stage');
  const sctx = stage.getContext('2d');
  const emptyMsg = document.getElementById('empty');

  /* Bumped every release. The background compares it against the manifest
   * version and force-reloads editors running stale code — without this, a
   * long-lived editor tab keeps exporting with an old layout. */
  const EDITOR_VERSION = '1.13.1';

  const state = {
    items: [],
    currentId: null,
    domain: null,          // which domain's session is being viewed
    tool: 'pen',
    color: '#ef4444',
    inProgress: null,      // annotation being drawn
    moving: null,          // annotation being dragged with the select tool
    resizing: null,        // annotation being resized via its corner handle
    selectedId: null,
    undoStack: [],         // snapshots of annotations, reset per item visit
    imageCache: new Map(), // id → {img, url}
    drawRect: { x: 0, y: 0, w: 1, h: 1 },
    busy: false,
  };

  /* -------------------------------------------------- data */

  let loadToken = 0; // guards against interleaved loadItems() calls

  /** Items belonging to the currently viewed domain (session). */
  function filteredItems() {
    return state.items.filter((i) => CFDB.domainOf(i.url) === state.domain);
  }

  function domainsOf(items) {
    const map = new Map();
    for (const i of items) {
      const d = CFDB.domainOf(i.url);
      map.set(d, (map.get(d) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([d]) => d);
  }

  async function loadItems(selectId) {
    const token = ++loadToken;
    state.items = await CFDB.getAll();
    if (token !== loadToken) return; // a newer load superseded this one
    // prune cached object URLs for deleted items
    const ids = new Set(state.items.map((i) => i.id));
    for (const [id, cached] of state.imageCache) {
      if (!ids.has(id)) { URL.revokeObjectURL(cached.url); state.imageCache.delete(id); }
    }

    const domains = domainsOf(state.items);
    if (selectId) {
      const target = state.items.find((i) => i.id === selectId);
      if (target) state.domain = CFDB.domainOf(target.url);
    }
    if (!domains.includes(state.domain)) {
      // Prefer the active tab's domain; fall back to the largest session.
      let preferred = null;
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab) preferred = CFDB.domainOf(tab.url);
      } catch { /* no tab access — fine */ }
      state.domain = domains.includes(preferred) ? preferred : (domains[0] || null);
    }
    renderDomainSelect(domains);
    renderSiteNotes();
    const list = filteredItems();
    if (selectId && list.some((i) => i.id === selectId)) {
      selectItem(selectId);
    } else if (state.currentId && list.some((i) => i.id === state.currentId)) {
      selectItem(state.currentId);
    } else {
      selectItem(list.length ? list[0].id : null);
    }
  }

  function renderDomainSelect(domains) {
    const sel = document.getElementById('domain-select');
    const list = domains || domainsOf(state.items);
    sel.innerHTML = '';
    for (const d of list) {
      const opt = document.createElement('option');
      opt.value = d;
      opt.textContent = d || '(unknown site)';
      sel.appendChild(opt);
    }
    sel.value = state.domain || '';
    sel.disabled = list.length === 0;
    document.getElementById('domain-section').style.display = list.length > 1 ? '' : 'none';
  }

  document.getElementById('domain-select').addEventListener('change', (e) => {
    state.domain = e.target.value;
    state.undoStack = [];
    const list = filteredItems();
    renderSiteNotes();
    selectItem(list.length ? list[0].id : null);
  });

  /* -------------------------------------------------- site notes (per domain) */

  const siteNoteInput = document.getElementById('site-note-input');

  /** Meta records used to hold a single `comment` string — migrate on read. */
  function metaToNotes(meta) {
    if (!meta) return [];
    if (Array.isArray(meta.notes)) return meta.notes;
    if (meta.comment) {
      return [{ id: 'migrated', text: meta.comment, createdAt: meta.updatedAt || new Date().toISOString() }];
    }
    return [];
  }

  async function renderSiteNotes() {
    const meta = state.domain ? await CFDB.getMeta(state.domain) : null;
    document.getElementById('site-note-domain').textContent = state.domain ? `(${state.domain})` : '';
    if (document.activeElement !== siteNoteInput) {
      renderSiteNotesList(metaToNotes(meta));
    }
  }

  function renderSiteNotesList(notes) {
    const list = document.getElementById('site-notes');
    list.innerHTML = '';
    notes.forEach((n, idx) => {
      const li = document.createElement('li');
      const text = document.createElement('div');
      text.className = 'text';
      text.textContent = n.text;
      li.appendChild(text);

      const row = document.createElement('div');
      row.className = 'row';
      const edit = document.createElement('button');
      edit.textContent = 'Edit';
      edit.addEventListener('click', () => editSiteNote(li, n));
      const del = document.createElement('button');
      del.textContent = 'Delete';
      del.addEventListener('click', async () => {
        if (!confirm(`Delete site note ${idx + 1}?`)) return;
        await persistSiteNotes(metaToNotes(state.domain ? await CFDB.getMeta(state.domain) : null)
          .filter((x) => x.id !== n.id));
        await renderSiteNotes();
      });
      row.appendChild(edit);
      row.appendChild(del);
      li.appendChild(row);
      list.appendChild(li);
    });
  }

  function editSiteNote(li, note) {
    const area = document.createElement('textarea');
    area.rows = 3;
    area.value = note.text;
    area.style.cssText = 'width:100%;font:inherit;margin-bottom:4px;';
    const save = document.createElement('button');
    save.textContent = 'Save';
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    li.innerHTML = '';
    li.appendChild(area);
    const row = document.createElement('div');
    row.className = 'row';
    row.appendChild(save);
    row.appendChild(cancel);
    li.appendChild(row);
    area.focus();

    cancel.addEventListener('click', renderSiteNotes);
    save.addEventListener('click', async () => {
      const text = area.value.trim();
      if (!text) return renderSiteNotes();
      note.text = text;
      await persistSiteNotes(metaToNotes(state.domain ? await CFDB.getMeta(state.domain) : null));
      await renderSiteNotes();
    });
  }

  async function persistSiteNotes(notes) {
    if (!state.domain) return;
    await CFDB.putMeta(state.domain, notes);
  }

  document.getElementById('add-site-note').addEventListener('click', async () => {
    const text = siteNoteInput.value.trim();
    if (!text || !state.domain) return;
    const notes = metaToNotes(await CFDB.getMeta(state.domain));
    notes.push({ id: crypto.randomUUID(), text, createdAt: new Date().toISOString() });
    siteNoteInput.value = '';
    await persistSiteNotes(notes);
    await renderSiteNotes();
  });

  function currentItem() {
    return state.items.find((i) => i.id === state.currentId) || null;
  }

  function getImageEntry(item) {
    if (!state.imageCache.has(item.id)) {
      const url = URL.createObjectURL(item.image);
      const img = new Image();
      img.onload = () => render(); // re-render once decoded
      img.src = url;
      state.imageCache.set(item.id, { img, url });
    }
    return state.imageCache.get(item.id);
  }

  async function saveCurrent() {
    const item = currentItem();
    if (item) await CFDB.put(item);
  }

  /* -------------------------------------------------- rendering */

  function resizeStage() {
    const dpr = window.devicePixelRatio || 1;
    const rect = stage.getBoundingClientRect();
    stage.width = Math.max(1, Math.round(rect.width * dpr));
    stage.height = Math.max(1, Math.round(rect.height * dpr));
    render();
  }

  function computeDrawRect(imgW, imgH) {
    const cw = stage.width, ch = stage.height;
    const scale = Math.min(cw / imgW, ch / imgH);
    const w = imgW * scale, h = imgH * scale;
    return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
  }

  function render() {
    const dpr = window.devicePixelRatio || 1;
    sctx.clearRect(0, 0, stage.width, stage.height);
    sctx.fillStyle = '#e5e7eb';
    sctx.fillRect(0, 0, stage.width, stage.height);

    const item = currentItem();
    emptyMsg.style.display = item ? 'none' : 'flex';
    if (!item) return;

    const { img } = getImageEntry(item);
    if (!img.complete || !img.naturalWidth) return; // onload will re-render
    const iw = img.naturalWidth, ih = img.naturalHeight;
    state.drawRect = computeDrawRect(iw, ih);
    sctx.drawImage(img, state.drawRect.x, state.drawRect.y, state.drawRect.w, state.drawRect.h);

    for (const ann of item.annotations) {
      drawAnn(ann);
    }
    if (state.inProgress) drawAnn(state.inProgress);

    if (state.selectedId) {
      const ann = item.annotations.find((a) => a.id === state.selectedId);
      if (ann) {
        const r = state.drawRect;
        const b = CFAnnotation.bounds(ann, r.w, r.h);
        sctx.save();
        sctx.strokeStyle = '#2563eb';
        sctx.lineWidth = 1.5 * dpr;
        sctx.setLineDash([6 * dpr, 4 * dpr]);
        sctx.strokeRect(r.x + b.x * r.w - 4, r.y + b.y * r.h - 4, b.w * r.w + 8, b.h * r.h + 8);
        // resize handle at the bottom-right corner
        const hp = handlePosPx(ann);
        sctx.setLineDash([]);
        sctx.fillStyle = '#2563eb';
        sctx.fillRect(hp.x - 5 * dpr, hp.y - 5 * dpr, 10 * dpr, 10 * dpr);
        sctx.strokeStyle = '#fff';
        sctx.lineWidth = 1.5 * dpr;
        sctx.strokeRect(hp.x - 5 * dpr, hp.y - 5 * dpr, 10 * dpr, 10 * dpr);
        sctx.restore();
      }
    }
  }

  function drawAnn(ann) {
    const r = state.drawRect;
    sctx.save();
    sctx.translate(r.x, r.y);
    CFAnnotation.draw(sctx, ann, r.w, r.h);
    sctx.restore();
  }

  /* -------------------------------------------------- tools / drawing */

  function eventPos(e) {
    const rect = stage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return {
      x: (e.clientX - rect.left) * dpr,
      y: (e.clientY - rect.top) * dpr,
    };
  }

  function toNormalized(p) {
    const r = state.drawRect;
    return {
      x: Math.min(1, Math.max(0, (p.x - r.x) / r.w)),
      y: Math.min(1, Math.max(0, (p.y - r.y) / r.h)),
    };
  }

  function toPixels(p) {
    const r = state.drawRect;
    return { x: r.x + p.x * r.w, y: r.y + p.y * r.h };
  }

  /** Bottom-right resize handle of an annotation, in canvas device px. */
  function handlePosPx(ann) {
    const r = state.drawRect;
    const b = CFAnnotation.bounds(ann, r.w, r.h);
    return { x: r.x + (b.x + b.w) * r.w, y: r.y + (b.y + b.h) * r.h };
  }

  stage.addEventListener('pointerdown', (e) => {
    const item = currentItem();
    if (!item || state.busy || e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    const p = eventPos(e);

    if (state.tool === 'text') {
      e.preventDefault(); // keep mousedown from moving focus away from the input
      const rect = stage.getBoundingClientRect();
      beginTextInput({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      return;
    }

    if (state.tool === 'select') {
      // 1) resize handle of the currently selected annotation?
      if (state.selectedId) {
        const sel = item.annotations.find((a) => a.id === state.selectedId);
        if (sel) {
          const hp = handlePosPx(sel);
          if (Math.hypot(p.x - hp.x, p.y - hp.y) <= 12 * (window.devicePixelRatio || 1)) {
            state.resizing = {
              ann: sel,
              orig: sel.points.map((pt) => ({ ...pt })),
              origFont: sel.fontSize,
              start: toNormalized(p),
              began: false,
            };
            stage.style.cursor = 'nwse-resize';
            return;
          }
        }
      }
      // 2) hit-test topmost (last drawn) first
      const hit = [...item.annotations].reverse()
        .find((a) => CFAnnotation.hitTest(a, p.x - state.drawRect.x, p.y - state.drawRect.y, state.drawRect.w, state.drawRect.h));
      setSelection(hit ? hit.id : null);
      if (hit) {
        state.moving = {
          ann: hit,
          orig: hit.points.map((pt) => ({ ...pt })),
          start: toNormalized(p),
          began: false,
          moved: false,
        };
        stage.style.cursor = 'grabbing';
      }
      return;
    }

    state.undoStack.push(JSON.stringify(item.annotations));
    const start = toNormalized(p);
    state.inProgress = {
      id: crypto.randomUUID(),
      type: state.tool,
      points: [start],
      color: state.tool === 'highlight' ? '#facc15' : state.color,
      width: 4,
    };
    render();
  });

  stage.addEventListener('pointermove', (e) => {
    if (state.resizing) {
      const rv = state.resizing;
      const ann = rv.ann;
      const cur = toNormalized(eventPos(e));
      if (!rv.began) {
        const item = currentItem();
        if (item) state.undoStack.push(JSON.stringify(item.annotations));
        rv.began = true;
      }
      if (ann.type === 'pen') {
        // scale the whole stroke about its bounding-box top-left
        const orig = rv.orig || ann.points;
        const b0 = CFAnnotation.bounds({ type: 'pen', points: orig }, 1, 1);
        const d0 = Math.hypot(rv.start.x - b0.x, rv.start.y - b0.y);
        const d1 = Math.hypot(cur.x - b0.x, cur.y - b0.y);
        const s = d0 > 0.0001 ? Math.min(Math.max(d1 / d0, 0.2), 10) : 1;
        ann.points = rv.orig.map((pt) => ({ x: b0.x + (pt.x - b0.x) * s, y: b0.y + (pt.y - b0.y) * s }));
      } else if (ann.type === 'text') {
        const anchor = rv.orig[0];
        const d0 = Math.hypot(rv.start.x - anchor.x, rv.start.y - anchor.y);
        const d1 = Math.hypot(cur.x - anchor.x, cur.y - anchor.y);
        const s = d0 > 0.0001 ? Math.min(Math.max(d1 / d0, 0.2), 10) : 1;
        ann.fontSize = rv.origFont * s;
      } else {
        // rect / highlight / arrow: opposite corner stays, dragged corner follows
        ann.points[1] = cur;
      }
      render();
      return;
    }
    if (state.moving) {
      const mv = state.moving;
      const cur = toNormalized(eventPos(e));
      const dx = cur.x - mv.start.x;
      const dy = cur.y - mv.start.y;
      if (!mv.began && (Math.abs(dx) > 0.003 || Math.abs(dy) > 0.003)) {
        const item = currentItem();
        if (item) state.undoStack.push(JSON.stringify(item.annotations));
        mv.began = true;
      }
      mv.moved = mv.moved || mv.began;
      mv.ann.points = mv.orig.map((pt) => ({ x: pt.x + dx, y: pt.y + dy }));
      render();
      return;
    }
    if (!state.inProgress) return;
    const p = toNormalized(eventPos(e));
    const ann = state.inProgress;
    if (ann.type === 'pen') {
      ann.points.push(p);
    } else {
      ann.points[1] = p;
    }
    render();
  });

  stage.addEventListener('pointerup', async () => {
    if (state.resizing) {
      const rv = state.resizing;
      state.resizing = null;
      stage.style.cursor = '';
      if (rv.began) await saveCurrent();
      render();
      return;
    }
    if (state.moving) {
      const mv = state.moving;
      state.moving = null;
      stage.style.cursor = '';
      if (mv.began) {
        await saveCurrent(); // moved — persist new position
      } else {
        mv.ann.points = mv.orig; // plain click — restore, no change
      }
      render();
      return;
    }
    const ann = state.inProgress;
    if (!ann) return;
    state.inProgress = null;
    const item = currentItem();
    if (!item) return;
    const tooSmall = ann.type !== 'pen' &&
      Math.abs(ann.points[0].x - ann.points[1].x) < 0.005 &&
      Math.abs(ann.points[0].y - ann.points[1].y) < 0.005;
    if (tooSmall) {
      state.undoStack.pop(); // accidental click
    } else {
      item.annotations.push(ann);
      await saveCurrent();
      if (ann.type !== 'pen') {
        // placing a shape is usually followed by adjusting it — switch to
        // select with the new annotation active so it can be moved/resized
        setTool('select');
        setSelection(ann.id);
      }
    }
    render();
  });

  function setSelection(id) {
    state.selectedId = id;
    document.getElementById('delete-ann').disabled = !id;
    render();
  }

  /** Text tool: show an input box where the user clicked; Enter commits.
   *  Pass `existing` to edit a placed text annotation instead. */
  function beginTextInput(cssPos, existing) {
    const wrap = document.getElementById('stage-wrap');
    const ta = document.createElement('textarea');
    ta.className = 'text-input';
    ta.rows = 2;
    ta.placeholder = 'Type — Enter to place · Shift+Enter for a new line';
    ta.value = existing ? existing.text : '';
    ta.style.left = cssPos.x + 'px';
    ta.style.top = cssPos.y + 'px';
    wrap.appendChild(ta);
    // Focus after the current event so the mousedown default action (focus
    // the clicked canvas) can't immediately steal it back.
    setTimeout(() => { ta.focus(); ta.select(); }, 0);
    let done = false;

    const commit = async () => {
      if (done) return;
      done = true;
      const text = ta.value.trim();
      ta.remove();
      const item = currentItem();
      if (!item) return render();
      if (existing) {
        if (text && text !== existing.text) {
          state.undoStack.push(JSON.stringify(item.annotations));
          existing.text = text;
          await saveCurrent();
        }
        return render();
      }
      if (!text) return render();
      state.undoStack.push(JSON.stringify(item.annotations));
      const ann = {
        id: crypto.randomUUID(),
        type: 'text',
        points: [toNormalized({ x: cssPos.x * (window.devicePixelRatio || 1), y: cssPos.y * (window.devicePixelRatio || 1) })],
        text,
        color: state.color,
        fontSize: 0.032,
      };
      item.annotations.push(ann);
      await saveCurrent();
      setTool('select');
      setSelection(ann.id);
      render();
    };

    ta.addEventListener('keydown', (e) => {
      e.stopPropagation(); // keep tool shortcuts from firing while typing
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { done = true; ta.remove(); }
    });
    ta.addEventListener('blur', commit);
  }

  /** Double-click a placed text annotation to edit it (any tool). */
  stage.addEventListener('dblclick', (e) => {
    const item = currentItem();
    if (!item || state.tool === 'text') return;
    const p = eventPos(e);
    const hit = [...item.annotations].reverse()
      .find((a) => a.type === 'text' &&
        CFAnnotation.hitTest(a, p.x - state.drawRect.x, p.y - state.drawRect.y, state.drawRect.w, state.drawRect.h));
    if (!hit) return;
    const dpr = window.devicePixelRatio || 1;
    beginTextInput({
      x: (state.drawRect.x + hit.points[0].x * state.drawRect.w) / dpr,
      y: (state.drawRect.y + hit.points[0].y * state.drawRect.h) / dpr,
    }, hit);
  });

  async function showHelp() {
    await showModal({
      title: 'Help — what you can do in PageNote',
      bodyHTML:
        '<style>#modal{width:520px}#modal-body td{padding:2px 8px 2px 0;vertical-align:top}#modal-body b{display:inline-block;min-width:120px}</style>' +
        '<p><b>Getting feedback out</b></p>' +
        '<p>1. Capture screenshots with the extension popup (visible area, a region, or the full page).<br>' +
        '2. Annotate each one and write comments on the right — comments are what your AI agent reads.<br>' +
        '3. Add <b>site notes</b> for overall feedback about the whole website.<br>' +
        '4. Export PDF. Each website keeps its own session; switch sites with the Website dropdown.<br>' +
        'Esc closes this window.</p>' +
        '<p><b>Tools</b> (click the toolbar or press the key)</p>' +
        '<p><b>✋ Select (V)</b> click an annotation · drag to move · drag the blue corner to resize · double-click text to edit · Del deletes<br>' +
        '<b>✏️ Pen (P)</b> drag to draw freehand<br>' +
        '<b>➡ Arrow (A)</b> drag from start to tip<br>' +
        '<b>▭ Box (R)</b> drag a rectangle<br>' +
        '<b>🖍 Highlight (H)</b> drag over text<br>' +
        '<b>🔤 Text (T)</b> click, type, Enter places it · Shift+Enter = new line</p>' +
        '<p><b>Handy gestures</b></p>' +
        '<p>· Drawn shapes are selected automatically — move or resize them immediately, no extra click.<br>' +
        '· Hold <b>Space</b> in any tool to grab and move things; release to keep drawing.<br>' +
        '· <b>Ctrl+Z</b> undoes. Everything saves as you go and survives browser restarts.</p>',
      okText: 'Got it',
      cancelText: null, // single button — Esc or click outside also closes
    });
  }

  async function undo() {
    const item = currentItem();
    if (!item || !state.undoStack.length) return;
    item.annotations = JSON.parse(state.undoStack.pop());
    setSelection(null);
    await saveCurrent();
    render();
  }

  async function deleteSelected() {
    const item = currentItem();
    if (!item || !state.selectedId) return;
    item.annotations = item.annotations.filter((a) => a.id !== state.selectedId);
    setSelection(null);
    await saveCurrent();
    render();
  }

  /* -------------------------------------------------- toolbar */

  const TOOL_HINTS = {
    select: 'Click an annotation to select it · drag to move · drag the blue corner to resize · double-click text to edit · Del deletes · Ctrl+Z undoes',
    pen: 'Click and drag to draw · after drawing, hold Space to grab and move things',
    arrow: 'Drag from where the arrow starts to where it should point · it stays selected so you can move or resize it right away',
    rect: 'Drag to draw a box · it stays selected so you can move it or drag its blue corner to resize',
    highlight: 'Drag over the text to highlight · it stays selected so you can move or resize it',
    text: 'Click where the text should go · type · Enter places it · Shift+Enter adds a new line',
  };

  function setTool(tool) {
    state.tool = tool;
    stage.classList.toggle('tool-select', tool === 'select');
    document.querySelectorAll('#toolbar .tool').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    const hint = document.getElementById('hint-bar');
    if (hint) hint.textContent = TOOL_HINTS[tool] || '';
  }

  document.querySelectorAll('#toolbar .tool').forEach((b) => {
    b.addEventListener('click', () => setTool(b.dataset.tool));
  });

  document.getElementById('color').addEventListener('input', (e) => { state.color = e.target.value; });
  document.getElementById('undo').addEventListener('click', undo);
  document.getElementById('delete-ann').addEventListener('click', deleteSelected);
  document.getElementById('help').addEventListener('click', showHelp);

  const KEY_TOOLS = { v: 'select', p: 'pen', a: 'arrow', r: 'rect', h: 'highlight', t: 'text' };
  let savedTool = null; // tool to restore when Space is released

  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return;
    if (!document.getElementById('modal-backdrop').hidden) return; // modal handles its own keys
    if (e.code === 'Space') {
      // temporary select tool: hold Space to move/resize, release to return
      if (state.tool !== 'select') {
        savedTool = state.tool;
        setTool('select');
      }
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedId) { e.preventDefault(); deleteSelected(); return; }
    const tool = KEY_TOOLS[e.key.toLowerCase()];
    if (tool && !e.ctrlKey && !e.metaKey) setTool(tool);
  });

  document.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && savedTool) {
      setTool(savedTool);
      savedTool = null;
    }
  });

  window.addEventListener('blur', () => {
    if (savedTool) { setTool(savedTool); savedTool = null; }
  });

  /* -------------------------------------------------- thumbnails */

  function renderThumbs() {
    const wrap = document.getElementById('thumbs');
    wrap.innerHTML = '';
    const list = filteredItems();
    list.forEach((item, idx) => {
      const div = document.createElement('div');
      div.className = 'thumb' + (item.id === state.currentId ? ' active' : '');
      const img = document.createElement('img');
      img.src = getImageEntry(item).url;
      img.alt = `Screenshot ${idx + 1}`;
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '×';
      del.title = 'Delete screenshot';
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm(`Delete screenshot ${idx + 1}?`)) return;
        await CFDB.del(item.id);
        if (state.currentId === item.id) state.currentId = null;
        await loadItems();
      });
      div.appendChild(img);
      div.appendChild(del);
      div.addEventListener('click', () => selectItem(item.id));
      wrap.appendChild(div);
    });
    const idx = list.findIndex((i) => i.id === state.currentId);
    document.getElementById('item-index').textContent =
      list.length ? `(${idx + 1} of ${list.length})` : '';
  }

  function selectItem(id) {
    state.currentId = id;
    state.undoStack = [];
    setSelection(null);
    renderThumbs();
    renderMeta();
    renderComments();
    render();
  }

  function renderMeta() {
    const item = currentItem();
    document.getElementById('meta-url').textContent = item ? 'URL: ' + item.url : '';
    document.getElementById('meta-title').textContent = item ? 'Title: ' + item.title : '';
    const tech = document.getElementById('meta-tech');
    const errs = document.getElementById('meta-errors');
    errs.innerHTML = '';
    if (item && item.env) {
      const e = item.env;
      tech.textContent = `${e.browser} · ${e.os} · ${e.viewport} @${e.dpr}x` +
        (item.errors && item.errors.length ? ` · ${item.errors.length} page error(s)` : '');
      for (const er of (item.errors || []).slice(0, 5)) {
        const li = document.createElement('li');
        li.textContent = `${er.kind}: ${er.text}${er.count > 1 ? ` (×${er.count})` : ''}`;
        errs.appendChild(li);
      }
    } else {
      tech.textContent = '';
    }
  }

  /* -------------------------------------------------- comments */

  function renderComments() {
    const list = document.getElementById('comments');
    list.innerHTML = '';
    const item = currentItem();
    if (!item) return;
    item.comments.forEach((c, idx) => {
      const li = document.createElement('li');
      const text = document.createElement('div');
      text.className = 'text';
      text.textContent = c.text;
      li.appendChild(text);

      const row = document.createElement('div');
      row.className = 'row';
      const edit = document.createElement('button');
      edit.textContent = 'Edit';
      edit.addEventListener('click', () => editComment(li, c));
      const del = document.createElement('button');
      del.textContent = 'Delete';
      del.addEventListener('click', async () => {
        if (!confirm(`Delete comment ${idx + 1}?`)) return;
        item.comments = item.comments.filter((x) => x.id !== c.id);
        await saveCurrent();
        renderComments();
      });
      row.appendChild(edit);
      row.appendChild(del);
      li.appendChild(row);
      list.appendChild(li);
    });
  }

  function editComment(li, comment) {
    const item = currentItem();
    const area = document.createElement('textarea');
    area.rows = 3;
    area.value = comment.text;
    area.style.cssText = 'width:100%;font:inherit;margin-bottom:4px;';
    const save = document.createElement('button');
    save.textContent = 'Save';
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    li.innerHTML = '';
    li.appendChild(area);
    const row = document.createElement('div');
    row.className = 'row';
    row.appendChild(save);
    row.appendChild(cancel);
    li.appendChild(row);
    area.focus();

    cancel.addEventListener('click', renderComments);
    save.addEventListener('click', async () => {
      comment.text = area.value.trim();
      if (!comment.text) return renderComments();
      await saveCurrent();
      renderComments();
    });
  }

  document.getElementById('add-comment').addEventListener('click', async () => {
    const item = currentItem();
    const input = document.getElementById('comment-input');
    const text = input.value.trim();
    if (!item || !text) return;
    item.comments.push({ id: crypto.randomUUID(), text, createdAt: new Date().toISOString() });
    input.value = '';
    await saveCurrent();
    renderComments();
  });

  /* -------------------------------------------------- modal */

  function showModal({ title, bodyHTML, okText, cancelText }) {
    return new Promise((resolve) => {
      const backdrop = document.getElementById('modal-backdrop');
      document.getElementById('modal-title').textContent = title;
      document.getElementById('modal-body').innerHTML = bodyHTML || '';
      const okBtn = document.getElementById('modal-ok');
      const cancelBtn = document.getElementById('modal-cancel');
      okBtn.textContent = okText || 'OK';
      cancelBtn.textContent = cancelText || 'Cancel';
      cancelBtn.style.display = cancelText ? '' : 'none'; // single-button modals
      backdrop.hidden = false;

      function close(result) {
        backdrop.hidden = true;
        okBtn.onclick = cancelBtn.onclick = null;
        backdrop.onclick = null;
        document.removeEventListener('keydown', onKey, true);
        resolve(result);
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.stopPropagation(); close(false); }
      }

      okBtn.onclick = () => close(true);
      cancelBtn.onclick = () => close(false);
      backdrop.onclick = (e) => { if (e.target === backdrop) close(false); };
      document.addEventListener('keydown', onKey, true);
    });
  }

  /* -------------------------------------------------- export & session */

  async function runExport() {
    if (state.busy) return;
    const sessionItems = filteredItems();
    if (!sessionItems.length) {
      await showModal({
        title: 'Nothing to export',
        bodyHTML: '<p>Capture at least one screenshot first.</p>',
        okText: 'OK',
        cancelText: 'Close',
      });
      return;
    }

    const ok = await showModal({
      title: 'Export PDF',
      bodyHTML:
        '<p>One PDF will be generated for this feedback session.</p>' +
        '<label><input type="checkbox" id="opt-clean"> Include clean (unannotated) originals alongside each annotated screenshot</label>',
      okText: 'Export',
      cancelText: 'Cancel',
    });
    if (!ok) return;
    // The modal body persists after closing, so the checkbox is still readable.
    const wantClean = !!(document.getElementById('opt-clean') || {}).checked;

    state.busy = true;
    try {
      const meta = state.domain ? await CFDB.getMeta(state.domain) : null;
      await CFExport.exportPdf(sessionItems, {
        includeClean: wantClean,
        generalNotes: metaToNotes(meta).map((n) => n.text),
      });
      const clearIt = await showModal({
        title: 'Session exported',
        bodyHTML: `<p>The PDF for <b>${state.domain || 'this site'}</b> has been downloaded. Clear that session?</p>`,
        okText: 'Yes, clear it',
        cancelText: 'No, keep it',
      });
      if (clearIt) {
        for (const item of sessionItems) await CFDB.del(item.id);
        await CFDB.delMeta(state.domain).catch((e) => showErrorBanner('Could not clear the site note: ' + e));
        await loadItems();
      }
    } catch (err) {
      await showModal({
        title: 'Export failed',
        bodyHTML: `<p>${String((err && err.message) || err)}</p>`,
        okText: 'OK',
        cancelText: 'Close',
      });
    } finally {
      state.busy = false;
    }
  }

  document.getElementById('export').addEventListener('click', runExport);

  document.getElementById('new-session').addEventListener('click', async () => {
    const sessionItems = filteredItems();
    if (!sessionItems.length) return;
    const ok = await showModal({
      title: 'Start a new session?',
      bodyHTML: `<p>This deletes all screenshots, annotations, and comments for <b>${state.domain || 'this site'}</b>. Other sites are unaffected.</p>`,
      okText: 'Delete them',
      cancelText: 'Cancel',
    });
    if (!ok) return;
    for (const item of sessionItems) await CFDB.del(item.id);
    await CFDB.delMeta(state.domain).catch((e) => showErrorBanner('Could not clear the site note: ' + e));
    await loadItems();
  });

  /* -------------------------------------------------- background messages */

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;
    if (msg.type === 'cf-select-item') {
      loadItems(msg.id);
      sendResponse({ ok: true, v: EDITOR_VERSION }); // ack so the background knows we got it
      return false;
    }
    if (msg.type === 'cf-export-request') {
      runExport();
      sendResponse({ ok: true, v: EDITOR_VERSION }); // ack so the background knows we got it
      return false;
    }
    if (msg.type === 'cf-session-cleared') loadItems();
    if (msg.type === 'cf-show-error') showErrorBanner(msg.text);
    return false;
  });

  /* -------------------------------------------------- boot */

  window.addEventListener('resize', resizeStage);
  setTool('pen');
  resizeStage();
  loadItems();

  /* Surface unexpected errors in the UI so users can report them verbatim. */
  const banner = document.createElement('div');
  banner.id = 'error-banner';
  banner.style.cssText =
    'position:fixed;left:12px;bottom:12px;max-width:60%;z-index:999;background:#fef2f2;' +
    'border:1px solid #fecaca;color:#991b1b;border-radius:8px;padding:8px 12px;' +
    'font:12px/1.4 system-ui,sans-serif;box-shadow:0 4px 12px rgba(0,0,0,.15);display:none;';
  document.body.appendChild(banner);
  function showErrorBanner(text) {
    banner.textContent = '⚠ ' + text + '  (click to dismiss)';
    banner.style.display = 'block';
    banner.onclick = () => { banner.style.display = 'none'; };
  }
  window.addEventListener('error', (e) => {
    showErrorBanner(`${e.message} — ${(e.filename || '').split('/').pop()}:${e.lineno}`);
  });
  window.addEventListener('unhandledrejection', (e) => {
    showErrorBanner(String((e.reason && e.reason.message) || e.reason));
  });

  // Ask the background worker for anything queued for us (e.g. the
  // screenshot to select, or an export request that opened this tab).
  // We also report our code version; a mismatch means the extension was
  // reloaded while this tab sat open, so we refresh ourselves.
  chrome.runtime.sendMessage({ type: 'cf-editor-ready', v: EDITOR_VERSION }, (resp) => {
    const action = resp || {};
    if (action.type === 'reload') { location.reload(); return; }
    if (action.type === 'select' && action.id) loadItems(action.id);
    if (action.type === 'export') runExport();
  });
})();
