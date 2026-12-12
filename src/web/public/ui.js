(function () {
  const JIGGICON_SET = new Set([
    'airplane', 'anchor', 'balloon', 'beach', 'bed', 'bell', 'bone', 'book', 'bookmark', 'bot',
    'briefcase', 'broom', 'bug', 'building', 'calculator', 'calendar', 'camera', 'campfire', 'cart',
    'clock', 'confetti', 'cube', 'diamond', 'door', 'download', 'drop', 'dumbbell', 'earth', 'emoji',
    'emoji-laugh', 'eraser', 'eye', 'fan', 'feather', 'flash', 'flashlight', 'folder', 'food', 'gas',
    'ghost', 'gift', 'glasses', 'globe', 'handshake', 'headphones', 'headset', 'heart', 'home',
    'ice-cream', 'key', 'laptop', 'lasso', 'leaf', 'lightbulb', 'lock', 'magnet', 'mail', 'map',
    'megaphone', 'message', 'money', 'music-note-2', 'palette', 'parachute', 'phone', 'pin',
    'puzzle-piece', 'receipt', 'rocket', 'sailboat', 'saved', 'scooter', 'send', 'star',
    'toggle-left', 'trophy', 'umbrella', 'upload', 'weather-moon', 'windmill'
  ]);

  const UTILITY_SVGS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>',
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88"/><path d="M14.47 14.48 20 20"/><path d="M8.12 8.12 12 12"/>',
    play: '<polygon points="6 4 20 12 6 20 6 4"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14h10l1-14"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/>',
    activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49"/><path d="M7.76 16.24a6 6 0 0 1 0-8.49"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M4.93 19.07a10 10 0 0 1 0-14.14"/>',
    reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'
  };

  function isSoundEnabled() {
    return localStorage.getItem('dc_jigg_sound') === 'true';
  }

  function setSoundEnabled(enabled) {
    localStorage.setItem('dc_jigg_sound', enabled ? 'true' : 'false');
    document.querySelectorAll('jigg-icon').forEach(el => {
      if (enabled) el.setAttribute('sound', '');
      else el.removeAttribute('sound');
    });
  }

  function icon(name, opts = {}) {
    const size = opts.size || 16;
    const variant = opts.variant || 'outline';
    const animate = opts.animate || 'hover';
    if (JIGGICON_SET.has(name)) {
      const soundAttr = isSoundEnabled() ? ' sound volume="0.35"' : '';
      return `<jigg-icon name="${name}" variant="${variant}" size="${size}" animate="${animate}"${soundAttr}></jigg-icon>`;
    }
    const paths = UTILITY_SVGS[name] || UTILITY_SVGS.fileText;
    return `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  }

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function highlightText(text, query) {
    const safe = esc(text);
    const q = (query || '').trim();
    if (!q) return safe;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return safe.replace(new RegExp(`(${escaped})`, 'gi'), '<mark class="tr-hit">$1</mark>');
    } catch {
      return safe;
    }
  }

  // ---- Custom Checkbox HTML Helper ----
  function checkboxHtml({ id = '', label = '', description = '', checked = false, dataAttr = '' } = {}) {
    return `
      <label class="ccheck" ${dataAttr}>
        <input type="checkbox" ${id ? `id="${esc(id)}"` : ''} class="ccheck-input" ${checked ? 'checked' : ''} />
        <span class="ccheck-box" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
        </span>
        <span class="ccheck-body">
          <span class="ccheck-label">${esc(label)}</span>
          ${description ? `<span class="ccheck-desc">${esc(description)}</span>` : ''}
        </span>
      </label>
    `;
  }

  // ---- Custom Dropdown (upgrades native <select class="select">) ----
  let activeDropdownClose = null;

  function closeOpenDropdown() {
    if (activeDropdownClose) {
      activeDropdownClose();
      activeDropdownClose = null;
    }
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.cselect')) closeOpenDropdown();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeOpenDropdown();
  });

  function enhanceSelect(selectEl) {
    if (!selectEl || selectEl.tagName !== 'SELECT') return;

    // If already wrapped, remove previous custom UI and rebuild cleanly
    if (selectEl.nextElementSibling?.classList.contains('cselect')) {
      selectEl.nextElementSibling.remove();
    }

    selectEl.classList.add('cselect-native');

    const wrap = document.createElement('div');
    wrap.className = 'cselect';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'cselect-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    const labelSpan = document.createElement('span');
    labelSpan.className = 'cselect-value';

    const chev = document.createElement('span');
    chev.className = 'cselect-chevron';
    chev.innerHTML = icon('chevronDown', { size: 15 });

    trigger.append(labelSpan, chev);

    const menu = document.createElement('div');
    menu.className = 'cselect-menu hidden';
    menu.setAttribute('role', 'listbox');

    wrap.append(trigger, menu);
    selectEl.insertAdjacentElement('afterend', wrap);

    function syncLabel() {
      const opt = selectEl.options[selectEl.selectedIndex];
      labelSpan.textContent = opt ? opt.textContent : 'Select...';
      menu.querySelectorAll('.cselect-option').forEach(btn => {
        const isSelected = btn.dataset.value === selectEl.value;
        btn.classList.toggle('selected', isSelected);
        btn.setAttribute('aria-selected', String(isSelected));
      });
    }

    function buildMenu() {
      menu.innerHTML = '';
      for (const opt of selectEl.options) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'cselect-option' + (opt.value === selectEl.value ? ' selected' : '');
        item.dataset.value = opt.value;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(opt.value === selectEl.value));
        if (opt.disabled) item.disabled = true;
        item.innerHTML = `<span class="cselect-opt-text">${esc(opt.textContent)}</span><span class="cselect-opt-check">${icon('check', { size: 14 })}</span>`;
        item.onclick = () => {
          selectEl.value = opt.value;
          syncLabel();
          close();
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        };
        menu.appendChild(item);
      }
      syncLabel();
    }

    function open() {
      closeOpenDropdown();
      buildMenu();
      menu.classList.remove('hidden');
      wrap.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
      activeDropdownClose = close;
      const sel = menu.querySelector('.cselect-option.selected');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
    }

    function close() {
      menu.classList.add('hidden');
      wrap.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
      if (activeDropdownClose === close) activeDropdownClose = null;
    }

    trigger.onclick = (e) => {
      e.stopPropagation();
      if (wrap.classList.contains('open')) close();
      else open();
    };

    trigger.onkeydown = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
        menu.querySelector('.cselect-option:not(:disabled)')?.focus();
      }
    };

    menu.onkeydown = (e) => {
      const items = [...menu.querySelectorAll('.cselect-option:not(:disabled)')];
      const idx = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(idx + 1) % items.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length]?.focus();
      } else if (e.key === 'Escape') {
        close();
        trigger.focus();
      }
    };

    buildMenu();
    selectEl._syncCustomSelect = buildMenu;
  }

  function enhanceSelects(root = document) {
    root.querySelectorAll('select.select').forEach(enhanceSelect);
  }

  // ---- Interactive Monochrome Call Knowledge Graph ----
  function mountKnowledgeGraph(container, graphData, options = {}) {
    const rawNodes = graphData?.nodes || [];
    const rawEdges = graphData?.edges || [];
    const onOpenRecording = options.onOpenRecording || (() => {});
    const compact = Boolean(options.compact);

    if (rawNodes.length === 0) {
      container.innerHTML = `<div class="empty-state">${icon('globe', { size: 28 })}<div>No knowledge graph entities yet</div><div class="muted" style="font-size:12px">Record calls with AI analysis or add bookmarks to build the graph.</div></div>`;
      return;
    }

    const typeOrder = ['call', 'speaker', 'topic', 'decision', 'bookmark'];
    const typeMeta = {
      call: { label: 'Calls', shape: 'rect', radius: 13 },
      speaker: { label: 'Speakers', shape: 'circle', radius: 11 },
      topic: { label: 'Topics', shape: 'pill', radius: 10 },
      decision: { label: 'Decisions', shape: 'diamond', radius: 10 },
      bookmark: { label: 'Bookmarks', shape: 'square', radius: 9 }
    };

    const availableTypes = typeOrder.filter(t => rawNodes.some(n => n.type === t));
    let activeFilter = 'all';
    let selectedNodeId = rawNodes[0]?.id || null;
    let hoveredNodeId = null;

    const width = compact ? 860 : 1040;
    const height = compact ? 440 : 580;
    const cx = width / 2;
    const cy = height / 2;

    // Sector-based initial placement by node type so categories stay visually grouped
    const pos = new Map();
    const byType = new Map();
    for (const n of rawNodes) {
      if (!byType.has(n.type)) byType.set(n.type, []);
      byType.get(n.type).push(n);
    }

    const sectorConfig = {
      call: { rx: compact ? 0 : 145, ry: compact ? 0 : 90, a0: -Math.PI / 2, span: Math.PI * 2 },
      speaker: { rx: compact ? 270 : 390, ry: compact ? 145 : 210, a0: -Math.PI * 0.85, span: Math.PI * 0.5 },
      topic: { rx: compact ? 310 : 410, ry: compact ? 155 : 220, a0: -Math.PI * 0.28, span: Math.PI * 0.56 },
      decision: { rx: compact ? 290 : 395, ry: compact ? 160 : 225, a0: Math.PI * 0.36, span: Math.PI * 0.42 },
      bookmark: { rx: compact ? 285 : 390, ry: compact ? 155 : 220, a0: Math.PI * 0.86, span: Math.PI * 0.44 }
    };

    for (const [type, list] of byType) {
      const cfg = sectorConfig[type] || { rx: 320, ry: 180, a0: 0, span: Math.PI * 2 };
      list.forEach((node, idx) => {
        if (list.length === 1 && cfg.rx === 0) {
          pos.set(node.id, { x: cx, y: cy });
          return;
        }
        const t = list.length === 1 ? 0.5 : idx / (cfg.span >= Math.PI * 1.9 ? list.length : Math.max(1, list.length - 1));
        const angle = cfg.a0 + t * cfg.span;
        pos.set(node.id, {
          x: cx + Math.cos(angle) * cfg.rx,
          y: cy + Math.sin(angle) * cfg.ry
        });
      });
    }

    // Box-aware collision resolution so node shapes and 22-char labels NEVER overlap
    const boxW = 162;
    const boxH = 60;
    for (let iter = 0; iter < 90; iter++) {
      for (let i = 0; i < rawNodes.length; i++) {
        for (let j = i + 1; j < rawNodes.length; j++) {
          const a = pos.get(rawNodes[i].id);
          const b = pos.get(rawNodes[j].id);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const ox = boxW - Math.abs(dx);
          const oy = boxH - Math.abs(dy);
          if (ox > 0 && oy > 0) {
            if (ox < oy) {
              const push = (ox / 2 + 1) * (dx >= 0 ? 1 : -1);
              a.x -= push;
              b.x += push;
            } else {
              const push = (oy / 2 + 1) * (dy >= 0 ? 1 : -1);
              a.y -= push;
              b.y += push;
            }
          }
        }
      }
      for (const n of rawNodes) {
        const p = pos.get(n.id);
        p.x = Math.max(88, Math.min(width - 88, p.x));
        p.y = Math.max(36, Math.min(height - 46, p.y));
      }
    }

    const adj = new Map();
    for (const n of rawNodes) adj.set(n.id, new Set());
    for (const e of rawEdges) {
      adj.get(e.source)?.add(e.target);
      adj.get(e.target)?.add(e.source);
    }

    container.innerHTML = `
      <div class="kg-toolbar">
        <div class="tag-row" data-kg-filters>
          <button type="button" class="filter-btn active" data-kg-type="all">All (${rawNodes.length})</button>
          ${availableTypes.map(t => `<button type="button" class="filter-btn" data-kg-type="${t}"><span class="kg-shape-dot shape-${typeMeta[t].shape}"></span>${typeMeta[t].label} (${byType.get(t).length})</button>`).join('')}
        </div>
        <span class="muted mono" style="font-size:11px">Drag nodes · Click to inspect</span>
      </div>
      <div class="kg-layout">
        <div class="kg-stage">
          <svg viewBox="0 0 ${width} ${height}" class="kg-svg" data-kg-svg></svg>
        </div>
        <div class="kg-inspector" data-kg-inspector></div>
      </div>
    `;

    const svgEl = container.querySelector('[data-kg-svg]');
    const inspectorEl = container.querySelector('[data-kg-inspector]');

    function renderNodeShape(node, r, isSelected, isFocus) {
      const stroke = isSelected ? 'var(--btn-primary-fg)' : 'var(--text-primary)';
      const fill = isSelected ? 'var(--btn-primary-bg)' : isFocus ? 'var(--raised)' : 'var(--surface)';
      const sw = isSelected ? 2 : 1.5;
      if (node.type === 'call') {
        return `<rect x="${-r - 3}" y="${-r + 2}" width="${(r + 3) * 2}" height="${(r - 2) * 2}" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      if (node.type === 'decision') {
        return `<polygon points="0,${-r - 2} ${r + 2},0 0,${r + 2} ${-r - 2},0" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      if (node.type === 'topic') {
        return `<rect x="${-r - 4}" y="${-r + 3}" width="${(r + 4) * 2}" height="${(r - 3) * 2}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      if (node.type === 'bookmark') {
        return `<rect x="${-r}" y="${-r}" width="${r * 2}" height="${r * 2}" rx="2.5" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      return `<circle r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
    }

    function renderSvg() {
      const visibleSet = new Set(
        rawNodes.filter(n => activeFilter === 'all' || n.type === activeFilter).map(n => n.id)
      );
      // Keep direct neighbors dimly visible when filtering so edges still tell a story
      const focusId = hoveredNodeId || selectedNodeId;
      const focusNeighbors = focusId ? (adj.get(focusId) || new Set()) : new Set();

      const edgesHtml = rawEdges.map(e => {
        const a = pos.get(e.source);
        const b = pos.get(e.target);
        if (!a || !b) return '';
        const bothVisible = visibleSet.has(e.source) && visibleSet.has(e.target);
        const isConnected = focusId && (e.source === focusId || e.target === focusId);
        const opacity = isConnected ? 0.85 : bothVisible ? 0.22 : 0.05;
        const dash = e.relation === 'bookmarked' || e.relation === 'marked' ? 'stroke-dasharray="3 3"' : '';
        return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="var(--text-primary)" stroke-opacity="${opacity}" stroke-width="${isConnected ? 1.6 : 1}" ${dash} />`;
      }).join('');

      const nodesHtml = rawNodes.map(n => {
        const p = pos.get(n.id);
        const meta = typeMeta[n.type] || typeMeta.topic;
        const r = Math.min(18, meta.radius + Math.min(4, Math.floor((n.weight || 1) / 2)));
        const isSelected = n.id === selectedNodeId;
        const isNeighbor = focusId ? (n.id === focusId || focusNeighbors.has(n.id)) : true;
        const inFilter = visibleSet.has(n.id);
        const opacity = !inFilter ? 0.14 : (focusId && !isNeighbor ? 0.35 : 1);
        const shortLabel = n.label.length > 22 ? `${n.label.slice(0, 20)}…` : n.label;
        return `
          <g class="kg-node" data-node-id="${esc(n.id)}" transform="translate(${p.x.toFixed(1)},${p.y.toFixed(1)})" style="opacity:${opacity};cursor:grab">
            ${renderNodeShape(n, r, isSelected, isNeighbor)}
            <text y="${r + 14}" text-anchor="middle" fill="var(--text-primary)" font-size="11" font-weight="${isSelected ? 500 : 400}">${esc(shortLabel)}</text>
          </g>
        `;
      }).join('');

      svgEl.innerHTML = `<g class="kg-edges">${edgesHtml}</g><g class="kg-nodes">${nodesHtml}</g>`;
    }

    function renderInspector() {
      const node = rawNodes.find(n => n.id === selectedNodeId) || rawNodes[0];
      if (!node) {
        inspectorEl.innerHTML = '<div class="muted">Select a node to inspect</div>';
        return;
      }
      const neighbors = [...(adj.get(node.id) || [])]
        .map(id => rawNodes.find(n => n.id === id))
        .filter(Boolean);

      const typeLabel = (typeMeta[node.type]?.label || node.type).replace(/s$/, '');
      inspectorEl.innerHTML = `
        <div class="stack" style="gap:10px">
          <div class="row-between">
            <span class="tag tag-strong">${esc(typeLabel)}</span>
            <span class="muted mono" style="font-size:11px">${neighbors.length} link(s)</span>
          </div>
          <div class="item-title" style="font-size:15px">${esc(node.label)}</div>
          ${node.meta ? `<div class="muted mono" style="font-size:12px">${esc(node.meta)}</div>` : ''}
          ${node.summary ? `<p class="body-muted" style="margin-top:0">${esc(node.summary)}</p>` : ''}
          ${node.recordingId ? `
            <button type="button" class="btn btn-primary btn-sm" data-kg-open="${esc(node.recordingId)}" data-kg-seek="${node.timestampSec || 0}">
              ${icon('headphones', { size: 14 })}
              <span>${node.timestampSec ? `Open call at ${esc(node.meta?.split('·')[0]?.trim() || '')}` : 'Open call report'}</span>
            </button>` : ''}
          <div class="kg-links-head">Connected entities</div>
          <div class="stack" style="gap:6px;max-height:220px;overflow-y:auto">
            ${neighbors.map(nb => `
              <button type="button" class="kg-link-item" data-kg-select="${esc(nb.id)}">
                <span class="kg-shape-dot shape-${typeMeta[nb.type]?.shape || 'circle'}"></span>
                <span class="kg-link-text">${esc(nb.label)}</span>
                <span class="muted" style="font-size:11px">${esc((typeMeta[nb.type]?.label || nb.type).replace(/s$/, ''))}</span>
              </button>
            `).join('') || '<div class="muted" style="font-size:12px">No links</div>'}
          </div>
        </div>
      `;

      inspectorEl.querySelectorAll('[data-kg-select]').forEach(btn => {
        btn.onclick = () => {
          selectedNodeId = btn.dataset.kgSelect;
          renderSvg();
          renderInspector();
        };
      });
      const openBtn = inspectorEl.querySelector('[data-kg-open]');
      if (openBtn) {
        openBtn.onclick = () => onOpenRecording(openBtn.dataset.kgOpen, Number(openBtn.dataset.kgSeek) || 0);
      }
    }

    // Drag & click handling on SVG
    let draggingId = null;
    let dragMoved = false;

    function svgPoint(e) {
      const rect = svgEl.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * width,
        y: ((e.clientY - rect.top) / rect.height) * height
      };
    }

    svgEl.onpointerdown = (e) => {
      const g = e.target.closest('.kg-node');
      if (!g) return;
      draggingId = g.dataset.nodeId;
      dragMoved = false;
      svgEl.setPointerCapture(e.pointerId);
    };

    svgEl.onpointermove = (e) => {
      if (draggingId) {
        const pt = svgPoint(e);
        pos.set(draggingId, {
          x: Math.max(44, Math.min(width - 44, pt.x)),
          y: Math.max(30, Math.min(height - 30, pt.y))
        });
        dragMoved = true;
        renderSvg();
        return;
      }
      const g = e.target.closest('.kg-node');
      const nextHover = g ? g.dataset.nodeId : null;
      if (nextHover !== hoveredNodeId) {
        hoveredNodeId = nextHover;
        renderSvg();
      }
    };

    svgEl.onpointerup = (e) => {
      if (!draggingId) return;
      const id = draggingId;
      draggingId = null;
      try { svgEl.releasePointerCapture(e.pointerId); } catch {}
      if (!dragMoved) {
        selectedNodeId = id;
        renderSvg();
        renderInspector();
      }
    };

    svgEl.onpointerleave = () => {
      if (!draggingId && hoveredNodeId) {
        hoveredNodeId = null;
        renderSvg();
      }
    };

    container.querySelectorAll('[data-kg-type]').forEach(btn => {
      btn.onclick = () => {
        activeFilter = btn.dataset.kgType;
        container.querySelectorAll('[data-kg-type]').forEach(b => b.classList.toggle('active', b === btn));
        renderSvg();
      };
    });

    renderSvg();
    renderInspector();
  }

  window.DCUI = {
    icon,
    esc,
    highlightText,
    checkboxHtml,
    enhanceSelect,
    enhanceSelects,
    mountKnowledgeGraph,
    isSoundEnabled,
    setSoundEnabled
  };
})();
