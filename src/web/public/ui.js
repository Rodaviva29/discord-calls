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

  const BONUS_ALIASES = {
    trash: 'delete',
    plus: 'add',
    x: 'dismiss',
    check: 'checkmark',
    chevronDown: 'chevron-down',
    reset: 'arrow-sync',
    users: 'people',
    user: 'person',
    logout: 'sign-out',
    minus: 'subtract',
    alert: 'warning'
  };

  const UTILITY_SVGS = {
    scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88"/><path d="M14.47 14.48 20 20"/><path d="M8.12 8.12 12 12"/>',
    play: '<polygon points="6 4 20 12 6 20 6 4"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
    arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="2" y1="14" x2="6" y2="14"/><line x1="10" y1="8" x2="14" y2="8"/><line x1="18" y1="16" x2="22" y2="16"/>',
    activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
    fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
    radio: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49"/><path d="M7.76 16.24a6 6 0 0 1 0-8.49"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M4.93 19.07a10 10 0 0 1 0-14.14"/>',
    center: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3"/><path d="M12 19v3"/><path d="M2 12h3"/><path d="M19 12h3"/>'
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
    const size = opts.size || 18;
    const variant = opts.variant || 'outline';
    const animate = opts.animate || 'hover';
    if (JIGGICON_SET.has(name)) {
      // Jiggicons SVGs have generous internal viewBox padding; +2px keeps optical sizing balanced
      const opticalSize = size + 2;
      const soundAttr = isSoundEnabled() ? ' sound volume="0.35"' : '';
      return `<jigg-icon name="${name}" variant="${variant}" size="${opticalSize}" animate="${animate}"${soundAttr}></jigg-icon>`;
    }
    const bonusKey = BONUS_ALIASES[name] || name;
    const bonusMap = window.JIGGICONS_BONUS || {};
    if (bonusMap[bonusKey]) {
      const opticalSize = size + 2;
      return `<svg class="ui-icon jigg-bonus jigg-bonus-${bonusKey}" width="${opticalSize}" height="${opticalSize}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${bonusMap[bonusKey]}</svg>`;
    }
    const paths = UTILITY_SVGS[name] || UTILITY_SVGS.fileText;
    return `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  }

  function hydrateStaticBonusIcons() {
    document.querySelectorAll('[data-bonus-icon]').forEach(el => {
      const name = el.dataset.bonusIcon;
      const size = Number(el.dataset.bonusSize) || 18;
      el.innerHTML = icon(name, { size });
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', hydrateStaticBonusIcons);
  } else {
    hydrateStaticBonusIcons();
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
    menu.className = 'cselect-menu';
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
          const changed = selectEl.value !== opt.value;
          selectEl.value = opt.value;
          syncLabel();
          close();
          if (changed) {
            selectEl.dispatchEvent(new Event('change', { bubbles: true }));
          }
        };
        menu.appendChild(item);
      }
      syncLabel();
    }

    function open() {
      closeOpenDropdown();
      buildMenu();
      wrap.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
      activeDropdownClose = close;
      const sel = menu.querySelector('.cselect-option.selected');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
    }

    function close() {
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

  // ---- Smooth Sliding Pill Indicators for .segmented & .subtabs ----
  function attachSlider(container, itemSelector, indicatorClass) {
    if (!container) return;
    let ind = container.querySelector(`.${indicatorClass}`);
    if (!ind) {
      ind = document.createElement('div');
      ind.className = indicatorClass;
      container.prepend(ind);
    }

    const sync = (instant = false) => {
      const active = container.querySelector(`${itemSelector}.active`);
      if (!active) {
        ind.style.opacity = '0';
        return;
      }
      if (instant) ind.style.transition = 'none';
      ind.style.opacity = '1';
      ind.style.width = `${active.offsetWidth}px`;
      ind.style.transform = `translate3d(${active.offsetLeft}px, 0, 0)`;
      if (indicatorClass === 'subtab-indicator') {
        ind.style.top = `${active.offsetTop}px`;
      }
      if (instant) {
        ind.getBoundingClientRect();
        ind.style.transition = '';
      }
    };

    container._syncIndicator = sync;
    requestAnimationFrame(() => sync(true));
  }

  function enhanceSlidingGroups(root = document) {
    root.querySelectorAll('.segmented').forEach(el => attachSlider(el, '.filter-btn', 'seg-indicator'));
    root.querySelectorAll('.subtabs').forEach(el => attachSlider(el, '.subtab', 'subtab-indicator'));
    root.querySelectorAll('.pop-seg').forEach(el => attachSlider(el, '.pop-seg-btn', 'pop-seg-indicator'));
  }

  window.addEventListener('resize', () => {
    document.querySelectorAll('.segmented, .subtabs, .pop-seg').forEach(el => el._syncIndicator?.(true));
  });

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

    // Clean 4-column structured knowledge graph layout (Speakers -> Calls -> Topics -> Decisions & Bookmarks)
    // Modern card-style pill nodes on a dot-grid canvas with zoom + drag — zero label overlap.
    const byType = new Map();
    for (const n of rawNodes) {
      if (!byType.has(n.type)) byType.set(n.type, []);
      byType.get(n.type).push(n);
    }

    const columns = [
      { key: 'speakers', title: 'Speakers', nodes: byType.get('speaker') || [] },
      { key: 'calls', title: 'Calls', nodes: byType.get('call') || [] },
      { key: 'topics', title: 'Topics', nodes: byType.get('topic') || [] },
      { key: 'outcomes', title: 'Decisions & Bookmarks', nodes: [...(byType.get('decision') || []), ...(byType.get('bookmark') || [])] }
    ].filter(col => col.nodes.length > 0);

    const cardW = 178;
    const cardH = 38;
    const colGap = 54;
    const rowGap = 20;
    const padX = 28;
    const topPad = 56;
    const bottomPad = 28;

    const maxColCount = Math.max(1, ...columns.map(c => c.nodes.length));
    const width = Math.max(compact ? 760 : 900, columns.length * cardW + Math.max(0, columns.length - 1) * colGap + padX * 2);
    const height = Math.max(compact ? 380 : 440, maxColCount * (cardH + rowGap) + topPad + bottomPad);

    const pos = new Map();
    const initialPos = new Map();
    const usableW = width - padX * 2 - cardW;
    const colXs = columns.map((_, idx) =>
      columns.length === 1
        ? width / 2
        : padX + cardW / 2 + (idx / (columns.length - 1)) * usableW
    );

    const colIndexByNode = new Map();
    columns.forEach((col, colIdx) => {
      const x = colXs[colIdx];
      const totalStackH = col.nodes.length * cardH + Math.max(0, col.nodes.length - 1) * rowGap;
      const startY = topPad + Math.max(0, (height - topPad - bottomPad - totalStackH) / 2) + cardH / 2;
      col.nodes.forEach((node, rowIdx) => {
        const pt = { x, y: startY + rowIdx * (cardH + rowGap) };
        pos.set(node.id, { ...pt });
        initialPos.set(node.id, { ...pt });
        colIndexByNode.set(node.id, colIdx);
      });
    });

    const adj = new Map();
    for (const n of rawNodes) adj.set(n.id, new Set());
    for (const e of rawEdges) {
      adj.get(e.source)?.add(e.target);
      adj.get(e.target)?.add(e.source);
    }

    let zoom = 1;
    let panX = 0;
    let panY = 0;

    container.innerHTML = `
      <div class="kg-toolbar">
        <div class="tag-row" data-kg-filters>
          <button type="button" class="filter-btn active" data-kg-type="all">All (${rawNodes.length})</button>
          ${availableTypes.map(t => `<button type="button" class="filter-btn" data-kg-type="${t}"><span class="kg-shape-dot type-${t} shape-${typeMeta[t].shape}"></span>${typeMeta[t].label} (${byType.get(t).length})</button>`).join('')}
        </div>
        <div class="kg-controls">
          <button type="button" class="btn btn-secondary kg-center-btn" data-kg-center="1" title="Center graph & reset positions">
            ${icon('center', { size: 16 })}
            <span>Center</span>
          </button>
          <div class="segmented kg-zoom-seg">
            <button type="button" class="filter-btn mono" data-kg-zoom="out" title="Zoom out">${icon('subtract', { size: 15 })}</button>
            <button type="button" class="filter-btn mono" data-kg-zoom="reset" title="Reset zoom">100%</button>
            <button type="button" class="filter-btn mono" data-kg-zoom="in" title="Zoom in">${icon('add', { size: 15 })}</button>
          </div>
        </div>
      </div>
      <div class="kg-layout">
        <div class="kg-stage" data-kg-stage>
          <svg viewBox="0 0 ${width} ${height}" class="kg-svg" data-kg-svg></svg>
        </div>
        <div class="kg-inspector" data-kg-inspector></div>
      </div>
    `;

    const stageEl = container.querySelector('[data-kg-stage]');
    const svgEl = container.querySelector('[data-kg-svg]');
    const inspectorEl = container.querySelector('[data-kg-inspector]');
    const zoomResetBtn = container.querySelector('[data-kg-zoom="reset"]');

    function renderGlyph(type, strokeColor) {
      if (type === 'call') {
        return `<rect x="-5" y="-4" width="10" height="8" rx="2" fill="none" stroke="${strokeColor}" stroke-width="1.5"/>`;
      }
      if (type === 'speaker') {
        return `<circle r="4.5" fill="none" stroke="${strokeColor}" stroke-width="1.5"/>`;
      }
      if (type === 'topic') {
        return `<rect x="-5.5" y="-3" width="11" height="6" rx="3" fill="none" stroke="${strokeColor}" stroke-width="1.5"/>`;
      }
      if (type === 'decision') {
        return `<polygon points="0,-5 5,0 0,5 -5,0" fill="none" stroke="${strokeColor}" stroke-width="1.5"/>`;
      }
      return `<path d="M-3.5,-4.5 H3.5 V4.5 L0,2.2 L-3.5,4.5 Z" fill="none" stroke="${strokeColor}" stroke-width="1.4" stroke-linejoin="round"/>`;
    }

    function renderSvg() {
      const visibleSet = new Set(
        rawNodes.filter(n => activeFilter === 'all' || n.type === activeFilter).map(n => n.id)
      );
      const focusId = hoveredNodeId || selectedNodeId;
      const focusNeighbors = focusId ? (adj.get(focusId) || new Set()) : new Set();

      const colHeadersHtml = columns.map((col, idx) =>
        `<text x="${colXs[idx].toFixed(1)}" y="26" text-anchor="middle" fill="var(--text-muted)" font-size="11.5" font-weight="500" font-family="Inter, sans-serif">${esc(col.title)}</text>`
      ).join('');

      const edgesHtml = rawEdges.map(e => {
        const a = pos.get(e.source);
        const b = pos.get(e.target);
        if (!a || !b) return '';
        const leftNode = a.x <= b.x ? a : b;
        const rightNode = a.x <= b.x ? b : a;
        const sameCol = Math.abs(rightNode.x - leftNode.x) < cardW * 0.6;
        const x1 = sameCol ? leftNode.x : leftNode.x + cardW / 2;
        const y1 = leftNode.y;
        const x2 = sameCol ? rightNode.x : rightNode.x - cardW / 2;
        const y2 = rightNode.y;

        const bothVisible = visibleSet.has(e.source) && visibleSet.has(e.target);
        const isConnected = focusId && (e.source === focusId || e.target === focusId);
        const opacity = isConnected ? 0.56 : bothVisible ? (focusId ? 0.08 : 0.16) : 0.03;
        const edgeStroke = isConnected ? 'var(--accent)' : 'var(--text-muted)';
        const dash = e.relation === 'bookmarked' || e.relation === 'marked' ? 'stroke-dasharray="2.5 4"' : '';
        const dx = sameCol ? 38 : Math.max(48, (x2 - x1) * 0.5);
        const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - dx).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        return `<path d="${d}" fill="none" stroke="${edgeStroke}" stroke-opacity="${opacity}" stroke-width="${isConnected ? 1.3 : 0.9}" stroke-linecap="round" ${dash} />`;
      }).join('');

      const nodesHtml = rawNodes.map(n => {
        const p = pos.get(n.id);
        const isSelected = n.id === selectedNodeId;
        const isHovered = n.id === hoveredNodeId;
        const isNeighbor = focusId ? (n.id === focusId || focusNeighbors.has(n.id)) : true;
        const inFilter = visibleSet.has(n.id);
        const opacity = !inFilter ? 0.14 : (focusId && !isNeighbor ? 0.34 : 1);
        const deg = (adj.get(n.id) || new Set()).size;
        const shortLabel = n.label.length > 18 ? `${n.label.slice(0, 16)}…` : n.label;

        const fill = isSelected ? 'var(--btn-primary-bg)' : isHovered ? 'var(--raised)' : 'var(--surface)';
        const stroke = isSelected ? 'var(--btn-primary-bg)' : isHovered ? 'var(--accent-border)' : (focusId && isNeighbor) ? 'var(--hairline-strong)' : 'var(--hairline)';
        const fg = isSelected ? 'var(--btn-primary-fg)' : 'var(--text-primary)';
        const glyphColor = isSelected ? 'var(--btn-primary-fg)' : `var(--node-${n.type}, var(--text-primary))`;
        const mutedFg = isSelected ? 'var(--btn-primary-fg)' : 'var(--text-muted)';

        return `
          <g class="kg-node" data-node-id="${esc(n.id)}" transform="translate(${p.x.toFixed(1)},${p.y.toFixed(1)})" style="opacity:${opacity};cursor:grab">
            <rect x="${-cardW / 2}" y="${-cardH / 2}" width="${cardW}" height="${cardH}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${isSelected ? 1.6 : 1.1}" />
            <g transform="translate(${-cardW / 2 + 18}, 0)">${renderGlyph(n.type, glyphColor)}</g>
            <text x="${-cardW / 2 + 32}" y="4" fill="${fg}" font-size="12" font-weight="${isSelected ? 600 : 500}" font-family="Inter, sans-serif">${esc(shortLabel)}</text>
            <text x="${cardW / 2 - 12}" y="4" text-anchor="end" fill="${mutedFg}" fill-opacity="0.8" font-size="10.5" font-family="JetBrains Mono, monospace">${deg}</text>
          </g>
        `;
      }).join('');

      const transform = `translate(${panX.toFixed(1)},${panY.toFixed(1)}) scale(${zoom.toFixed(3)})`;
      svgEl.innerHTML = `<g transform="${transform}"><g class="kg-headers">${colHeadersHtml}</g><g class="kg-edges">${edgesHtml}</g><g class="kg-nodes">${nodesHtml}</g></g>`;
      if (zoomResetBtn) zoomResetBtn.textContent = `${Math.round(zoom * 100)}%`;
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
        <div class="kg-inspector-inner">
          <div class="row-between" style="flex-shrink:0">
            <span class="tag tag-strong head-with-icon"><span class="kg-shape-dot type-${esc(node.type)} shape-${typeMeta[node.type]?.shape || 'circle'}"></span><span>${esc(typeLabel)}</span></span>
            <span class="muted mono" style="font-size:11px">${neighbors.length} link(s)</span>
          </div>
          <div class="item-title" style="font-size:15px;flex-shrink:0">${esc(node.label)}</div>
          ${node.meta ? `<div class="muted mono" style="font-size:12px;flex-shrink:0">${esc(node.meta)}</div>` : ''}
          ${Array.isArray(node.aliases) && node.aliases.length > 0 ? `<div class="tag-row" style="flex-shrink:0">${node.aliases.map(al => `<span class="tag" title="Merged topic alias">≈ ${esc(al)}</span>`).join('')}</div>` : ''}
          ${node.summary ? `<p class="body-muted" style="margin-top:0;flex-shrink:0">${esc(node.summary)}</p>` : ''}
          ${node.recordingId ? `
            <button type="button" class="btn btn-primary btn-sm" style="flex-shrink:0" data-kg-open="${esc(node.recordingId)}" data-kg-seek="${node.timestampSec || 0}">
              ${icon('headphones', { size: 16 })}
              <span>${node.timestampSec ? `Open call at ${esc(node.meta?.split('·')[0]?.trim() || '')}` : 'Open call report'}</span>
            </button>` : ''}
          <div class="kg-links-head">Connected entities</div>
          <div class="kg-links-list">
            ${neighbors.map(nb => `
              <button type="button" class="kg-link-item" data-kg-select="${esc(nb.id)}">
                <span class="kg-shape-dot type-${esc(nb.type)} shape-${typeMeta[nb.type]?.shape || 'circle'}"></span>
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

    // Full canvas pan + individual node drag + Center button
    let draggingId = null;
    let dragOffsetX = 0;
    let dragOffsetY = 0;
    let isPanning = false;
    let panStartClientX = 0;
    let panStartClientY = 0;
    let panOrigX = 0;
    let panOrigY = 0;
    let dragMoved = false;

    function clientToSvg(clientX, clientY) {
      const rect = svgEl.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / rect.width) * width,
        y: ((clientY - rect.top) / rect.height) * height
      };
    }

    function clientToWorld(clientX, clientY) {
      const s = clientToSvg(clientX, clientY);
      return { x: (s.x - panX) / zoom, y: (s.y - panY) / zoom };
    }

    function centerGraph(resetNodes = false) {
      zoom = 1;
      panX = 0;
      panY = 0;
      if (resetNodes) {
        for (const [id, pt] of initialPos) pos.set(id, { ...pt });
      }
      renderSvg();
    }

    container.querySelector('[data-kg-center]')?.addEventListener('click', () => centerGraph(true));

    container.querySelectorAll('[data-kg-zoom]').forEach(btn => {
      btn.onclick = () => {
        const act = btn.dataset.kgZoom;
        const prevZoom = zoom;
        if (act === 'in') zoom = Math.min(1.8, zoom + 0.15);
        else if (act === 'out') zoom = Math.max(0.55, zoom - 0.15);
        else return centerGraph(false);
        // Keep viewport center stable while zooming
        const cx = width / 2;
        const cy = height / 2;
        panX = cx - ((cx - panX) / prevZoom) * zoom;
        panY = cy - ((cy - panY) / prevZoom) * zoom;
        renderSvg();
      };
    });

    svgEl.addEventListener('wheel', (e) => {
      e.preventDefault();
      const prevZoom = zoom;
      const nextZoom = Math.min(1.8, Math.max(0.55, zoom + (e.deltaY < 0 ? 0.1 : -0.1)));
      const pt = clientToSvg(e.clientX, e.clientY);
      panX = pt.x - ((pt.x - panX) / prevZoom) * nextZoom;
      panY = pt.y - ((pt.y - panY) / prevZoom) * nextZoom;
      zoom = nextZoom;
      renderSvg();
    }, { passive: false });

    svgEl.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const g = e.target.closest('.kg-node');
      dragMoved = false;
      svgEl.setPointerCapture(e.pointerId);

      if (g) {
        draggingId = g.dataset.nodeId;
        const cur = pos.get(draggingId);
        const wpt = clientToWorld(e.clientX, e.clientY);
        dragOffsetX = (cur?.x ?? wpt.x) - wpt.x;
        dragOffsetY = (cur?.y ?? wpt.y) - wpt.y;
        stageEl?.classList.add('grabbing');
      } else {
        isPanning = true;
        panStartClientX = e.clientX;
        panStartClientY = e.clientY;
        panOrigX = panX;
        panOrigY = panY;
        stageEl?.classList.add('grabbing');
      }
    };

    svgEl.onpointermove = (e) => {
      if (draggingId) {
        const wpt = clientToWorld(e.clientX, e.clientY);
        pos.set(draggingId, {
          x: wpt.x + dragOffsetX,
          y: wpt.y + dragOffsetY
        });
        dragMoved = true;
        renderSvg();
        return;
      }
      if (isPanning) {
        const rect = svgEl.getBoundingClientRect();
        const dx = ((e.clientX - panStartClientX) / rect.width) * width;
        const dy = ((e.clientY - panStartClientY) / rect.height) * height;
        if (Math.hypot(dx, dy) > 2) dragMoved = true;
        panX = panOrigX + dx;
        panY = panOrigY + dy;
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

    const endPointer = (e) => {
      if (draggingId) {
        const id = draggingId;
        draggingId = null;
        stageEl?.classList.remove('grabbing');
        try { svgEl.releasePointerCapture(e.pointerId); } catch {}
        if (!dragMoved) {
          selectedNodeId = id;
          renderSvg();
          renderInspector();
        }
        return;
      }
      if (isPanning) {
        isPanning = false;
        stageEl?.classList.remove('grabbing');
        try { svgEl.releasePointerCapture(e.pointerId); } catch {}
      }
    };

    svgEl.onpointerup = endPointer;
    svgEl.onpointercancel = endPointer;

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

  // ---- Living Animated ASCII Banner (Wave + Typography Wordmark) ----
  function mountAsciiFooter() {
    const stage = document.getElementById('footerAsciiStage');
    const waveEl = document.getElementById('footerAsciiWave');
    const wordEl = document.getElementById('footerAsciiWordmark');
    if (!stage || !waveEl || !wordEl) return;

    const cols = 58;
    const wordRows = 8;
    const waveRows = 3;
    const ramp = ' .:-=+*#%@';
    const wordRamp = ' .,:;+=*#%8@$';
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let mask = new Float32Array(cols * wordRows);
    let hoverX = -1;
    let hoverY = -1;
    let isVisible = true;
    let rafId = null;

    function buildWordMask() {
      const c = document.createElement('canvas');
      c.width = cols * 4;
      c.height = wordRows * 6;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${Math.round(c.height * 0.78)}px "Cal Sans", "Inter", sans-serif`;
      ctx.fillText('Discord Calls', c.width / 2, c.height / 2 + 2);

      const img = ctx.getImageData(0, 0, c.width, c.height).data;
      const next = new Float32Array(cols * wordRows);
      const cellW = c.width / cols;
      const cellH = c.height / wordRows;
      for (let y = 0; y < wordRows; y++) {
        for (let x = 0; x < cols; x++) {
          let sum = 0;
          let cnt = 0;
          const x0 = Math.floor(x * cellW);
          const y0 = Math.floor(y * cellH);
          const x1 = Math.max(x0 + 1, Math.floor((x + 1) * cellW));
          const y1 = Math.max(y0 + 1, Math.floor((y + 1) * cellH));
          for (let py = y0; py < y1; py++) {
            for (let px = x0; px < x1; px++) {
              sum += img[(py * c.width + px) * 4] / 255;
              cnt++;
            }
          }
          next[y * cols + x] = cnt ? sum / cnt : 0;
        }
      }
      mask = next;
    }

    function renderFrame(t) {
      // 1. Flowing monochrome ASCII audio-wave strip
      let waveOut = '';
      for (let y = 0; y < waveRows; y++) {
        const ny = (y / (waveRows - 1)) * 2 - 1;
        for (let x = 0; x < cols; x++) {
          const nx = x / cols;
          const env = Math.sin(nx * Math.PI);
          const w1 = Math.sin(nx * 14 - t * 2.2) * 0.55;
          const w2 = Math.cos(nx * 29 + t * 1.6) * 0.3;
          const w3 = Math.sin(nx * 53 - t * 3.1) * 0.15;
          const amp = Math.abs(w1 + w2 + w3) * env;
          const dist = Math.max(0, amp - Math.abs(ny) * 0.85);
          const idx = Math.min(ramp.length - 1, Math.max(0, Math.floor(dist * ramp.length * 1.45)));
          waveOut += ramp[idx];
        }
        if (y < waveRows - 1) waveOut += '\n';
      }
      waveEl.textContent = waveOut;

      // 2. Shimmering "Discord Calls" dense ASCII wordmark
      let wordOut = '';
      for (let y = 0; y < wordRows; y++) {
        for (let x = 0; x < cols; x++) {
          const base = mask[y * cols + x];
          if (base < 0.12) {
            wordOut += ' ';
            continue;
          }
          const shimmer = 0.5 + 0.5 * Math.sin(x * 0.18 - t * 2.4 + y * 0.45);
          let boost = 0;
          if (hoverX >= 0) {
            const d = Math.hypot((x - hoverX) * 0.5, y - hoverY);
            if (d < 8) boost = (1 - d / 8) * 0.45;
          }
          const val = Math.min(1, base * (0.68 + shimmer * 0.32) + boost);
          const idx = Math.min(wordRamp.length - 1, Math.max(1, Math.floor(val * (wordRamp.length - 1))));
          wordOut += wordRamp[idx];
        }
        if (y < wordRows - 1) wordOut += '\n';
      }
      wordEl.textContent = wordOut;
    }

    stage.addEventListener('pointermove', (e) => {
      const rect = wordEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        hoverX = ((e.clientX - rect.left) / rect.width) * cols;
        hoverY = ((e.clientY - rect.top) / rect.height) * wordRows;
      }
    });
    stage.addEventListener('pointerleave', () => {
      hoverX = -1;
      hoverY = -1;
    });

    if (typeof IntersectionObserver !== 'undefined') {
      const io = new IntersectionObserver((entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      }, { threshold: 0.05 });
      io.observe(stage);
    }

    buildWordMask();
    document.fonts?.ready?.then(() => {
      buildWordMask();
      renderFrame(0);
    });

    if (reduced) {
      renderFrame(0);
      return;
    }

    let last = 0;
    const loop = (now) => {
      if (isVisible && now - last >= 55) {
        last = now;
        renderFrame(now / 1000);
      }
      rafId = requestAnimationFrame(loop);
    };
    renderFrame(0);
    rafId = requestAnimationFrame(loop);
    stage._stopAscii = () => cancelAnimationFrame(rafId);
  }

  // ---- shadcn / Sonner Stacked Toaster with Accumulation & Swipe-to-Dismiss ----
  function layoutToasts() {
    const host = document.getElementById('toaster');
    if (!host) return;
    const active = [...host.querySelectorAll('.toast-item:not(.toast-leaving)')];
    // Newest toast is index 0 (front/bottom), older toasts stack behind & above on hover
    let expandOffset = 0;
    for (let i = active.length - 1, idx = 0; i >= 0; i--, idx++) {
      const el = active[i];
      el.style.setProperty('--idx', String(idx));
      el.style.setProperty('--expand-y', `${-expandOffset}px`);
      expandOffset += (el.offsetHeight || 62) + 10;
    }
  }

  function toast(title, opts = {}) {
    const host = document.getElementById('toaster');
    if (!host) return;
    const type = opts.type || 'default';
    const description = opts.description || '';
    const duration = Math.max(1800, Number(opts.duration) || 4200);

    // Keep up to 5 accumulated toasts cleanly
    const existing = [...host.querySelectorAll('.toast-item:not(.toast-leaving)')];
    while (existing.length >= 5) {
      const oldest = existing.shift();
      oldest?.remove();
    }

    const iconName = type === 'success' ? 'checkmark'
      : type === 'error' ? 'warning'
      : type === 'warning' ? 'warning'
      : 'bell';

    const li = document.createElement('li');
    li.className = `toast-item toast-${type} toast-entering`;
    li.setAttribute('role', type === 'error' ? 'alert' : 'status');
    li.innerHTML = `
      <span class="toast-icon">${icon(iconName, { size: 16 })}</span>
      <div class="toast-body">
        <div class="toast-title">${esc(title)}</div>
        ${description ? `<div class="toast-desc">${esc(description)}</div>` : ''}
      </div>
      <button type="button" class="toast-close" aria-label="Dismiss notification">${icon('x', { size: 13 })}</button>
      <div class="toast-progress" style="animation-duration:${duration}ms"></div>
    `;
    host.appendChild(li);
    layoutToasts();
    requestAnimationFrame(() => {
      li.classList.remove('toast-entering');
      layoutToasts();
    });

    let remaining = duration;
    let startedAt = Date.now();
    let timerId = null;
    let dismissed = false;

    const dismiss = (leaveDir = 1) => {
      if (dismissed) return;
      dismissed = true;
      clearTimeout(timerId);
      const curY = getComputedStyle(li).getPropertyValue('--expand-y') || '0px';
      li.style.setProperty('--leave-x', leaveDir < 0 ? '-115%' : '115%');
      li.style.setProperty('--leave-y', host.matches(':hover') ? curY : '0px');
      li.classList.remove('swiping');
      li.classList.add('toast-leaving');
      layoutToasts();
      setTimeout(() => {
        li.remove();
        layoutToasts();
      }, 220);
    };

    const schedule = () => {
      startedAt = Date.now();
      clearTimeout(timerId);
      timerId = setTimeout(() => dismiss(1), remaining);
    };

    // Pause timer on toaster hover
    const pauseTimer = () => {
      clearTimeout(timerId);
      remaining = Math.max(500, remaining - (Date.now() - startedAt));
    };
    li.addEventListener('pointerenter', pauseTimer);
    li.addEventListener('pointerleave', () => {
      if (!dismissed && !swiping) schedule();
    });

    // Horizontal Swipe-to-Dismiss gesture
    let swiping = false;
    let startX = 0;
    let startTime = 0;
    let dx = 0;

    li.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.toast-close')) return;
      swiping = true;
      startX = e.clientX;
      startTime = Date.now();
      dx = 0;
      pauseTimer();
      li.classList.add('swiping');
      li.setPointerCapture?.(e.pointerId);
    });
    li.addEventListener('pointermove', (e) => {
      if (!swiping) return;
      dx = e.clientX - startX;
      li.style.setProperty('--swipe-x', `${dx}px`);
      li.style.opacity = String(Math.max(0.25, 1 - Math.abs(dx) / 220));
    });
    const finishSwipe = (e) => {
      if (!swiping) return;
      swiping = false;
      li.classList.remove('swiping');
      try { li.releasePointerCapture?.(e.pointerId); } catch {}
      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = Math.abs(dx) / elapsed;
      if (Math.abs(dx) >= 72 || (Math.abs(dx) >= 28 && velocity > 0.45)) {
        dismiss(dx < 0 ? -1 : 1);
      } else {
        li.style.removeProperty('--swipe-x');
        li.style.removeProperty('opacity');
        if (!dismissed) schedule();
      }
    };
    li.addEventListener('pointerup', finishSwipe);
    li.addEventListener('pointercancel', finishSwipe);

    li.querySelector('.toast-close')?.addEventListener('click', () => dismiss(1));
    schedule();
    return dismiss;
  }

  toast.success = (title, opts = {}) => toast(title, { ...opts, type: 'success' });
  toast.error = (title, opts = {}) => toast(title, { ...opts, type: 'error', duration: opts.duration || 5000 });
  toast.warning = (title, opts = {}) => toast(title, { ...opts, type: 'warning' });
  toast.info = (title, opts = {}) => toast(title, { ...opts, type: 'info' });

  // ---- Custom Multi-Select Dropdown (.cmultiselect) ----
  let closeActiveMulti = null;
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.cmultiselect') && closeActiveMulti) {
      closeActiveMulti();
      closeActiveMulti = null;
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && closeActiveMulti) {
      closeActiveMulti();
      closeActiveMulti = null;
    }
  });

  function mountMultiSelect(container, { placeholder = 'All', options = [], selected = [], onChange = () => {} } = {}) {
    if (!container) return;
    const current = new Set(Array.isArray(selected) ? selected : []);
    let isOpen = false;

    const wrap = document.createElement('div');
    wrap.className = 'cmultiselect';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'cmultiselect-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    const menu = document.createElement('div');
    menu.className = 'cmultiselect-menu';
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-multiselectable', 'true');

    const normOpts = options.map(o => typeof o === 'string' ? { value: o, label: o } : o);

    function syncTrigger() {
      const vals = [...current];
      let labelHtml;
      if (vals.length === 0) {
        labelHtml = `<span class="cmultiselect-label" style="color:var(--text-secondary)">${esc(placeholder)}</span>`;
      } else if (vals.length === 1) {
        const match = normOpts.find(o => o.value === vals[0]);
        labelHtml = `<span class="cmultiselect-label"><span>${esc(match?.label || vals[0])}</span></span>`;
      } else {
        const first = normOpts.find(o => o.value === vals[0])?.label || vals[0];
        labelHtml = `<span class="cmultiselect-label"><span>${esc(first)}</span><span class="cmultiselect-count">+${vals.length - 1}</span></span>`;
      }
      trigger.innerHTML = `${labelHtml}<span class="cselect-chevron">${icon('chevronDown', { size: 15 })}</span>`;
    }

    function renderMenu() {
      const optsHtml = normOpts.length > 0
        ? normOpts.map(o => {
            const on = current.has(o.value);
            return `
              <button type="button" class="cmultiselect-opt ${on ? 'checked' : ''}" data-ms-val="${esc(o.value)}" role="option" aria-selected="${on}">
                <span class="ccheck-box" aria-hidden="true">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
                </span>
                <span class="cselect-opt-text">${esc(o.label)}</span>
              </button>
            `;
          }).join('')
        : `<div class="muted" style="font-size:12px;padding:8px 10px">No options available</div>`;

      menu.innerHTML = `
        <div class="cmultiselect-opts">${optsHtml}</div>
        <div class="cmultiselect-foot">
          <button type="button" data-ms-clear="1">Clear</button>
          <button type="button" data-ms-done="1" style="color:var(--text-primary)">Done</button>
        </div>
      `;

      menu.querySelectorAll('[data-ms-val]').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const val = btn.dataset.msVal;
          if (current.has(val)) current.delete(val);
          else current.add(val);
          syncTrigger();
          renderMenu();
          onChange([...current]);
        };
      });
      menu.querySelector('[data-ms-clear]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (current.size === 0) return;
        current.clear();
        syncTrigger();
        renderMenu();
        onChange([]);
      });
      menu.querySelector('[data-ms-done]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        closeMenu();
      });
    }

    function closeMenu() {
      isOpen = false;
      wrap.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
    }

    trigger.onclick = (e) => {
      e.stopPropagation();
      if (isOpen) {
        closeMenu();
        closeActiveMulti = null;
      } else {
        if (closeActiveMulti) closeActiveMulti();
        isOpen = true;
        wrap.classList.add('open');
        trigger.setAttribute('aria-expanded', 'true');
        closeActiveMulti = closeMenu;
      }
    };

    syncTrigger();
    renderMenu();
    wrap.appendChild(trigger);
    wrap.appendChild(menu);
    container.innerHTML = '';
    container.appendChild(wrap);
  }

  // ---- Smooth Sliding Sidebar Tab Indicator ----
  function syncNavSlider(instant = false) {
    const nav = document.getElementById('primaryNav');
    const slider = document.getElementById('navSlider');
    if (!nav || !slider) return;
    const active = nav.querySelector('.nav-item.active');
    if (!active) {
      slider.style.opacity = '0';
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const itemRect = active.getBoundingClientRect();
    if (navRect.height === 0 || itemRect.height === 0) return;

    if (instant) slider.style.transition = 'none';
    slider.style.opacity = '1';
    slider.style.height = `${itemRect.height}px`;
    slider.style.transform = `translate3d(0, ${Math.round(itemRect.top - navRect.top)}px, 0)`;
    if (instant) {
      slider.getBoundingClientRect();
      slider.style.transition = '';
    }
  }

  window.addEventListener('resize', () => syncNavSlider(true));

  // ---- shadcn Dialog Modals (Prompt / Confirm — replaces browser alert/prompt/confirm) ----
  let activeModalClose = null;

  function openModal({ title, description = '', iconName = '', fields = [], confirmText = 'Confirm', cancelText = 'Cancel', danger = false }) {
    const overlay = document.getElementById('appModalOverlay');
    const dialog = document.getElementById('appModalDialog');
    if (!overlay || !dialog) return Promise.resolve(null);

    if (activeModalClose) activeModalClose(null);

    return new Promise((resolve) => {
      const fieldsHtml = fields.map((f, idx) => `
        <div class="form-group">
          ${f.label ? `<label class="field-label" for="modalField_${idx}">${esc(f.label)}</label>` : ''}
          ${f.multiline
            ? `<textarea id="modalField_${idx}" name="${esc(f.name)}" class="textarea" placeholder="${esc(f.placeholder || '')}">${esc(f.value ?? '')}</textarea>`
            : `<input id="modalField_${idx}" name="${esc(f.name)}" type="${esc(f.type || 'text')}" class="input ${f.mono ? 'mono' : ''}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} ${f.required ? 'required' : ''} />`}
          ${f.hint ? `<span class="muted" style="font-size:11.5px">${esc(f.hint)}</span>` : ''}
        </div>
      `).join('');

      dialog.innerHTML = `
        <div class="modal-head">
          <div class="modal-title">${iconName ? icon(iconName, { size: 19 }) : ''}<span>${esc(title)}</span></div>
          ${description ? `<div class="modal-desc">${esc(description)}</div>` : ''}
        </div>
        <form id="appModalForm" class="stack" style="gap:12px">
          ${fieldsHtml}
          <div class="modal-actions">
            <button type="button" class="btn btn-secondary" id="appModalCancel">${esc(cancelText)}</button>
            <button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="appModalConfirm">${esc(confirmText)}</button>
          </div>
        </form>
      `;
      translateTree(dialog);

      let settled = false;
      const close = (result) => {
        if (settled) return;
        settled = true;
        activeModalClose = null;
        overlay.classList.remove('open');
        overlay.setAttribute('aria-hidden', 'true');
        document.removeEventListener('keydown', onKey);
        overlay.removeEventListener('click', onBackdrop);
        resolve(result);
      };

      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close(null);
        }
      };
      const onBackdrop = (e) => {
        if (e.target === overlay) close(null);
      };

      activeModalClose = close;
      document.addEventListener('keydown', onKey);
      overlay.addEventListener('click', onBackdrop);
      dialog.querySelector('#appModalCancel').onclick = () => close(null);
      dialog.querySelector('#appModalForm').onsubmit = (e) => {
        e.preventDefault();
        if (fields.length === 0) return close(true);
        const out = {};
        fields.forEach((f, idx) => {
          out[f.name] = dialog.querySelector(`#modalField_${idx}`)?.value ?? '';
        });
        close(out);
      };

      overlay.setAttribute('aria-hidden', 'false');
      requestAnimationFrame(() => {
        overlay.classList.add('open');
        const firstInput = dialog.querySelector('input, textarea');
        if (firstInput) {
          firstInput.focus();
          firstInput.select?.();
        } else {
          dialog.querySelector('#appModalConfirm')?.focus();
        }
      });
    });
  }

  // ---- Dashboard UI i18n (EN / PT) ----
  const PT_KEYS = {
    'common.rename': 'Renomear',
    'common.delete': 'Apagar',
    'common.save': 'Guardar',
    'common.cancel': 'Cancelar',
    'common.confirm': 'Confirmar',
    'live.open': 'Aberto',
    'live.locked': 'Bloqueado',
    'live.hidden': 'Oculto',
    'live.lock': 'Bloquear',
    'live.unlock': 'Desbloquear',
    'live.hide': 'Ocultar',
    'live.visible': 'Visível',
    'live.limit': 'Limite',
    'editor.addRange': 'Adicionar intervalo',
    'editor.suggestClips': 'Sugerir clips'
  };

  const PT_PHRASES = {
    // Sidebar & Shell & Auth
    'Control Panel': 'Painel de controlo',
    'Voice & Call Intelligence': 'Inteligência de Voz e Chamadas',
    'Sign in with Discord to view recordings, explore knowledge graphs, and manage servers you administer.': 'Inicia sessão com o Discord para ver gravações, explorar grafos de conhecimento e gerir os servidores que administras.',
    'Continue with Discord': 'Continuar com Discord',
    'Secured with Better Auth · Requires Administrator or Manage Server permission': 'Protegido com Better Auth · Requer permissão de Administrador ou Gerir Servidor',
    'Back to local preview': 'Voltar à pré-visualização local',
    'Workspace': 'Servidor',
    'Intelligence': 'Inteligência',
    'Operations': 'Operações',
    'Overview': 'Visão geral',
    'Recordings': 'Gravações',
    'AI Agent': 'AI Agent',
    'Knowledge': 'Conhecimento',
    'Bookmarks': 'Marcadores',
    'Live voice': 'Voz ao vivo',
    'Live': 'Ao vivo',
    'Audit logs': 'Registos',
    'Settings': 'Definições',
    'Connecting…': 'A ligar…',
    'Theme': 'Tema',
    'Language': 'Idioma',
    'Icon sounds': 'Sons dos ícones',
    'Search': 'Pesquisar',
    'Sign out': 'Terminar sessão',
    'Dynamic voice channels & AI call intelligence': 'Canais de voz dinâmicos e inteligência de chamadas com IA',
    'Navigate': 'Navegar',
    'Open': 'Abrir',
    'Close': 'Fechar',
    'Refresh': 'Atualizar',
    'Clear': 'Limpar',
    'Type a command, search recordings, or ask AI Agent…': 'Escreve um comando, pesquisa gravações ou pergunta ao AI Agent…',

    // Overview
    'Voice activity, call intelligence, saved bookmarks, and system health': 'Atividade de voz, inteligência de chamadas, marcadores guardados e estado do sistema',
    'Voice analytics, recordings & call intelligence': 'Analítica de voz, gravações e inteligência de chamadas',
    'Knowledge graph': 'Conhecimento',
    'Recent recordings': 'Gravações recentes',
    'Top speakers': 'Principais speakers',
    'Activity over time': 'Atividade ao longo do tempo',
    'Activity trend': 'Tendência de atividade',
    'Saved bookmarks': 'Marcadores guardados',
    'Sentiment trend': 'Tendência de sentimento',
    'System health': 'Estado do sistema',
    'Total recordings': 'Total de gravações',
    'Words transcribed': 'Palavras transcritas',
    'Live now': 'Ao vivo agora',
    'Recorded hours': 'Horas gravadas',
    'Avg sentiment': 'Sentimento médio',
    'Active channels': 'Canais ativos',
    'View all': 'Ver tudo',
    'Manage all': 'Gerir tudo',
    'No recordings stored yet': 'Ainda sem gravações guardadas',
    'Calls': 'Chamadas',
    'Minutes': 'Minutos',
    'Offices': 'Salas',
    'Skeletons': 'Skeletons',

    // Recordings & Detail
    'Searchable archive of recorded calls, transcripts, bookmarks, and clip exports': 'Arquivo pesquisável de chamadas gravadas, transcrições, marcadores e exportação de clips',
    'Search recordings or transcript keywords…': 'Pesquisar gravações ou palavras na transcrição…',
    'Speakers': 'Participantes',
    'Modes': 'Modos',
    'Mode': 'Modo',
    'Tones': 'Tons',
    'Tone': 'Tom',
    'All dates': 'Todas as datas',
    'Last 24 hours': 'Últimas 24 horas',
    'Last 7 days': 'Últimos 7 dias',
    'Last 30 days': 'Últimos 30 dias',
    'Clear filters': 'Limpar filtros',
    'Reset filters': 'Repor filtros',
    'Back to recordings': 'Voltar às gravações',
    'Export HTML': 'Exportar HTML',
    'Export Markdown': 'Exportar Markdown',
    'Delete': 'Apagar',
    'Intelligence report': 'Relatório inteligente',
    'Call knowledge graph': 'Grafo de conhecimento',
    'Recording editor & clip export': 'Editor e exportação de clips',
    'Duration': 'Duração',
    'Participants': 'Participantes',
    'Words spoken': 'Palavras faladas',
    'Sentiment': 'Sentimento',
    'Speaker timeline': 'Linha temporal de speakers',
    'Drag timeline or click transcript to seek': 'Arrasta a linha temporal ou clica na transcrição para avançar',
    'Play': 'Reproduzir',
    'Pause': 'Pausar',
    'Load MP3': 'Carregar MP3',
    'Follow: On': 'Seguir: Ligado',
    'Follow: Off': 'Seguir: Desligado',
    'Speaker insights': 'Insights por speaker',
    'Topics': 'Tópicos',
    'Decisions': 'Decisões',
    'Action items': 'Ações a tomar',
    'Open questions': 'Questões em aberto',
    'Emotions & tone': 'Emoções e tom',
    'Transcript': 'Transcrição',
    'Recording editor — export excerpts': 'Editor de gravação — exportar excertos',
    'Drag handles to trim edges, or drag the highlighted region to slide the clip': 'Arrasta as pegas para ajustar os limites ou arrasta a seleção para mover o clip',
    'Play selection': 'Reproduzir seleção',
    'Full call': 'Call inteira',
    'Audio waveform': 'Forma de onda de áudio',
    'Add range': 'Adicionar intervalo',
    'Suggest clips': 'Sugerir clips',
    'Export title': 'Título da exportação',
    'Export format': 'Formato de exportação',
    'Quick select from topics & bookmarks': 'Seleção rápida de tópicos e marcadores',
    'Include transcript lines': 'Incluir linhas da transcrição',
    'Include bookmarks & notes': 'Incluir marcadores e notas',
    'Include AI overview': 'Incluir resumo de IA',
    'Excerpt preview': 'Pré-visualização do excerto',
    'Multi-range MP3 clips are concatenated seamlessly via FFmpeg.': 'Clips MP3 multi-intervalo são concatenados automaticamente via FFmpeg.',
    'Export selected excerpt': 'Exportar excerto selecionado',

    // AI Agent
    'Multi-session AI agent grounded in recorded call transcripts, sentiments, speaker metrics, bookmarks, actions, and decisions — refuses anything outside the recordings': 'Agente IA multi-sessão baseado nas transcrições, sentimentos, métricas de speakers, marcadores, ações e decisões das chamadas — recusa tudo fora das gravações',
    'Recorded audio only': 'Apenas áudio gravado',
    'Sessions': 'Sessões',
    'New chat': 'Novo chat',
    'Scope:': 'Âmbito:',
    'Ask your recorded calls': 'Pergunta às tuas calls gravadas',
    'Ask': 'Perguntar',
    'Ask something discussed, decided, or bookmarked in the recorded calls…': 'Pergunta algo discutido, decidido ou marcado nas chamadas gravadas…',
    'No chat sessions yet.': 'Ainda sem sessões de chat.',
    'Ask a question to start one.': 'Faz uma pergunta para começar.',

    // Knowledge Graph
    'Explore relationships between calls, speakers, recurring topics, decisions, and bookmarks': 'Explora relações entre chamadas, participantes, tópicos recorrentes, decisões e marcadores',
    'Cross-call knowledge': 'Conhecimento entre chamadas',
    'Interactive map of calls, speakers, topics, decisions, and bookmarks': 'Mapa interativo de chamadas, participantes, tópicos, decisões e marcadores',
    'Center': 'Centrar',
    'Connected entities': 'Entidades ligadas',
    'Open call report': 'Abrir relatório da call',
    'Select a node to inspect': 'Seleciona um nó para inspecionar',
    'No links': 'Sem ligações',

    // Bookmarks
    'Bookmarks & notes': 'Marcadores e notas',
    'Saved call timestamps, pinned highlights, and notes across recordings': 'Timestamps guardados, destaques fixados e notas de todas as gravações',
    'All': 'Todos',
    'Pinned': 'Fixados',
    'All calls': 'Todas as calls',
    'Search bookmarks or notes…': 'Pesquisar marcadores ou notas…',
    'Add bookmark': 'Adicionar marcador',
    'Edit note': 'Editar nota',

    // Live Voice & Multi-Bot Fleet
    'Live voice & fleet orchestration': 'Voz ao vivo e orquestração de frota',
    'Live voice & multi-bot fleet': 'Voz ao vivo e frota multi-bot',
    'Record multiple voice channels simultaneously in the same server by orchestrating worker bots alongside the primary bot': 'Grava múltiplos canais de voz em simultâneo no mesmo servidor orquestrando worker bots em paralelo com o bot principal',
    'Fleet bots': 'Bots na frota',
    'Fleet bots online': 'Bots online na frota',
    'Active offices': 'Salas ativas',
    'Skeleton rooms': 'Canais Skeleton',
    'Save to Dashboard when call finishes': 'Guardar no Dashboard quando a call terminar',
    'Note': 'Nota',
    'Simultaneous calls': 'Calls simultâneas',
    'Live recording & fleet': 'Gravação ao vivo e frota',
    'Recordings & Fleet': 'Gravações e frota',
    'Personal Offices': 'Salas pessoais',
    'Personal offices': 'Salas pessoais',
    'Active personal offices': 'Salas pessoais ativas',
    'Skeleton Rooms': 'Canais Skeleton',
    'Skeleton channels': 'Canais Skeleton',
    'Active skeleton rooms': 'Canais Skeleton ativos',
    'Live multi-bot recordings': 'Gravações multi-bot ao vivo',
    'Dispatch recording to any voice channel': 'Iniciar gravação em qualquer canal de voz',
    'Voice channel': 'Canal de voz',
    'Assigned bot': 'Bot atribuído',
    'Archive channel (optional)': 'Canal de arquivo (opcional)',
    'Multi-bot orchestration fleet': 'Frota de orquestração multi-bot',
    'Worker bot label': 'Nome do worker bot',
    'Add worker bot': 'Adicionar worker bot',
    'Start live recording': 'Iniciar gravação ao vivo',
    'Live bookmarks': 'Marcadores ao vivo',
    'Mark now': 'Marcar agora',
    'Lock': 'Bloquear',
    'Unlock': 'Desbloquear',
    'Hide': 'Ocultar',
    'Visible': 'Visível',
    'Rename': 'Renomear',
    'Limit': 'Limite',
    'Locked': 'Bloqueado',
    'Hidden': 'Oculto',
    'Resume': 'Retomar',
    'Stop': 'Parar',
    'Mark': 'Marcar',
    'Start': 'Iniciar',
    'Remove': 'Remover',
    'Start recording': 'Iniciar gravação',
    'No active personal offices right now': 'Sem salas pessoais ativas neste momento',
    'No servers connected': 'Sem servidores ligados',

    // Audit logs
    'Audit logs & rate limits': 'Registos de auditoria e limites',
    'Real-time anti-abuse monitor, temporary blacklist, and full server audit trail': 'Monitor anti-abuso em tempo real, lista negra temporária e histórico completo de auditoria',
    'Real-time voice audit trail, rate-limit pressure, and temporary blacklists': 'Histórico de auditoria em tempo real, pressão de limites e listas negras temporárias',
    'Events logged': 'Eventos registados',
    'Rate limits (24h)': 'Limites de taxa (24h)',
    'Config changes (24h)': 'Alterações de config (24h)',
    'Live rate-limit pressure': 'Pressão de limites em tempo real',
    'Audit trail': 'Histórico de auditoria',
    'Rate limits': 'Limites de taxa',
    'Active blacklist': 'Lista negra ativa',
    'No users currently blacklisted': 'Nenhum utilizador na lista negra',
    'Unban': 'Desbanir',
    'Channels': 'Canais',
    'All categories': 'Todas as categorias',

    // Settings
    'All changes persist in PostgreSQL and apply live without restarting the bot': 'Todas as alterações ficam guardadas em PostgreSQL e aplicam-se ao vivo sem reiniciar o bot',
    'General & recording storage': 'Geral e armazenamento de gravações',
    'Auto-record voice channel': 'Canal de voz com gravação automática',
    'Recording archive channel': 'Canal de arquivo de gravações',
    'Storage mode': 'Modo de armazenamento',
    'Storage folder / S3 prefix': 'Pasta de armazenamento / prefixo S3',
    'Dynamic channels & rate limits': 'Canais dinâmicos e limites de taxa',
    'Default office name format': 'Formato padrão do nome da sala',
    'Default office user limit (0 = unlimited)': 'Limite de utilizadores da sala (0 = ilimitado)',
    'Office empty delete delay (ms)': 'Atraso para apagar sala vazia (ms)',
    'Skeleton numbering format': 'Formato de numeração Skeleton',
    'Skeleton min empty channels': 'Mínimo de canais vazios Skeleton',
    'Skeleton max per template': 'Máximo de canais por template Skeleton',
    'Max channel creations / min': 'Máx. criações de canal / min',
    'Per-user cooldown (ms)': 'Cooldown por utilizador (ms)',
    'Blacklist duration (ms)': 'Duração da lista negra (ms)',
    'Office triggers': 'Gatilhos de salas',
    'Skeleton templates': 'Templates Skeleton',
    'Temporary blacklist': 'Lista negra temporária',
    'Developer REST API & keys': 'API REST de programador e chaves',
    'Key name': 'Nome da chave',
    'Server scope': 'Âmbito do servidor',
    'Generate key': 'Gerar chave',
    'Revoke': 'Revogar',
    'Server settings': 'Definições do servidor',
    'Save settings': 'Guardar definições',
    'General': 'Geral',
    'Storage': 'Armazenamento',
    'Automation': 'Automação',
    'API keys': 'Chaves API',
    'Cancel': 'Cancelar',
    'Confirm': 'Confirmar',
    'Save': 'Guardar',
    'Try again': 'Tentar novamente'
  };

  function getLang() {
    return localStorage.getItem('dc_ui_lang') === 'pt' ? 'pt' : 'en';
  }

  function setLang(lang) {
    const next = lang === 'pt' ? 'pt' : 'en';
    localStorage.setItem('dc_ui_lang', next);
    document.documentElement.lang = next;
    return next;
  }

  function t(key, fallback = '') {
    if (getLang() === 'pt') {
      if (PT_KEYS[key]) return PT_KEYS[key];
      if (fallback) {
        const hit = lookupPtPhrase(fallback);
        if (hit) return hit;
      }
    }
    return fallback || key;
  }

  function lookupPtPhrase(trimmed) {
    if (PT_PHRASES[trimmed]) return PT_PHRASES[trimmed];
    // Dynamic counters like "Personal Offices (1)", "All (17)", "Audit trail (12)"
    const mCount = trimmed.match(/^(.+?)\s*(\(\d+\))$/);
    if (mCount && PT_PHRASES[mCount[1]]) return `${PT_PHRASES[mCount[1]]} ${mCount[2]}`;
    // Common parameterized phrases
    let m;
    if ((m = trimmed.match(/^All servers \((\d+)\)$/))) return `Todos os servidores (${m[1]})`;
    if ((m = trimmed.match(/^All recorded calls \((\d+)\)$/))) return `Todas as calls gravadas (${m[1]})`;
    if ((m = trimmed.match(/^Dynamic channels \((\d+d)\)$/))) return `Canais dinâmicos (${m[1]})`;
    if ((m = trimmed.match(/^(\d+) link\(s\)$/))) return `${m[1]} ligação(ões)`;
    if ((m = trimmed.match(/^(\d+) pause\(s\)$/))) return `${m[1]} pausa(s)`;
    if ((m = trimmed.match(/^(\d+) turns$/))) return `${m[1]} turnos`;
    if ((m = trimmed.match(/^(\d+) bookmarks$/))) return `${m[1]} marcadores`;
    if ((m = trimmed.match(/^Clip (\d+) start \(MM:SS\)$/))) return `Início do Clip ${m[1]} (MM:SS)`;
    if ((m = trimmed.match(/^Clip (\d+) end \(MM:SS\)$/))) return `Fim do Clip ${m[1]} (MM:SS)`;
    if ((m = trimmed.match(/^(\d+) call\(s\) matched · Multi-select filters by speaker, mode, tone & date$/))) {
      return `${m[1]} call(s) encontradas · Filtros multi-seleção por speaker, modo, tom e data`;
    }
    if ((m = trimmed.match(/^Owner: (.+?) · (\d+(?:\/\d+)?) members$/))) {
      return `Dono: ${m[1]} · ${m[2]} membros`;
    }
    if (trimmed.startsWith('Discord bot token ')) {
      return trimmed.replace('Discord bot token', 'Token do bot Discord').replace('optional in local preview', 'opcional na pré-visualização local');
    }
    return null;
  }

  function translateTree(root = document.body) {
    if (!root) return;
    const isPt = getLang() === 'pt';

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || parent.tagName === 'SCRIPT' || parent.tagName === 'STYLE' || parent.tagName === 'PRE' || parent.tagName === 'CODE') continue;
      if (node._dcOrigText === undefined) {
        const raw = node.nodeValue || '';
        const trimmed = raw.trim();
        if (trimmed && lookupPtPhrase(trimmed)) {
          node._dcOrigText = raw;
        } else {
          continue;
        }
      }
      const orig = node._dcOrigText;
      const trimmed = orig.trim();
      const target = isPt ? (lookupPtPhrase(trimmed) || trimmed) : trimmed;
      const nextVal = orig.replace(trimmed, target);
      if (node.nodeValue !== nextVal) node.nodeValue = nextVal;
    }

    root.querySelectorAll('input[placeholder], textarea[placeholder]').forEach(el => {
      if (el.dataset.dcOrigPh === undefined) {
        const ph = el.getAttribute('placeholder') || '';
        if (PT_PHRASES[ph]) el.dataset.dcOrigPh = ph;
        else return;
      }
      const origPh = el.dataset.dcOrigPh;
      const nextPh = isPt ? (PT_PHRASES[origPh] || origPh) : origPh;
      if (el.getAttribute('placeholder') !== nextPh) el.setAttribute('placeholder', nextPh);
    });
  }

  async function promptModal({ title, description = '', iconName = 'edit', label = '', placeholder = '', defaultValue = '', type = 'text', min, max, hint = '', required = true, confirmText = 'Save' }) {
    const res = await openModal({
      title,
      description,
      iconName,
      fields: [{ name: 'value', label, placeholder, value: defaultValue, type, min, max, hint, required }],
      confirmText
    });
    return res ? res.value : null;
  }

  async function confirmModal({ title, description = '', iconName = 'warning', confirmText = 'Confirm', danger = true }) {
    const res = await openModal({
      title,
      description,
      iconName,
      fields: [],
      confirmText,
      danger
    });
    return Boolean(res);
  }

  window.DCUI = {
    icon,
    esc,
    highlightText,
    checkboxHtml,
    enhanceSelect,
    enhanceSelects,
    mountMultiSelect,
    enhanceSlidingGroups,
    mountKnowledgeGraph,
    mountAsciiFooter,
    toast,
    openModal,
    promptModal,
    confirmModal,
    syncNavSlider,
    isSoundEnabled,
    setSoundEnabled,
    getLang,
    setLang,
    t,
    translateTree
  };
})();
