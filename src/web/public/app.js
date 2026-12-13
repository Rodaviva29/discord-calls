(function () {
  const UI = window.DCUI;
  const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)'];

  const state = {
    route: 'overview',
    selectedRecordingId: null,
    selectedRecordingTab: 'report', // 'report' | 'graph' | 'editor'
    pendingSeekSec: null,
    pendingSearchQuery: '',
    selectedGuildId: '',
    guilds: [],
    status: null,
    chartMetric: 'recordings',
    chartDays: 30,
    recSearch: '',
    recSpeakers: [],
    recDate: '',
    recModes: [],
    recTones: [],
    bmSearch: '',
    bmRecordingId: '',
    bmPinnedOnly: false,
    liveTab: 'recordings',
    logCategory: '',
    logSearch: '',
    chatMessages: [],
    chatSessions: [],
    chatSessionId: null,
    chatRecordingId: '',
    chatPendingQuestion: '',
    authMeta: null,
    hasMountedRoute: false
  };

  let livePollTimer = null;
  const $ = (id) => document.getElementById(id);
  const esc = UI.esc;

  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function parseTimeInput(raw, fallback = 0) {
    const str = String(raw ?? '').trim();
    if (!str) return fallback;
    if (/^\d+(\.\d+)?$/.test(str)) return Math.max(0, Math.floor(Number(str)));
    const parts = str.split(':').map(Number);
    if (parts.some(n => !Number.isFinite(n) || n < 0)) return fallback;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return fallback;
  }

  function parseTimeRangeStr(str, maxDur) {
    if (!str) return null;
    const parts = String(str).split(/[-–—]/).map(s => s.trim());
    if (parts.length < 2) return null;
    const start = parseTimeInput(parts[0], 0);
    const end = Math.min(maxDur, parseTimeInput(parts[1], Math.min(maxDur, start + 60)));
    return end > start ? { start, end } : null;
  }

  function fmtHours(sec) {
    const totalMin = Math.round((sec || 0) / 60);
    if (totalMin < 60) return `${totalMin}m`;
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${h}h ${m}m`;
  }

  function fmtDate(ms) {
    return new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  }

  function stopLivePolling() {
    if (livePollTimer) {
      clearInterval(livePollTimer);
      livePollTimer = null;
    }
  }

  function showToast(msg, opts = {}) {
    const text = String(msg || '');
    let inferredType = opts.type;
    if (!inferredType) {
      if (/^(error|failed|unable|could not|invalid)/i.test(text)) inferredType = 'error';
      else if (/(removed|deleted|unban|muted|warning|not found)/i.test(text)) inferredType = 'warning';
      else if (/(saved|added|created|updated|exported|enabled|started|resumed|copied|pinned)/i.test(text)) inferredType = 'success';
      else inferredType = 'info';
    }
    return UI.toast(text, { ...opts, type: inferredType });
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
      body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body
    });
    if (res.status === 401) {
      showAuth();
      throw new Error('Unauthorized');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function showAuth(message = '', { previewMode = false } = {}) {
    stopLivePolling();
    $('appShell').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    const backBtn = $('backToPreviewBtn');
    if (backBtn) {
      backBtn.classList.toggle('hidden', !previewMode);
      backBtn.onclick = () => {
        $('authScreen').classList.add('hidden');
        $('appShell').classList.remove('hidden');
        location.hash = '#/overview';
      };
    }
    if (message) {
      $('loginError').textContent = message;
      $('loginError').classList.remove('hidden');
    } else {
      $('loginError').classList.add('hidden');
    }
    UI.translateTree($('authScreen'));
    requestAnimationFrame(() => {
      document.querySelectorAll('#authScreen .pop-seg').forEach(el => el._syncIndicator?.(true));
    });
  }

  function syncProfileGuildLabel() {
    const el = $('popGuildName');
    if (!el) return;
    if (!state.selectedGuildId) {
      el.textContent = state.guilds.length > 0 ? `All servers (${state.guilds.length})` : 'All servers';
    } else {
      const g = state.guilds.find(x => x.id === state.selectedGuildId);
      el.textContent = g ? g.name : state.selectedGuildId;
    }
  }

  function showApp(authMeta) {
    state.authMeta = authMeta;
    $('authScreen').classList.add('hidden');
    $('appShell').classList.remove('hidden');

    const name = authMeta?.user?.name || 'Local Admin';
    const initial = name.charAt(0).toUpperCase() || 'A';
    const roleShort = authMeta?.isSuperAdmin ? 'Admin' : 'Manager';
    const roleDetail = authMeta?.isSuperAdmin ? 'Admin · owner' : 'Server admin';
    const avatarHtml = (lg = false) => authMeta?.user?.image
      ? `<img class="user-avatar ${lg ? 'lg' : ''}" src="${esc(authMeta.user.image)}" alt="" /><span class="profile-online-dot"></span>`
      : `<div class="user-avatar ${lg ? 'lg' : ''}">${esc(initial)}</div><span class="profile-online-dot"></span>`;

    if ($('triggerAvatarWrap')) $('triggerAvatarWrap').innerHTML = avatarHtml(false);
    if ($('popAvatarWrap')) $('popAvatarWrap').innerHTML = avatarHtml(true);
    if ($('triggerUserName')) $('triggerUserName').textContent = name;
    if ($('triggerUserRole')) $('triggerUserRole').textContent = roleDetail;
    if ($('popUserName')) $('popUserName').textContent = name;
    if ($('popUserRole')) $('popUserRole').textContent = roleShort;
    syncProfileGuildLabel();
  }

  // ---- Navigation & Hash Routing ----
  function parseHash() {
    const rawFull = (location.hash || '#/overview').replace(/^#\/?/, '');
    const [pathPart, queryPart] = rawFull.split('?');
    const qs = new URLSearchParams(queryPart || '');
    const parts = pathPart.split('/').filter(Boolean);

    state.pendingSeekSec = qs.has('t') ? Math.max(0, Number(qs.get('t')) || 0) : null;
    state.pendingSearchQuery = qs.get('q') || '';

    if (parts[0] === 'recordings' && parts[1]) {
      const nextId = decodeURIComponent(parts[1]);
      if (state.selectedRecordingId !== nextId) {
        state.selectedRecordingTab = qs.get('tab') || 'report';
      } else if (qs.get('tab')) {
        state.selectedRecordingTab = qs.get('tab');
      }
      state.route = 'recording-detail';
      state.selectedRecordingId = nextId;
    } else if (['overview', 'recordings', 'chat', 'knowledge', 'bookmarks', 'live', 'logs', 'settings'].includes(parts[0])) {
      state.route = parts[0];
      state.selectedRecordingId = null;
    } else {
      state.route = 'overview';
      state.selectedRecordingId = null;
    }
  }

  function navigate(route, recId = null, params = null) {
    let hash = route === 'recording-detail' && recId
      ? `#/recordings/${encodeURIComponent(recId)}`
      : `#/${route}`;
    if (params) {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) {
        if (v !== null && v !== undefined && v !== '') qs.set(k, String(v));
      }
      const str = qs.toString();
      if (str) hash += `?${str}`;
    }
    const alreadyHere = location.hash === hash || (
      !location.hash &&
      !recId &&
      !params &&
      route === 'overview' &&
      state.route === 'overview'
    );
    if (alreadyHere) return;
    location.hash = hash;
  }

  function highlightNav(instant = false) {
    const active = state.route === 'recording-detail' ? 'recordings' : state.route;
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.route === active);
    });
    requestAnimationFrame(() => UI.syncNavSlider(instant));
  }

  async function loadBootstrap() {
    const [statusData, guildsData] = await Promise.all([api('/api/status'), api('/api/guilds')]);
    state.status = statusData;
    state.guilds = guildsData.guilds || [];

    const online = statusData.botTag !== 'Offline';
    $('botStatusDot')?.classList.toggle('online', online);
    $('botStatusPulse')?.classList.toggle('online', online);
    $('botMeta').textContent = statusData.botTag || 'Offline';
    if ($('botPing')) {
      $('botPing').textContent = statusData.pingMs >= 0 ? `${statusData.pingMs}ms` : 'offline';
    }
    const livePill = $('liveNavPill');
    if (livePill) {
      const activeCount = (statusData.activeRecordings || []).length;
      livePill.classList.toggle('hidden', activeCount === 0);
      if (activeCount > 0) livePill.textContent = activeCount > 1 ? `${activeCount} Live` : 'Live';
    }

    const select = $('guildSelect');
    const prev = state.selectedGuildId;
    select.innerHTML = `<option value="">All servers (${state.guilds.length})</option>` +
      state.guilds.map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('');
    if (prev && state.guilds.some(g => g.id === prev)) {
      select.value = prev;
    } else if (!prev && state.guilds.length === 1) {
      state.selectedGuildId = state.guilds[0].id;
      select.value = state.selectedGuildId;
    }
    UI.enhanceSelect(select);
  }

  // ---- Interactive Floating Tooltip for SVG Graphs ----
  function bindChartTooltips(root = $('viewRoot')) {
    const tip = $('chartTooltip');
    if (!tip || !root) return;
    root.querySelectorAll('[data-tip-title]').forEach(el => {
      el.addEventListener('pointerenter', (e) => {
        tip.innerHTML = `<div class="chart-tooltip-title">${esc(el.dataset.tipTitle)}</div><div class="chart-tooltip-meta">${esc(el.dataset.tipMeta || '')}</div>`;
        tip.style.left = `${e.clientX}px`;
        tip.style.top = `${e.clientY}px`;
        tip.classList.remove('hidden');
      });
      el.addEventListener('pointermove', (e) => {
        tip.style.left = `${e.clientX}px`;
        tip.style.top = `${e.clientY}px`;
      });
      el.addEventListener('pointerleave', () => {
        tip.classList.add('hidden');
      });
    });
  }

  function smoothPath(pts) {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const cx = ((p0.x + p1.x) / 2).toFixed(1);
      d += ` C${cx},${p0.y.toFixed(1)} ${cx},${p1.y.toFixed(1)} ${p1.x.toFixed(1)},${p1.y.toFixed(1)}`;
    }
    return d;
  }

  // ---- SVG Charts ----
  function renderDailyChartSvg(daily, metric) {
    if (!daily || daily.length === 0) return '<p class="muted">No activity data yet</p>';
    const vals = daily.map(d => Number(d[metric]) || 0);
    const maxVal = Math.max(1, ...vals);
    const unitLabel = { recordings: 'call(s)', durationMin: 'min', offices: 'office(s)', skeletons: 'skeleton(s)' }[metric] || '';
    const w = 740, h = 232, padL = 36, padR = 12, padT = 18, padB = 30;
    const cw = w - padL - padR, ch = h - padT - padB;
    const gap = 5;
    const bw = Math.max(5, (cw - gap * (daily.length - 1)) / daily.length);

    const gridTicks = maxVal < 2 ? [0, 1] : [0, 0.5, 1];
    const grid = gridTicks.map(f => {
      const y = padT + ch * (1 - f);
      const val = Math.round(maxVal * f);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + cw}" y2="${y.toFixed(1)}" stroke="var(--hairline)" stroke-width="1" ${f > 0 ? 'stroke-dasharray="3 4"' : ''} />
              <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="10.5" font-family="JetBrains Mono, monospace">${val}</text>`;
    }).join('');

    const bars = daily.map((d, i) => {
      const v = Number(d[metric]) || 0;
      const ratio = v / maxVal;
      const bh = v > 0 ? Math.max(6, ratio * ch) : 2;
      const x = padL + i * (bw + gap);
      const y = padT + ch - bh;
      const fill = v === 0 ? 'var(--raised)' : 'url(#dailyBarGrad)';
      const op = v === 0 ? 0.65 : (0.55 + ratio * 0.45).toFixed(2);
      return `<rect class="chart-bar-hit" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${fill}" opacity="${op}" data-tip-title="${esc(d.date)}" data-tip-meta="${v} ${unitLabel} · ${d.recordings} calls · ${d.durationMin}m" />`;
    }).join('');

    const labelIndices = [0, Math.floor(daily.length / 3), Math.floor((daily.length * 2) / 3), daily.length - 1];
    const labels = [...new Set(labelIndices)].map(i => {
      const x = padL + i * (bw + gap) + bw / 2;
      const anchor = i === 0 ? 'start' : i === daily.length - 1 ? 'end' : 'middle';
      return `<text x="${x.toFixed(1)}" y="${h - 8}" text-anchor="${anchor}" fill="var(--text-muted)" font-size="10.5" font-family="JetBrains Mono, monospace">${daily[i].date.slice(5)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${w} ${h}" class="svg-chart">
      <defs>
        <linearGradient id="dailyBarGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.86" />
          <stop offset="100%" stop-color="var(--series-3)" stop-opacity="0.38" />
        </linearGradient>
      </defs>
      ${grid}${bars}${labels}
    </svg>`;
  }

  function renderSentimentChartSvg(trend) {
    if (!trend || trend.length < 2) {
      return '<p class="muted">Record at least 2 calls with AI analysis to plot sentiment trend</p>';
    }
    const w = 680, h = 200, padL = 34, padR = 18, padT = 18, padB = 30;
    const cw = w - padL - padR, ch = h - padT - padB;
    const step = cw / (trend.length - 1);

    const grid = [0, 50, 100].map(score => {
      const y = padT + ch * (1 - score / 100);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + cw}" y2="${y.toFixed(1)}" stroke="var(--hairline)" stroke-width="1" ${score > 0 ? 'stroke-dasharray="3 4"' : ''} />
              <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="10.5" font-family="JetBrains Mono, monospace">${score}</text>`;
    }).join('');

    const pts = trend.map((pt, i) => ({
      x: padL + i * step,
      y: padT + ch * (1 - Math.min(100, Math.max(0, pt.score)) / 100),
      pt
    }));

    const line = smoothPath(pts);
    const baselineY = (padT + ch).toFixed(1);
    const area = `${line} L${pts[pts.length - 1].x.toFixed(1)},${baselineY} L${pts[0].x.toFixed(1)},${baselineY} Z`;

    const dots = pts.map(p => `
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="8" fill="var(--accent)" fill-opacity="0.12" pointer-events="none" />
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="var(--surface)" stroke="var(--accent)" stroke-width="2" class="sentiment-dot" data-rec-id="${esc(p.pt.id)}" data-tip-title="${esc(p.pt.title)}" data-tip-meta="${p.pt.date} · ${p.pt.score}/100 · ${esc(p.pt.tone)}" />
    `).join('');

    const xLabels = [0, trend.length - 1].map(i => {
      const p = pts[i];
      return `<text x="${p.x.toFixed(1)}" y="${h - 8}" text-anchor="${i === 0 ? 'start' : 'end'}" fill="var(--text-muted)" font-size="10.5" font-family="JetBrains Mono, monospace">${trend[i].date}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${w} ${h}" class="svg-chart">
      <defs>
        <linearGradient id="sentAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.22" />
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0" />
        </linearGradient>
      </defs>
      ${grid}
      <path d="${area}" fill="url(#sentAreaGrad)" />
      <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}${xLabels}
    </svg>`;
  }

  function renderCallActivitySvg(segments, totalSec, markers) {
    const bucketsCount = 32;
    const dur = Math.max(10, totalSec || 10);
    const size = dur / bucketsCount;
    const buckets = new Array(bucketsCount).fill(0);

    for (const seg of segments || []) {
      const s = Math.max(0, Number(seg.start) || 0);
      const e = Math.max(s + 0.5, Number(seg.end) || s + 0.5);
      const b0 = Math.min(bucketsCount - 1, Math.floor(s / size));
      const b1 = Math.min(bucketsCount - 1, Math.floor(e / size));
      for (let b = b0; b <= b1; b++) {
        buckets[b] += Math.max(0, Math.min(e, (b + 1) * size) - Math.max(s, b * size));
      }
    }

    const maxVal = Math.max(1, ...buckets);
    const w = 680, h = 216, padX = 12, padT = 22, padB = 28;
    const cw = w - padX * 2, ch = h - padT - padB;
    const gap = 4;
    const bw = Math.max(4, (cw - gap * (bucketsCount - 1)) / bucketsCount);

    const grid = [0, 0.5, 1].map(f => {
      const y = padT + ch * (1 - f);
      return `<line x1="${padX}" y1="${y.toFixed(1)}" x2="${padX + cw}" y2="${y.toFixed(1)}" stroke="var(--hairline)" stroke-width="1" ${f > 0 ? 'stroke-dasharray="3 4"' : ''} />`;
    }).join('');

    const pts = [];
    const bars = buckets.map((val, i) => {
      const r = val / maxVal;
      const bh = Math.max(val > 0 ? 4 : 1, r * ch);
      const x = padX + i * (bw + gap);
      const y = padT + ch - bh;
      pts.push({ x: x + bw / 2, y });
      const op = val > 0 ? (0.35 + r * 0.55).toFixed(2) : '0.25';
      return `<rect class="chart-bar-hit" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="2.5" fill="url(#callActGrad)" opacity="${op}" data-tip-title="${fmtSec(i * size)} – ${fmtSec((i + 1) * size)}" data-tip-meta="${Math.round(val)}s active speech" />`;
    }).join('');

    const curve = smoothPath(pts);

    const pins = (markers || []).map(m => {
      const ratio = Math.min(1, Math.max(0, (Number(m.timestamp_sec) || 0) / dur));
      const x = padX + ratio * cw;
      return `<line x1="${x.toFixed(1)}" y1="${padT - 8}" x2="${x.toFixed(1)}" y2="${padT + ch}" stroke="var(--node-bookmark)" stroke-width="1.2" stroke-dasharray="3 3" opacity="0.7" />
              <circle cx="${x.toFixed(1)}" cy="${padT - 8}" r="4" fill="var(--surface)" stroke="var(--node-bookmark)" stroke-width="1.8" data-tip-title="${esc(m.label)}" data-tip-meta="${esc(m.timestamp_str)}${m.note ? ` · ${esc(m.note.slice(0, 60))}` : ''}" />`;
    }).join('');

    const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const x = padX + f * cw;
      const anchor = f === 0 ? 'start' : f === 1 ? 'end' : 'middle';
      return `<text x="${x.toFixed(1)}" y="${h - 8}" text-anchor="${anchor}" fill="var(--text-muted)" font-size="10.5" font-family="JetBrains Mono, monospace">${fmtSec(dur * f)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${w} ${h}" class="svg-chart">
      <defs>
        <linearGradient id="callActGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.82" />
          <stop offset="100%" stop-color="var(--series-4)" stop-opacity="0.32" />
        </linearGradient>
      </defs>
      ${grid}${bars}
      <path d="${curve}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-opacity="0.7" pointer-events="none" />
      ${pins}${ticks}
    </svg>`;
  }

  function buildSingleCallGraphData(rec) {
    const analysis = rec.analysis || {};
    const nodes = [];
    const edges = [];
    const seen = new Set();

    const callId = `call:${rec.id}`;
    nodes.push({
      id: callId,
      type: 'call',
      label: rec.title,
      meta: `#${rec.channel_name || 'voice'} · ${rec.duration_str}`,
      summary: rec.overview || '',
      weight: 4
    });
    seen.add(callId);

    for (const p of rec.participants || []) {
      const id = `speaker:${p.display_name.toLowerCase()}`;
      if (!seen.has(id)) {
        seen.add(id);
        nodes.push({
          id,
          type: 'speaker',
          label: p.display_name,
          meta: `${p.share_pct}% share · ${fmtSec(p.talk_sec)}${p.role ? ` · ${p.role}` : ''}`,
          summary: p.summary || '',
          weight: Math.max(1, Math.round((p.share_pct || 20) / 15))
        });
      }
      edges.push({ source: id, target: callId, relation: 'spoke_in' });
    }

    for (const tp of analysis.topics || []) {
      if (!tp?.name) continue;
      const id = `topic:${tp.name.toLowerCase()}`;
      if (!seen.has(id)) {
        seen.add(id);
        nodes.push({
          id,
          type: 'topic',
          label: tp.name,
          meta: `${tp.timeRange || ''}${tp.tag ? ` · ${tp.tag}` : ''}`.replace(/^ · /, ''),
          summary: tp.summary || '',
          weight: 2
        });
      }
      edges.push({ source: callId, target: id, relation: 'discussed' });
    }

    (analysis.decisions || []).forEach((d, idx) => {
      if (!d?.decision) return;
      const id = `decision:${idx}`;
      nodes.push({
        id,
        type: 'decision',
        label: d.decision,
        meta: `${d.owner || 'Team'}${d.timestamp ? ` · ${d.timestamp}` : ''}`,
        summary: d.context || '',
        weight: 2
      });
      edges.push({ source: callId, target: id, relation: 'decided' });
      if (d.owner) {
        const spId = `speaker:${d.owner.toLowerCase()}`;
        if (seen.has(spId)) edges.push({ source: spId, target: id, relation: 'owns' });
      }
    });

    for (const m of rec.markers || []) {
      const id = `bookmark:${m.id}`;
      nodes.push({
        id,
        type: 'bookmark',
        label: m.label,
        meta: `${m.timestamp_str}${m.pinned ? ' · Saved' : ''}`,
        summary: m.note || '',
        recordingId: rec.id,
        timestampSec: m.timestamp_sec,
        weight: m.pinned ? 2 : 1
      });
      edges.push({ source: callId, target: id, relation: 'bookmarked' });
      if (m.marked_by) {
        const spId = `speaker:${m.marked_by.toLowerCase()}`;
        if (seen.has(spId)) edges.push({ source: spId, target: id, relation: 'marked' });
      }
    }

    return { nodes, edges };
  }

  // ---- View: Overview ----
  async function renderOverview() {
    const gid = state.selectedGuildId;
    const qs = `?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}days=${state.chartDays}`;
    const [analytics, recentRecs, savedBms] = await Promise.all([
      api(`/api/analytics${qs}`),
      api(`/api/recordings?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}limit=5`),
      api(`/api/bookmarks?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}pinned=true&limit=6`)
    ]);

    const s = analytics.summary;
    const activeRecs = (state.status?.activeRecordings || []).filter(r => !gid || r.guildId === gid);

    const liveBannerHtml = activeRecs.map(r => `
      <div class="live-banner">
        <div>
          <div class="item-title head-with-icon">${UI.icon('radio', { size: 18 })}<span>${r.paused ? 'Recording paused' : 'Recording live'} · #${esc(r.channelName)}</span></div>
          <div class="page-sub mono">${esc(r.guildName)} · ${esc(r.durationStr)} · ${r.participants} participant(s) · ${r.markers} live bookmark(s)</div>
        </div>
        <div class="row-gap">
          <button class="btn btn-secondary btn-sm" data-open-live="1">${UI.icon('bookmark', { size: 16 })}<span>Live bookmarks</span></button>
          <button class="btn btn-secondary btn-sm" data-live-rec="${esc(r.guildId)}" data-act="${r.paused ? 'resume' : 'pause'}">${UI.icon(r.paused ? 'play' : 'pause', { size: 16 })}<span>${r.paused ? 'Resume' : 'Pause'}</span></button>
          <button class="btn btn-secondary btn-sm" data-live-rec="${esc(r.guildId)}" data-act="mark">${UI.icon('pin', { size: 16 })}<span>Mark</span></button>
          <button class="btn btn-primary btn-sm" data-live-rec="${esc(r.guildId)}" data-act="stop">${UI.icon('stop', { size: 16 })}<span>Stop</span></button>
        </div>
      </div>
    `).join('');

    const maxTalk = Math.max(1, ...(analytics.topSpeakers || []).map(x => Number(x.total_talk_sec) || 0));
    const speakersHtml = (analytics.topSpeakers || []).length > 0
      ? analytics.topSpeakers.map((sp, i) => {
          const pct = Math.round(((Number(sp.total_talk_sec) || 0) / maxTalk) * 100);
          return `<div class="share-row">
            <div class="share-top">
              <span class="share-name"><span class="swatch" style="background:${SERIES[i % SERIES.length]}"></span>${esc(sp.display_name)}</span>
              <span class="mono muted">${fmtSec(sp.total_talk_sec)} · ${sp.calls} call(s)</span>
            </div>
            <div class="share-track"><div class="share-fill" style="width:${pct}%;background:${SERIES[i % SERIES.length]}"></div></div>
          </div>`;
        }).join('')
      : '<p class="muted">No speaker data yet</p>';

    const savedBmHtml = (savedBms.items || []).length > 0
      ? savedBms.items.map(bm => `
          <div class="bm-card pinned">
            <div class="row-between">
              <button type="button" class="btn btn-secondary btn-sm mono" data-jump-bm="${esc(bm.recording_id)}" data-jump-sec="${bm.timestamp_sec}">
                ${UI.icon('clock', { size: 15 })}
                <span>${esc(bm.timestamp_str)}</span>
              </button>
              <div class="row-gap">
                <span class="tag">${esc(bm.recording_title)}</span>
                <button type="button" class="btn btn-secondary btn-sm" data-unpin-bm="${bm.id}" data-unpin-rec="${esc(bm.recording_id)}" title="Unpin from Dashboard">
                  ${UI.icon('x', { size: 15 })}
                </button>
              </div>
            </div>
            <div class="item-title">${esc(bm.label)}</div>
            ${bm.note ? `<div class="bm-note">${esc(bm.note)}</div>` : ''}
          </div>
        `).join('')
      : `<div class="empty-state" style="padding:24px 16px">
          ${UI.icon('pin', { size: 30 })}
          <div>No bookmarks pinned to the Dashboard yet</div>
          <div class="muted" style="font-size:12px">Open any call or live recording and click Save to Dashboard on a bookmark.</div>
        </div>`;

    const recentHtml = (recentRecs.items || []).length > 0
      ? recentRecs.items.map(r => `
          <div class="list-row clickable" data-open-rec="${esc(r.id)}">
            <div class="row-between">
              <span class="item-title head-with-icon">${UI.icon('headphones', { size: 18 })}<span>${esc(r.title)}</span></span>
              <div class="tag-row">
                <span class="tag mono">${esc(r.duration_str)}</span>
                <span class="tag tag-strong">${esc(r.overall_tone || 'Neutral')}</span>
              </div>
            </div>
            <div class="page-sub mono">#${esc(r.channel_name || 'Voice')} · ${fmtDate(r.recorded_at)} · ${r.participant_count} participant(s) · ${r.marker_count} bookmark(s) · ${r.sentiment_score}/100</div>
          </div>
        `).join('')
      : `<div class="empty-state">${UI.icon('headphones', { size: 30 })}<span>No recordings stored yet</span></div>`;

    const prov = state.status?.providers || {};

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="head-with-icon">${UI.icon('home', { size: 22 })}<span>Overview</span></h1>
          <div class="page-sub">Voice activity, call intelligence, saved bookmarks, and system health</div>
        </div>
        <div class="page-head-actions">
          <div class="segmented">
            <button class="filter-btn ${state.chartDays === 14 ? 'active' : ''}" data-days="14" type="button">14d</button>
            <button class="filter-btn ${state.chartDays === 30 ? 'active' : ''}" data-days="30" type="button">30d</button>
          </div>
          <button class="btn btn-secondary" id="openGraphBtn">${UI.icon('globe', { size: 16 })}<span>Knowledge</span></button>
          <button class="btn btn-primary" id="refreshBtn">${UI.icon('reset', { size: 16 })}<span>Refresh</span></button>
        </div>
      </div>

      ${liveBannerHtml}

      <section class="kpi-row">
        <div class="kpi">
          <span class="kpi-label head-with-icon">${UI.icon('headphones', { size: 20 })}<span>Total recordings</span></span>
          <span class="kpi-value mono">${s.totalRecordings}</span>
          <span class="kpi-sub">${fmtHours(s.totalDurationSec)} archived</span>
        </div>
        <div class="kpi">
          <span class="kpi-label head-with-icon">${UI.icon('message', { size: 20 })}<span>Words transcribed</span></span>
          <span class="kpi-value mono">${Number(s.totalWords).toLocaleString('en-US')}</span>
          <span class="kpi-sub">Avg sentiment ${s.avgSentiment}/100</span>
        </div>
        <div class="kpi">
          <span class="kpi-label head-with-icon">${UI.icon('flash', { size: 20 })}<span>Dynamic channels (${state.chartDays}d)</span></span>
          <span class="kpi-value mono">${s.officesCreated + s.skeletonsCreated}</span>
          <span class="kpi-sub">${s.officesCreated} offices · ${s.skeletonsCreated} skeletons</span>
        </div>
        <div class="kpi">
          <span class="kpi-label head-with-icon">${UI.icon('headset', { size: 20 })}<span>Live now</span></span>
          <span class="kpi-value mono">${state.status?.activeOffices || 0}</span>
          <span class="kpi-sub">Offices · ${state.status?.activeSkeletons || 0} skeletons</span>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="head-with-icon">${UI.icon('activity', { size: 16 })}<span>Activity over time</span></h2>
          <div class="segmented">
            ${['recordings', 'durationMin', 'offices', 'skeletons'].map(m => {
              const label = { recordings: 'Calls', durationMin: 'Minutes', offices: 'Offices', skeletons: 'Skeletons' }[m];
              return `<button class="filter-btn ${state.chartMetric === m ? 'active' : ''}" data-metric="${m}" type="button">${label}</button>`;
            }).join('')}
          </div>
        </div>
        <div class="split-2-1">
          <div id="dailyChartHost">${renderDailyChartSvg(analytics.daily, state.chartMetric)}</div>
          <div class="aside-col">
            <h3 class="head-with-icon">${UI.icon('trophy', { size: 15 })}<span>Top speakers</span></h3>
            ${speakersHtml}
          </div>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="head-with-icon">${UI.icon('pin', { size: 16 })}<span>Saved bookmarks</span></h2>
          <button class="btn btn-secondary btn-sm" id="viewAllBookmarksBtn">${UI.icon('bookmark', { size: 16 })}<span>Manage bookmarks</span></button>
        </div>
        <div class="grid-2">${savedBmHtml}</div>
      </section>

      <div class="grid-2">
        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('star', { size: 16 })}<span>Sentiment trend</span></h2><span class="tag mono">Click point to open call</span></div>
          ${renderSentimentChartSvg(analytics.sentimentTrend)}
        </section>

        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('bot', { size: 16 })}<span>System &amp; providers</span></h2></div>
          <div class="stack">
            <div class="kv-row"><span>Bot</span><span class="mono">${esc(state.status?.botTag || 'Offline')}</span></div>
            <div class="kv-row"><span>Servers</span><span class="mono">${state.status?.guildCount || 0}</span></div>
            <div class="kv-row"><span>Transcription AI</span><span>${esc(prov.transcription || 'Disabled')}</span></div>
            <div class="kv-row"><span>Analysis AI</span><span>${esc(prov.summary || 'Disabled')}</span></div>
            <div class="kv-row"><span>S3 object storage</span><span>${prov.s3 ? 'Configured' : 'Not configured'}</span></div>
          </div>
        </section>
      </div>

      <section class="section">
        <div class="section-head">
          <h2 class="head-with-icon">${UI.icon('clock', { size: 16 })}<span>Recent recordings</span></h2>
          <button class="btn btn-secondary btn-sm" id="viewAllRecsBtn">View all</button>
        </div>
        <div class="stack">${recentHtml}</div>
      </section>
    `;

    $('refreshBtn').onclick = () => renderCurrentRoute();
    $('viewAllRecsBtn').onclick = () => navigate('recordings');
    $('viewAllBookmarksBtn').onclick = () => navigate('bookmarks');
    $('openGraphBtn').onclick = () => navigate('knowledge');
    document.querySelectorAll('[data-open-live]').forEach(btn => { btn.onclick = () => navigate('live'); });
    UI.enhanceSlidingGroups($('viewRoot'));
    document.querySelectorAll('[data-metric]').forEach(btn => {
      btn.onclick = () => {
        state.chartMetric = btn.dataset.metric;
        const seg = btn.closest('.segmented');
        seg?.querySelectorAll('[data-metric]').forEach(b => b.classList.toggle('active', b === btn));
        seg?._syncIndicator?.();
        const host = $('dailyChartHost');
        if (host) {
          host.innerHTML = renderDailyChartSvg(analytics.daily, state.chartMetric);
          bindChartTooltips(host);
        }
      };
    });
    document.querySelectorAll('[data-days]').forEach(btn => {
      btn.onclick = () => {
        const nextDays = Number(btn.dataset.days);
        if (nextDays === state.chartDays) return;
        state.chartDays = nextDays;
        const seg = btn.closest('.segmented');
        seg?.querySelectorAll('[data-days]').forEach(b => b.classList.toggle('active', b === btn));
        seg?._syncIndicator?.();
        setTimeout(() => renderOverview(), 190);
      };
    });
    document.querySelectorAll('[data-open-rec]').forEach(el => {
      el.onclick = () => navigate('recording-detail', el.dataset.openRec);
    });
    document.querySelectorAll('.sentiment-dot').forEach(el => {
      el.onclick = () => navigate('recording-detail', el.dataset.recId);
    });
    document.querySelectorAll('[data-jump-bm]').forEach(btn => {
      btn.onclick = () => navigate('recording-detail', btn.dataset.jumpBm, { t: btn.dataset.jumpSec });
    });
    document.querySelectorAll('[data-unpin-bm]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/recordings/${encodeURIComponent(btn.dataset.unpinRec)}/markers/${btn.dataset.unpinBm}`, {
          method: 'PATCH',
          body: { pinned: false }
        });
        showToast('Removed from Dashboard');
        renderOverview();
      };
    });
    bindLiveRecButtons();
    bindChartTooltips();
  }

  // ---- View: Recordings Explorer (with Transcript Word Search & Multi-Select Filters) ----
  async function renderRecordings() {
    const gid = state.selectedGuildId;
    const buildQuery = () => {
      const qs = new URLSearchParams();
      if (gid) qs.set('guildId', gid);
      if (state.recSearch) qs.set('search', state.recSearch);
      if (state.recSpeakers.length > 0) qs.set('speaker', state.recSpeakers.join(','));
      if (state.recModes.length > 0) qs.set('mode', state.recModes.join(','));
      if (state.recTones.length > 0) qs.set('tone', state.recTones.join(','));
      if (state.recDate) {
        const days = Number(state.recDate);
        if (days > 0) qs.set('from', String(Date.now() - days * 86400000));
      }
      qs.set('limit', '50');
      return qs.toString();
    };

    const [data, analytics] = await Promise.all([
      api(`/api/recordings?${buildQuery()}`),
      api(`/api/analytics?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}days=90`).catch(() => ({ topSpeakers: [] }))
    ]);

    const speakerOptions = [...new Set((analytics.topSpeakers || []).map(s => s.display_name).filter(Boolean))];
    const modeOptions = [
      { value: 'on-demand', label: 'On-demand' },
      { value: 'manual', label: 'Manual' },
      { value: 'auto', label: 'Auto-record' }
    ];
    const toneOptions = ['Constructive', 'Collaborative', 'Focused', 'Positive', 'Analytical', 'Energetic', 'Neutral', 'Concerned'];

    const hasFilters = () => Boolean(
      state.recSearch || state.recSpeakers.length || state.recDate || state.recModes.length || state.recTones.length
    );

    const buildListHtml = (resData) => (resData.items || []).length > 0
      ? resData.items.map(r => {
          const snippetsHtml = (r.matchedSnippets || []).length > 0
            ? `<div class="snippet-list">
                ${r.matchedSnippets.map(sn => `
                  <div class="snippet-row" data-snippet-rec="${esc(r.id)}" data-snippet-sec="${sn.start}">
                    <span class="tag mono">${fmtSec(sn.start)}</span>
                    ${sn.speaker ? `<strong style="color:var(--text-primary)">${esc(sn.speaker)}:</strong>` : ''}
                    <span>${UI.highlightText(sn.text, state.recSearch)}</span>
                  </div>
                `).join('')}
              </div>`
            : '';

          return `
            <div class="list-row clickable" data-open-rec="${esc(r.id)}">
              <div class="row-between">
                <span class="item-title head-with-icon">${UI.icon('headphones', { size: 18 })}<span>${UI.highlightText(r.title, state.recSearch)}</span></span>
                <div class="tag-row">
                  <span class="tag">${esc(r.mode || 'auto')}</span>
                  <span class="tag mono">${esc(r.duration_str)}</span>
                  <span class="tag mono">${r.sentiment_score}/100</span>
                  <span class="tag tag-strong">${esc(r.overall_tone || 'Neutral')}</span>
                </div>
              </div>
              ${r.overview ? `<p class="body-muted">${UI.highlightText(r.overview, state.recSearch)}</p>` : ''}
              ${snippetsHtml}
              <div class="page-sub mono">#${esc(r.channel_name || 'Voice')} · ${fmtDate(r.recorded_at)} · ${r.participant_count} speaker(s) · ${r.marker_count} bookmark(s) · ${esc(r.storage_mode)}</div>
            </div>
          `;
        }).join('')
      : `<div class="empty-state">
          ${UI.icon('search', { size: 30 })}
          <div>No recordings match the current filters</div>
          ${hasFilters() ? '<button class="btn btn-secondary btn-sm" id="clearRecFiltersEmpty">Reset filters</button>' : ''}
        </div>`;

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="head-with-icon">${UI.icon('headphones', { size: 26 })}<span>Recordings</span></h1>
          <div class="page-sub" id="recSubCount">${data.total} call(s) matched · Multi-select filters by speaker, mode, tone, date, or transcript words</div>
        </div>
        <button class="btn btn-secondary btn-sm ${hasFilters() ? '' : 'hidden'}" id="clearRecFiltersBtn">${UI.icon('x', { size: 15 })}<span>Reset filters</span></button>
      </div>

      <div class="filter-bar">
        <div class="input-icon-wrap" style="flex:2;min-width:220px">
          <span class="input-icon">${UI.icon('search', { size: 16 })}</span>
          <input id="recSearchInput" type="search" class="input" placeholder="Search spoken words, titles, topics…" value="${esc(state.recSearch)}" />
        </div>
        <div id="recSpeakerMulti" style="width:176px"></div>
        <div style="width:152px">
          <select id="recDateSelect" class="select">
            <option value="" ${state.recDate === '' ? 'selected' : ''}>Any date</option>
            <option value="1" ${state.recDate === '1' ? 'selected' : ''}>Last 24 hours</option>
            <option value="7" ${state.recDate === '7' ? 'selected' : ''}>Last 7 days</option>
            <option value="30" ${state.recDate === '30' ? 'selected' : ''}>Last 30 days</option>
            <option value="90" ${state.recDate === '90' ? 'selected' : ''}>Last 90 days</option>
          </select>
        </div>
        <div id="recModeMulti" style="width:158px"></div>
        <div id="recToneMulti" style="width:158px"></div>
      </div>

      <div id="recListHost" class="stack">${buildListHtml(data)}</div>
    `;

    const bindListEvents = () => {
      if ($('clearRecFiltersEmpty')) $('clearRecFiltersEmpty').onclick = resetRecFilters;
      document.querySelectorAll('[data-snippet-rec]').forEach(el => {
        el.onclick = (e) => {
          e.stopPropagation();
          navigate('recording-detail', el.dataset.snippetRec, { t: el.dataset.snippetSec, q: state.recSearch });
        };
      });
      document.querySelectorAll('[data-open-rec]').forEach(el => {
        el.onclick = () => navigate('recording-detail', el.dataset.openRec, state.recSearch ? { q: state.recSearch } : null);
      });
    };

    const refreshListOnly = async () => {
      const next = await api(`/api/recordings?${buildQuery()}`);
      if ($('recListHost')) $('recListHost').innerHTML = buildListHtml(next);
      if ($('recSubCount')) $('recSubCount').textContent = `${next.total} call(s) matched · Multi-select filters by speaker, mode, tone, date, or transcript words`;
      $('clearRecFiltersBtn')?.classList.toggle('hidden', !hasFilters());
      bindListEvents();
    };

    const resetRecFilters = () => {
      state.recSearch = '';
      state.recSpeakers = [];
      state.recDate = '';
      state.recModes = [];
      state.recTones = [];
      renderRecordings();
    };

    UI.enhanceSelects($('viewRoot'));
    UI.mountMultiSelect($('recSpeakerMulti'), {
      placeholder: 'Speakers',
      options: speakerOptions,
      selected: state.recSpeakers,
      onChange: (vals) => { state.recSpeakers = vals; refreshListOnly(); }
    });
    UI.mountMultiSelect($('recModeMulti'), {
      placeholder: 'Modes',
      options: modeOptions,
      selected: state.recModes,
      onChange: (vals) => { state.recModes = vals; refreshListOnly(); }
    });
    UI.mountMultiSelect($('recToneMulti'), {
      placeholder: 'Tones',
      options: toneOptions,
      selected: state.recTones,
      onChange: (vals) => { state.recTones = vals; refreshListOnly(); }
    });

    let debounce = null;
    $('recSearchInput').addEventListener('input', (e) => {
      state.recSearch = e.target.value;
      clearTimeout(debounce);
      debounce = setTimeout(refreshListOnly, 200);
    });
    $('recDateSelect').onchange = (e) => { state.recDate = e.target.value; refreshListOnly(); };
    $('clearRecFiltersBtn').onclick = resetRecFilters;
    bindListEvents();
  }

  // ---- View: Cross-Call Knowledge ----
  async function renderKnowledge() {
    const gid = state.selectedGuildId;
    if (!Array.isArray(state.kgSelectedRecordingIds)) state.kgSelectedRecordingIds = [];

    const recsData = await api(`/api/recordings?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}limit=50`).catch(() => ({ items: [] }));
    const allRecs = recsData.items || [];
    const validIds = new Set(allRecs.map(r => r.id));
    state.kgSelectedRecordingIds = state.kgSelectedRecordingIds.filter(id => validIds.has(id));

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="head-with-icon">${UI.icon('globe', { size: 26 })}<span>Knowledge</span></h1>
          <div class="page-sub">Explore relationships between calls, speakers, recurring topics, decisions, and bookmarks</div>
        </div>
        <div class="page-head-actions">
          <div id="kgCallsFilter" class="kg-calls-filter"></div>
          <button type="button" class="btn btn-secondary btn-sm ${state.kgSelectedRecordingIds.length > 0 ? '' : 'hidden'}" id="clearKgCallsBtn">${UI.icon('x', { size: 14 })}<span>Clear</span></button>
          <button class="btn btn-secondary btn-sm" id="refreshKgBtn">${UI.icon('reset', { size: 16 })}<span>Refresh</span></button>
        </div>
      </div>

      <section class="kpi-row kpi-row-5">
        <div class="kpi"><span class="kpi-label head-with-icon"><span style="color:var(--node-call);display:inline-flex">${UI.icon('headphones', { size: 20 })}</span><span>Calls</span></span><span class="kpi-value mono" id="kgKpiCalls">—</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon"><span style="color:var(--node-speaker);display:inline-flex">${UI.icon('users', { size: 20 })}</span><span>Speakers</span></span><span class="kpi-value mono" id="kgKpiSpeakers">—</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon"><span style="color:var(--node-topic);display:inline-flex">${UI.icon('folder', { size: 20 })}</span><span>Topics</span></span><span class="kpi-value mono" id="kgKpiTopics">—</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon"><span style="color:var(--node-decision);display:inline-flex">${UI.icon('handshake', { size: 20 })}</span><span>Decisions</span></span><span class="kpi-value mono" id="kgKpiDecisions">—</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon"><span style="color:var(--node-bookmark);display:inline-flex">${UI.icon('bookmark', { size: 20 })}</span><span>Bookmarks</span></span><span class="kpi-value mono" id="kgKpiBookmarks">—</span></div>
      </section>

      <section class="section section-graph">
        <div id="globalKgHost"></div>
      </section>
    `;

    let kgReqToken = 0;
    async function refreshKnowledgeOnly() {
      const tok = ++kgReqToken;
      const qs = new URLSearchParams();
      if (gid) qs.set('guildId', gid);
      if (state.kgSelectedRecordingIds.length > 0) qs.set('recordingIds', state.kgSelectedRecordingIds.join(','));
      const graph = await api(`/api/knowledge-graph${qs.toString() ? `?${qs.toString()}` : ''}`);
      if (tok !== kgReqToken) return;
      const st = graph.stats || { calls: 0, speakers: 0, topics: 0, decisions: 0, bookmarks: 0 };
      if ($('kgKpiCalls')) $('kgKpiCalls').textContent = st.calls;
      if ($('kgKpiSpeakers')) $('kgKpiSpeakers').textContent = st.speakers;
      if ($('kgKpiTopics')) $('kgKpiTopics').textContent = st.topics;
      if ($('kgKpiDecisions')) $('kgKpiDecisions').textContent = st.decisions;
      if ($('kgKpiBookmarks')) $('kgKpiBookmarks').textContent = st.bookmarks;
      $('clearKgCallsBtn')?.classList.toggle('hidden', state.kgSelectedRecordingIds.length === 0);

      const host = $('globalKgHost');
      if (host) {
        UI.mountKnowledgeGraph(host, graph, {
          onOpenRecording: (recId, seekSec) => navigate('recording-detail', recId, seekSec ? { t: seekSec } : null)
        });
        UI.translateTree(host);
      }
    }

    const kgMulti = UI.mountMultiSelect($('kgCallsFilter'), {
      label: 'Calls',
      placeholder: UI.getLang() === 'pt' ? `Todas as calls (${allRecs.length})` : `All calls (${allRecs.length})`,
      options: allRecs.map(r => ({ value: r.id, label: `${r.title} (${r.duration_str})` })),
      selected: state.kgSelectedRecordingIds,
      onChange: (next) => {
        state.kgSelectedRecordingIds = next;
        refreshKnowledgeOnly();
      }
    });

    $('clearKgCallsBtn').onclick = () => {
      state.kgSelectedRecordingIds = [];
      kgMulti?.setSelected?.([]);
      refreshKnowledgeOnly();
    };
    $('refreshKgBtn').onclick = () => refreshKnowledgeOnly();
    UI.translateTree($('viewRoot'));
    await refreshKnowledgeOnly();
  }

  // ---- View: Bookmarks & Notes Hub ----
  async function renderBookmarks() {
    const gid = state.selectedGuildId;
    const qs = new URLSearchParams();
    if (gid) qs.set('guildId', gid);
    if (state.bmPinnedOnly) qs.set('pinned', 'true');
    if (state.bmRecordingId) qs.set('recordingId', state.bmRecordingId);
    if (state.bmSearch) qs.set('search', state.bmSearch);

    const [data, recsData] = await Promise.all([
      api(`/api/bookmarks?${qs.toString()}`),
      api(`/api/recordings?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}limit=50`).catch(() => ({ items: [] }))
    ]);
    const items = data.items || [];
    const recordings = recsData.items || [];

    const cardsHtml = items.length > 0
      ? items.map(bm => `
          <div class="bm-card ${bm.pinned ? 'pinned' : ''}" data-bm-row="${bm.id}">
            <div class="row-between">
              <div class="row-gap">
                <button type="button" class="btn btn-secondary btn-sm mono" data-bm-jump="${esc(bm.recording_id)}" data-bm-sec="${bm.timestamp_sec}">
                  ${UI.icon('clock', { size: 15 })}
                  <span>${esc(bm.timestamp_str)}</span>
                </button>
                <span class="item-title">${UI.highlightText(bm.label, state.bmSearch)}</span>
              </div>
              <div class="row-gap">
                <button type="button" class="btn btn-secondary btn-sm btn-pin ${bm.pinned ? 'pinned' : ''}" data-bm-pin="${bm.id}" data-bm-rec="${esc(bm.recording_id)}" data-bm-pinned="${bm.pinned ? '1' : '0'}">
                  ${UI.icon('pin', { size: 16 })}
                  <span>${bm.pinned ? 'Saved on Dashboard' : 'Save to Dashboard'}</span>
                </button>
                <button type="button" class="btn btn-secondary btn-sm" data-bm-edit-toggle="${bm.id}">${UI.icon('edit', { size: 16 })}<span>Note</span></button>
                <button type="button" class="btn btn-secondary btn-sm" data-bm-del="${bm.id}" data-bm-rec="${esc(bm.recording_id)}">${UI.icon('trash', { size: 16 })}</button>
              </div>
            </div>
            <div class="page-sub mono" style="margin-top:0">${esc(bm.recording_title)} · #${esc(bm.channel_name || 'Voice')} · by ${esc(bm.marked_by || 'User')}</div>
            ${bm.note ? `<div class="bm-note">${UI.highlightText(bm.note, state.bmSearch)}</div>` : ''}
            <form class="bm-note-form hidden" data-bm-note-form="${bm.id}" data-bm-rec="${esc(bm.recording_id)}">
              <input class="input" name="label" value="${esc(bm.label)}" placeholder="Bookmark label" required />
              <textarea class="textarea" name="note" placeholder="Add context, action items, or notes for this timestamp...">${esc(bm.note || '')}</textarea>
              <div class="row-gap">
                <button type="submit" class="btn btn-primary btn-sm">${UI.icon('saved', { size: 16 })}<span>Save changes</span></button>
                <button type="button" class="btn btn-secondary btn-sm" data-bm-cancel="${bm.id}">Cancel</button>
              </div>
            </form>
          </div>
        `).join('')
      : `<div class="empty-state">
          ${UI.icon('bookmark', { size: 30 })}
          <div>No bookmarks found</div>
          <div class="muted" style="font-size:12px">Add bookmarks live with /mark or inside any recording report.</div>
        </div>`;

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="head-with-icon">${UI.icon('bookmark', { size: 26 })}<span>Bookmarks &amp; notes</span></h1>
          <div class="page-sub">${items.length} bookmark(s) across calls · Pin important moments to your Overview Dashboard</div>
        </div>
        <div class="page-head-actions">
          <div class="segmented" id="bmPinSegmented">
            <button type="button" class="filter-btn ${!state.bmPinnedOnly ? 'active' : ''}" data-bm-scope="all">All bookmarks</button>
            <button type="button" class="filter-btn ${state.bmPinnedOnly ? 'active' : ''}" data-bm-scope="pinned">${UI.icon('pin', { size: 14 })}<span>Pinned</span></button>
          </div>
        </div>
      </div>

      <div class="filter-bar">
        <div class="input-icon-wrap" style="flex:1;min-width:240px">
          <span class="input-icon">${UI.icon('search', { size: 16 })}</span>
          <input id="bmSearchInput" type="search" class="input" placeholder="Search bookmarks & notes…" value="${esc(state.bmSearch)}" />
        </div>
        <div style="width:280px">
          <select id="bmCallFilter" class="select">
            <option value="" ${state.bmRecordingId === '' ? 'selected' : ''}>All calls (${recordings.length})</option>
            ${recordings.map(r => `<option value="${esc(r.id)}" ${state.bmRecordingId === r.id ? 'selected' : ''}>${esc(r.title)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="stack">${cardsHtml}</div>
    `;

    UI.enhanceSelects($('viewRoot'));
    UI.enhanceSlidingGroups($('viewRoot'));
    let debounce = null;
    $('bmSearchInput').oninput = (e) => {
      state.bmSearch = e.target.value;
      clearTimeout(debounce);
      debounce = setTimeout(() => renderBookmarks(), 220);
    };
    $('bmCallFilter').onchange = (e) => {
      state.bmRecordingId = e.target.value;
      renderBookmarks();
    };
    document.querySelectorAll('[data-bm-scope]').forEach(btn => {
      btn.onclick = () => {
        const nextPinned = btn.dataset.bmScope === 'pinned';
        if (nextPinned === state.bmPinnedOnly) return;
        state.bmPinnedOnly = nextPinned;
        const seg = btn.closest('.segmented');
        seg?.querySelectorAll('[data-bm-scope]').forEach(b => b.classList.toggle('active', b === btn));
        seg?._syncIndicator?.();
        setTimeout(() => renderBookmarks(), 160);
      };
    });
    document.querySelectorAll('[data-bm-jump]').forEach(btn => {
      btn.onclick = () => navigate('recording-detail', btn.dataset.bmJump, { t: btn.dataset.bmSec });
    });
    document.querySelectorAll('[data-bm-pin]').forEach(btn => {
      btn.onclick = async () => {
        const nextPinned = btn.dataset.bmPinned !== '1';
        await api(`/api/recordings/${encodeURIComponent(btn.dataset.bmRec)}/markers/${btn.dataset.bmPin}`, {
          method: 'PATCH',
          body: { pinned: nextPinned }
        });
        showToast(nextPinned ? 'Saved to Dashboard' : 'Unpinned from Dashboard');
        renderBookmarks();
      };
    });
    document.querySelectorAll('[data-bm-edit-toggle]').forEach(btn => {
      btn.onclick = () => {
        const form = document.querySelector(`[data-bm-note-form="${btn.dataset.bmEditToggle}"]`);
        form?.classList.toggle('hidden');
      };
    });
    document.querySelectorAll('[data-bm-cancel]').forEach(btn => {
      btn.onclick = () => {
        document.querySelector(`[data-bm-note-form="${btn.dataset.bmCancel}"]`)?.classList.add('hidden');
      };
    });
    document.querySelectorAll('[data-bm-note-form]').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const label = form.querySelector('[name="label"]').value.trim();
        const note = form.querySelector('[name="note"]').value.trim();
        await api(`/api/recordings/${encodeURIComponent(form.dataset.bmRec)}/markers/${form.dataset.bmNoteForm}`, {
          method: 'PATCH',
          body: { label, note }
        });
        showToast('Bookmark updated');
        renderBookmarks();
      };
    });
    document.querySelectorAll('[data-bm-del]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/recordings/${encodeURIComponent(btn.dataset.bmRec)}/markers/${btn.dataset.bmDel}`, { method: 'DELETE' });
        showToast('Bookmark removed');
        renderBookmarks();
      };
    });
  }

  // ---- View: Recording Detail (Report + Knowledge Graph + Recording Editor) ----
  async function renderRecordingDetail() {
    const rec = await api(`/api/recordings/${encodeURIComponent(state.selectedRecordingId)}`);
    const analysis = rec.analysis || {};
    const segments = rec.segments || [];
    const participants = rec.participants || [];
    const markers = rec.markers || [];
    const dur = Math.max(10, Number(rec.duration_sec) || segments.reduce((m, s) => Math.max(m, Number(s.end) || 0), 0));
    const hasStreamableAudio = rec.hasLocalAudio || Boolean(rec.audio_url);
    const audioSrc = hasStreamableAudio ? `/api/recordings/${encodeURIComponent(rec.id)}/audio` : '';

    const speakerColor = new Map();
    participants.forEach((p, i) => speakerColor.set(p.display_name, SERIES[i % SERIES.length]));
    for (const seg of segments) {
      if (!speakerColor.has(seg.speaker)) speakerColor.set(seg.speaker, SERIES[speakerColor.size % SERIES.length]);
    }
    const speakerNames = [...speakerColor.keys()];

    const shareHtml = participants.length > 0
      ? participants.map(p => `
          <div class="share-row">
            <div class="share-top">
              <span class="share-name"><span class="swatch" style="background:${speakerColor.get(p.display_name)}"></span>${esc(p.display_name)}</span>
              <span class="mono muted">${p.share_pct}% · ${fmtSec(p.talk_sec)}</span>
            </div>
            <div class="share-track"><div class="share-fill" style="width:${p.share_pct}%;background:${speakerColor.get(p.display_name)}"></div></div>
          </div>
        `).join('')
      : '<p class="muted">No speaker share recorded</p>';

    const pinsHtml = markers.map(m => {
      const left = Math.min(99, Math.max(0, ((Number(m.timestamp_sec) || 0) / dur) * 100));
      return `<div class="marker-pin" style="left:${left.toFixed(2)}%" title="${esc(m.timestamp_str)} — ${esc(m.label)}"></div>`;
    }).join('');

    const timelineHtml = speakerNames.length > 0
      ? speakerNames.map((name, spIdx) => {
          const color = speakerColor.get(name);
          return `<div class="tl-row">
            <div class="tl-label"><span class="swatch" style="background:${color}"></span><span>${esc(name)}</span></div>
            <div class="tl-track" data-seek-track="1" data-tl-speaker-idx="${spIdx}">
              <canvas class="tl-wave-canvas" data-tl-canvas="${spIdx}"></canvas>
              ${pinsHtml}
              <div class="playhead" data-playhead="1"></div>
            </div>
          </div>`;
        }).join('')
      : '<p class="muted">No timeline segments available</p>';

    const insightsHtml = participants.map(p => `
      <div class="subcard">
        <div class="row-between">
          <span class="share-name"><span class="swatch" style="background:${speakerColor.get(p.display_name)}"></span>${esc(p.display_name)}</span>
          <div class="tag-row">
            ${p.role ? `<span class="tag">${esc(p.role)}</span>` : ''}
            ${p.tone ? `<span class="tag tag-strong">${esc(p.tone)}</span>` : ''}
          </div>
        </div>
        <div class="metric-strip">
          <div><span class="field-label">Talk time</span><span class="mono">${fmtSec(p.talk_sec)}</span></div>
          <div><span class="field-label">Share</span><span class="mono">${p.share_pct}%</span></div>
          <div><span class="field-label">Turns</span><span class="mono">${p.turns}</span></div>
          <div><span class="field-label">Pace</span><span class="mono">${p.wpm > 0 ? `${p.wpm} wpm` : '—'}</span></div>
        </div>
        ${p.summary ? `<p class="body-muted">${esc(p.summary)}</p>` : ''}
      </div>
    `).join('');

    const topicsHtml = (analysis.topics || []).length > 0
      ? analysis.topics.map(tp => `
          <div class="list-row">
            <div class="row-between">
              <span class="item-title">${esc(tp.name)}</span>
              <div class="tag-row">${tp.timeRange ? `<span class="tag mono">${esc(tp.timeRange)}</span>` : ''}${tp.tag ? `<span class="tag">${esc(tp.tag)}</span>` : ''}</div>
            </div>
            ${tp.summary ? `<p class="body-muted">${esc(tp.summary)}</p>` : ''}
          </div>
        `).join('')
      : '<p class="muted">No topics identified</p>';

    const decisionsHtml = (analysis.decisions || []).length > 0
      ? analysis.decisions.map(d => `
          <div class="list-row decision-row">
            <div class="row-between">
              <span class="item-title">${esc(d.decision)}</span>
              <div class="tag-row">${d.owner ? `<span class="tag tag-strong">${esc(d.owner)}</span>` : ''}${d.timestamp ? `<span class="tag mono">${esc(d.timestamp)}</span>` : ''}</div>
            </div>
            ${d.context ? `<p class="body-muted">${esc(d.context)}</p>` : ''}
          </div>
        `).join('')
      : '<p class="muted">No decisions recorded</p>';

    const openQuestions = analysis.openQuestions || [];
    const overviewAside = openQuestions.length > 0
      ? `<h3>Open questions</h3><div class="stack">${openQuestions.map(q => `<div class="body-muted">— ${esc(q)}</div>`).join('')}</div>`
      : `<h3>Session snapshot</h3>
         <div class="kv-row"><span>Tone</span><span>${esc(rec.overall_tone || 'Neutral')}</span></div>
         <div class="kv-row"><span>Sentiment</span><span class="mono">${rec.sentiment_score}/100</span></div>
         <div class="kv-row"><span>Storage</span><span class="mono">${esc(rec.storage_mode)}</span></div>`;

    const markersHtml = markers.length > 0
      ? markers.map(m => `
          <div class="bm-card ${m.pinned ? 'pinned' : ''}">
            <div class="row-between">
              <div class="row-gap">
                <button type="button" class="btn btn-secondary btn-sm mono" data-seek="${m.timestamp_sec}">
                  ${UI.icon('clock', { size: 15 })}
                  <span>${esc(m.timestamp_str)}</span>
                </button>
                <span class="item-title">${esc(m.label)}</span>
                <span class="tag">${esc(m.marked_by || 'User')}</span>
              </div>
              <div class="row-gap">
                <button type="button" class="btn btn-secondary btn-sm btn-pin ${m.pinned ? 'pinned' : ''}" data-pin-marker="${m.id}" data-pinned="${m.pinned ? '1' : '0'}">
                  ${UI.icon('pin', { size: 15 })}
                  <span>${m.pinned ? 'Saved' : 'Save to Dashboard'}</span>
                </button>
                <button type="button" class="btn btn-secondary btn-sm" data-edit-marker="${m.id}">
                  ${UI.icon('edit', { size: 15 })}
                  <span>${m.note ? 'Edit note' : 'Add note'}</span>
                </button>
                <button type="button" class="btn btn-secondary btn-sm" data-del-marker="${m.id}">${UI.icon('trash', { size: 15 })}</button>
              </div>
            </div>
            ${m.note ? `<div class="bm-note">${esc(m.note)}</div>` : ''}
            <form class="bm-note-form hidden" data-marker-edit-form="${m.id}">
              <input class="input" name="label" value="${esc(m.label)}" placeholder="Bookmark label" required />
              <textarea class="textarea" name="note" placeholder="Add notes, decisions, or context for this bookmark...">${esc(m.note || '')}</textarea>
              <div class="row-gap">
                <button type="submit" class="btn btn-primary btn-sm">${UI.icon('saved', { size: 16 })}<span>Save</span></button>
                <button type="button" class="btn btn-secondary btn-sm" data-cancel-edit="${m.id}">Cancel</button>
              </div>
            </form>
          </div>
        `).join('')
      : '<p class="muted">No bookmarked timestamps yet. Add one above with notes and optionally pin it to the Dashboard.</p>';

    const transcriptHtml = segments.length > 0
      ? segments.map((seg, i) => `
          <div class="tr-line" data-idx="${i}" data-speaker="${esc(seg.speaker)}" data-start="${Number(seg.start) || 0}" data-end="${Number(seg.end) || 0}" data-raw="${esc(seg.text || '')}">
            <span class="mono muted">${fmtSec(seg.start)}</span>
            <span class="tr-speaker"><span class="swatch" style="background:${speakerColor.get(seg.speaker)}"></span>${esc(seg.speaker)}</span>
            <span class="tr-text">${esc(seg.text)}</span>
          </div>
        `).join('')
      : `<pre class="body-muted" style="white-space:pre-wrap">${esc(rec.transcript_text || 'No transcript available')}</pre>`;

    const tab = state.selectedRecordingTab;

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <button class="btn btn-secondary btn-sm" id="backRecsBtn" style="margin-bottom:10px">${UI.icon('arrowLeft', { size: 16 })}<span>Back to recordings</span></button>
          <h1>${esc(rec.title)}</h1>
          <div class="page-sub mono">#${esc(rec.channel_name || 'Voice')} · ${fmtDate(rec.recorded_at)} · ${esc(rec.ai_provider || 'No AI')}</div>
        </div>
        <div class="row-gap">
          <a class="btn btn-secondary btn-sm" href="/api/recordings/${encodeURIComponent(rec.id)}/export?format=html">${UI.icon('download', { size: 16 })}<span>HTML</span></a>
          <a class="btn btn-secondary btn-sm" href="/api/recordings/${encodeURIComponent(rec.id)}/export?format=md">${UI.icon('book', { size: 16 })}<span>Markdown</span></a>
          ${hasStreamableAudio ? `<a class="btn btn-primary btn-sm" href="${audioSrc}" target="_blank">${UI.icon('headphones', { size: 16 })}<span>Audio</span></a>` : ''}
          <button class="btn btn-secondary btn-sm" id="deleteRecBtn" type="button">${UI.icon('trash', { size: 16 })}<span>Delete</span></button>
        </div>
      </div>

      <div class="subtabs" role="tablist">
        <button type="button" class="subtab ${tab === 'report' ? 'active' : ''}" data-rec-tab="report">${UI.icon('fileText', { size: 15 })}<span>Intelligence report</span></button>
        <button type="button" class="subtab ${tab === 'graph' ? 'active' : ''}" data-rec-tab="graph">${UI.icon('globe', { size: 15 })}<span>Call knowledge graph</span></button>
        <button type="button" class="subtab ${tab === 'editor' ? 'active' : ''}" data-rec-tab="editor">${UI.icon('scissors', { size: 15 })}<span>Recording editor &amp; clip export</span></button>
      </div>

      <section class="kpi-row">
        <div class="kpi"><span class="kpi-label head-with-icon">${UI.icon('clock', { size: 20 })}<span>Duration</span></span><span class="kpi-value mono">${esc(rec.duration_str)}</span><span class="kpi-sub">${rec.pause_count} pause(s)</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon">${UI.icon('users', { size: 20 })}<span>Participants</span></span><span class="kpi-value mono">${participants.length}</span><span class="kpi-sub">${segments.length} turns</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon">${UI.icon('message', { size: 20 })}<span>Words spoken</span></span><span class="kpi-value mono">${Number(rec.word_count || 0).toLocaleString('en-US')}</span><span class="kpi-sub">${markers.length} bookmarks</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon">${UI.icon('star', { size: 20 })}<span>Sentiment</span></span><span class="kpi-value mono">${rec.sentiment_score}/100</span><span class="kpi-sub">${esc(rec.overall_tone || 'Neutral')}</span></div>
      </section>

      <!-- TAB 1: INTELLIGENCE REPORT -->
      <div id="recTabReport" class="stack ${tab === 'report' ? '' : 'hidden'}" style="gap:24px">
        <section class="section">
          <div class="split-2-1">
            <div>
              <div class="section-head"><h2 class="head-with-icon">${UI.icon('lightbulb', { size: 16 })}<span>Overview</span></h2></div>
              <p class="body-muted">${esc(rec.overview || 'No executive summary generated')}</p>
            </div>
            <div class="aside-col">${overviewAside}</div>
          </div>
        </section>

        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('activity', { size: 16 })}<span>Graph — Speaking activity</span></h2></div>
          <div class="split-2-1">
            <div>${renderCallActivitySvg(segments, dur, markers)}</div>
            <div class="aside-col"><h3>Speaking share</h3>${shareHtml}</div>
          </div>
        </section>

        <section class="section">
          <div class="section-head">
            <h2 class="head-with-icon">${UI.icon('headphones', { size: 16 })}<span>Speaker timeline</span></h2>
            <span class="tag mono">Drag timeline or click transcript to seek</span>
          </div>
          <div class="audio-bar">
            <button class="btn btn-primary btn-sm" id="playBtn" type="button">${UI.icon('play', { size: 15 })}<span id="playBtnLabel">Play</span></button>
            <input class="audio-scrubber" id="audioScrubber" type="range" min="0" max="${dur}" step="0.1" value="0" />
            <span class="mono muted" id="audioTime">00:00 / ${fmtSec(dur)}</span>
            <button class="btn btn-secondary btn-sm mono" id="speedBtn" type="button">1x</button>
            <button class="btn btn-secondary btn-sm" id="followBtn" type="button">Follow: On</button>
            <label class="btn btn-secondary btn-sm" for="localAudioInput">${UI.icon('upload', { size: 16 })}<span>Load MP3</span></label>
            <input id="localAudioInput" type="file" accept="audio/*" style="display:none" />
            <audio id="callAudio" preload="metadata" ${audioSrc ? `src="${audioSrc}"` : ''}></audio>
          </div>
          <div class="tl-axis mono">${[0, 0.25, 0.5, 0.75, 1].map(f => `<span>${fmtSec(dur * f)}</span>`).join('')}</div>
          ${timelineHtml}
        </section>

        ${participants.length > 0 ? `<section class="section"><div class="section-head"><h2 class="head-with-icon">${UI.icon('users', { size: 16 })}<span>Speaker insights</span></h2></div><div class="grid-2">${insightsHtml}</div></section>` : ''}

        <div class="grid-2">
          <section class="section"><div class="section-head"><h2 class="head-with-icon">${UI.icon('folder', { size: 16 })}<span>Topics</span></h2></div><div class="stack">${topicsHtml}</div></section>
          <section class="section"><div class="section-head"><h2 class="head-with-icon">${UI.icon('handshake', { size: 16 })}<span>Decisions</span></h2></div><div class="stack">${decisionsHtml}</div></section>
        </div>

        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('emoji', { size: 16 })}<span>Emotions &amp; tone</span></h2><span class="mono">${rec.sentiment_score} / 100 · ${esc(rec.overall_tone || 'Neutral')}</span></div>
          <div class="sentiment-bar">
            <div class="seg-pos" style="width:${rec.sentiment_positive}%"></div>
            <div class="seg-neu" style="width:${rec.sentiment_neutral}%"></div>
            <div class="seg-con" style="width:${rec.sentiment_concerned}%"></div>
          </div>
          <div class="row-gap muted" style="font-size:12px">
            <span><span class="swatch" style="background:var(--series-1)"></span> Positive ${rec.sentiment_positive}%</span>
            <span><span class="swatch" style="background:var(--series-3)"></span> Neutral ${rec.sentiment_neutral}%</span>
            <span><span class="swatch" style="background:var(--series-5)"></span> Concerned ${rec.sentiment_concerned}%</span>
          </div>
        </section>

        <section class="section">
          <div class="section-head">
            <h2 class="head-with-icon">${UI.icon('bookmark', { size: 16 })}<span>Bookmarks &amp; notes</span></h2>
            <span class="tag mono">Create post-call bookmarks, add notes &amp; pin to Dashboard</span>
          </div>
          <form id="addMarkerForm" class="stack" style="gap:10px;margin-bottom:16px">
            <div class="row-gap">
              <input id="markerTimeInput" class="input mono" style="width:116px" value="00:00" placeholder="MM:SS" title="Timestamp (MM:SS or seconds)" />
              <button type="button" class="btn btn-secondary btn-sm" id="usePlaybackTimeBtn">${UI.icon('clock', { size: 15 })}<span>Use playhead</span></button>
              <input id="markerLabelInput" class="input" style="flex:1;min-width:200px" placeholder="Bookmark title (e.g. Key architecture decision)" required />
            </div>
            <textarea id="markerNoteInput" class="textarea" placeholder="Optional notes, action items, or context for this bookmark..."></textarea>
            <div class="row-between">
              ${UI.checkboxHtml({ id: 'markerPinCb', label: 'Save to Dashboard', description: 'Pin this bookmark on your Overview Dashboard', checked: true })}
              <button type="submit" class="btn btn-primary btn-sm">${UI.icon('plus', { size: 16 })}<span>Add bookmark</span></button>
            </div>
          </form>
          <div class="stack">${markersHtml}</div>
        </section>

        <section class="section">
          <div class="section-head">
            <h2 class="head-with-icon">${UI.icon('message', { size: 16 })}<span>Transcript</span></h2>
            <span class="tag mono" id="trMatchCount">${segments.length} line(s)</span>
          </div>
          <div class="row-gap" style="margin-bottom:14px">
            <div class="input-icon-wrap" style="flex:1;min-width:220px">
              <span class="input-icon">${UI.icon('search', { size: 15 })}</span>
              <input id="trSearch" type="search" class="input" placeholder="Search words in transcript..." value="${esc(state.pendingSearchQuery)}" />
            </div>
            <button class="filter-btn active" data-filter="all" type="button">All</button>
            ${speakerNames.map(n => `<button class="filter-btn" data-filter="${esc(n)}" type="button"><span class="swatch" style="background:${speakerColor.get(n)}"></span>${esc(n)}</button>`).join('')}
          </div>
          <div class="transcript-box" id="transcriptBox">
            ${transcriptHtml}
            <div class="empty-state hidden" id="trEmpty">
              ${UI.icon('search', { size: 30 })}
              <div>No matching transcript lines</div>
              <button class="btn btn-secondary btn-sm" id="resetTrFilters" type="button">Reset filters</button>
            </div>
          </div>
        </section>
      </div>

      <!-- TAB 2: CALL KNOWLEDGE GRAPH -->
      <div id="recTabGraph" class="${tab === 'graph' ? '' : 'hidden'}">
        <section class="section section-graph">
          <div class="section-head">
            <h2 class="head-with-icon">${UI.icon('globe', { size: 16 })}<span>Call knowledge graph</span></h2>
            <span class="tag">Speakers · Topics · Decisions · Bookmarks</span>
          </div>
          <div id="callKgHost"></div>
        </section>
      </div>

      <!-- TAB 3: RECORDING EDITOR & CLIP EXPORT -->
      <div id="recTabEditor" class="${tab === 'editor' ? '' : 'hidden'}">
        <section class="section">
          <div class="section-head">
            <h2 class="head-with-icon">${UI.icon('scissors', { size: 16 })}<span>Recording editor — export excerpts</span></h2>
            <span class="tag mono">${hasStreamableAudio ? 'Audio + Transcript clipping ready' : 'Transcript / HTML / MD / JSON excerpt mode'}</span>
          </div>
          <div id="recordingEditorHost"></div>
        </section>
      </div>
    `;

    $('backRecsBtn').onclick = () => navigate('recordings');
    $('deleteRecBtn').onclick = async () => {
      const ok = await UI.confirmModal({
        title: 'Delete recording?',
        description: `Permanently delete "${rec.title}" and its transcript, bookmarks, and analytics from PostgreSQL?`,
        iconName: 'trash',
        confirmText: 'Delete recording',
        danger: true
      });
      if (!ok) return;
      await api(`/api/recordings/${encodeURIComponent(rec.id)}`, { method: 'DELETE' });
      showToast('Recording deleted');
      navigate('recordings');
    };

    // Sub-tab switcher with smooth sliding pill & panel transition
    UI.enhanceSlidingGroups($('viewRoot'));
    const subtabsBar = document.querySelector('.subtabs');
    document.querySelectorAll('[data-rec-tab]').forEach(btn => {
      btn.onclick = () => {
        state.selectedRecordingTab = btn.dataset.recTab;
        document.querySelectorAll('[data-rec-tab]').forEach(b => b.classList.toggle('active', b === btn));
        subtabsBar?._syncIndicator?.();
        const panels = { report: $('recTabReport'), graph: $('recTabGraph'), editor: $('recTabEditor') };
        for (const [k, el] of Object.entries(panels)) {
          const active = k === state.selectedRecordingTab;
          el.classList.toggle('hidden', !active);
          if (active) {
            el.classList.remove('tab-panel-anim');
            el.offsetWidth;
            el.classList.add('tab-panel-anim');
          }
        }
        if (state.selectedRecordingTab === 'graph' && !$('callKgHost').dataset.mounted) {
          $('callKgHost').dataset.mounted = '1';
          UI.mountKnowledgeGraph($('callKgHost'), buildSingleCallGraphData(rec), {
            compact: true,
            onOpenRecording: (_id, seekSec) => {
              state.selectedRecordingTab = 'report';
              document.querySelector('[data-rec-tab="report"]').click();
              if (seekSec) seekTo(seekSec);
            }
          });
        }
        if (state.selectedRecordingTab === 'editor' && !$('recordingEditorHost').dataset.mounted) {
          $('recordingEditorHost').dataset.mounted = '1';
          mountRecordingEditor($('recordingEditorHost'), rec, dur, hasStreamableAudio);
        }
      };
    });

    // Mount tab immediately if deep-linked
    if (tab === 'graph') {
      $('callKgHost').dataset.mounted = '1';
      UI.mountKnowledgeGraph($('callKgHost'), buildSingleCallGraphData(rec), { compact: true });
    } else if (tab === 'editor') {
      $('recordingEditorHost').dataset.mounted = '1';
      mountRecordingEditor($('recordingEditorHost'), rec, dur, hasStreamableAudio);
    }

    // Audio sync + drag timeline scrubbing
    const audio = $('callAudio');
    const playBtn = $('playBtn');
    const playBtnLabel = $('playBtnLabel');
    const scrubber = $('audioScrubber');
    const audioTime = $('audioTime');
    const speedBtn = $('speedBtn');
    const followBtn = $('followBtn');
    const localInput = $('localAudioInput');
    const playheads = [...document.querySelectorAll('[data-playhead]')];
    const seekTracks = [...document.querySelectorAll('[data-seek-track]')];
    const lines = [...document.querySelectorAll('.tr-line')];
    const speeds = [1, 1.25, 1.5, 2];
    let speedIdx = 0;
    let follow = true;
    let currentTime = 0;

    const getDur = () => (audio && Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : dur;

    // ---- Speaker Timeline Real Audio Waveforms (matching Recording Editor) ----
    const tlSampleCount = 260;
    let tlDecodedPeaks = null;

    function buildSpeakerWavePeaks(spIdx, name) {
      const spSegs = segments.filter(s => s.speaker === name);
      const step = dur / tlSampleCount;
      const out = new Float32Array(tlSampleCount);
      for (let i = 0; i < tlSampleCount; i++) {
        const t = (i + 0.5) * step;
        const activeSeg = spSegs.find(s => t >= (Number(s.start) || 0) && t <= Math.max((Number(s.start) || 0) + 0.5, Number(s.end) || 0));
        if (!activeSeg) {
          out[i] = 0;
          continue;
        }
        const segStart = Number(activeSeg.start) || 0;
        const segEnd = Math.max(segStart + 0.8, Number(activeSeg.end) || segStart + 0.8);
        const edgeFade = Math.min(1, (t - segStart) / 0.6, (segEnd - t) / 0.6);
        const seed = i * 0.57 + spIdx * 3.1;
        const h1 = Math.abs(Math.sin(seed * 0.72) * Math.cos(seed * 0.31 + spIdx));
        const h2 = Math.abs(Math.sin(seed * 1.85 + 0.9));
        const syllable = 0.3 + 0.7 * Math.pow(Math.sin(i * 0.42 + spIdx) * 0.5 + 0.5, 0.65);
        let amp = (0.24 + (h1 * 0.48 + h2 * 0.28) * syllable) * Math.max(0.3, edgeFade);
        if (tlDecodedPeaks) {
          amp = amp * 0.45 + tlDecodedPeaks[i] * 0.55;
        }
        out[i] = Math.min(0.95, Math.max(0.12, amp));
      }
      return out;
    }

    function drawSpeakerTimelines(playSec = currentTime) {
      const styles = getComputedStyle(document.documentElement);
      const accentColor = styles.getPropertyValue('--accent').trim() || '#818cf8';
      const axisColor = styles.getPropertyValue('--hairline').trim() || 'rgba(255,255,255,0.08)';
      const d = getDur();
      const progressRatio = Math.min(1, Math.max(0, playSec / d));

      speakerNames.forEach((name, spIdx) => {
        const canvas = document.querySelector(`[data-tl-canvas="${spIdx}"]`);
        if (!canvas) return;
        const track = canvas.parentElement;
        const rect = track.getBoundingClientRect();
        if (rect.width < 10) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.floor(rect.width * dpr);
        const h = Math.floor(rect.height * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);

        const midY = h / 2;
        const maxAmp = h * 0.42;

        // Subtle baseline
        ctx.strokeStyle = axisColor;
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.moveTo(0, midY);
        ctx.lineTo(w, midY);
        ctx.stroke();

        const colorVar = (speakerColor.get(name) || 'var(--series-1)').replace(/^var\((.+)\)$/, '$1');
        const spHex = styles.getPropertyValue(colorVar).trim() || '#f4f4f6';
        const peaks = buildSpeakerWavePeaks(spIdx, name);
        const stepX = w / tlSampleCount;
        const strokeW = Math.max(1 * dpr, stepX * 0.56);
        ctx.lineCap = 'round';
        ctx.lineWidth = strokeW;

        for (let i = 0; i < tlSampleCount; i++) {
          const v = peaks[i];
          if (v <= 0.01) continue;
          const x = (i + 0.5) * stepX;
          const isPlayed = playSec > 0 && (i / tlSampleCount) <= progressRatio;
          const amp = v * maxAmp;
          const topAmp = Math.max(1.5 * dpr, amp * (0.92 + 0.14 * Math.sin(i * 1.9 + spIdx)));
          const botAmp = Math.max(1.5 * dpr, amp * (0.90 + 0.14 * Math.cos(i * 2.3 + spIdx)));
          ctx.strokeStyle = isPlayed ? accentColor : spHex;
          ctx.globalAlpha = isPlayed ? 0.96 : 0.78;
          ctx.beginPath();
          ctx.moveTo(x, midY - topAmp);
          ctx.lineTo(x, midY + botAmp);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      });
    }

    requestAnimationFrame(() => drawSpeakerTimelines(currentTime));
    if (audioSrc && (window.AudioContext || window.webkitAudioContext)) {
      fetch(audioSrc, { credentials: 'same-origin' })
        .then(r => r.ok ? r.arrayBuffer() : null)
        .then(async (buf) => {
          if (!buf) return;
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          const ctx = new AudioCtx();
          try {
            const decoded = await ctx.decodeAudioData(buf.slice(0));
            const ch = decoded.getChannelData(0);
            const block = Math.max(1, Math.floor(ch.length / tlSampleCount));
            const raw = new Float32Array(tlSampleCount);
            let maxP = 0.001;
            for (let i = 0; i < tlSampleCount; i++) {
              const s = i * block;
              const e = Math.min(ch.length, s + block);
              let pk = 0;
              const stride = Math.max(1, Math.floor((e - s) / 32));
              for (let j = s; j < e; j += stride) {
                const v = Math.abs(ch[j]);
                if (v > pk) pk = v;
              }
              raw[i] = pk;
              if (pk > maxP) maxP = pk;
            }
            for (let i = 0; i < tlSampleCount; i++) raw[i] = Math.max(0.08, Math.pow(raw[i] / maxP, 0.8));
            tlDecodedPeaks = raw;
            drawSpeakerTimelines(currentTime);
          } finally {
            ctx.close?.().catch(() => {});
          }
        })
        .catch(() => {});
    }

    function syncTime(sec) {
      currentTime = sec;
      const d = getDur();
      const pct = Math.min(100, Math.max(0, (sec / d) * 100));
      scrubber.max = d;
      scrubber.value = sec;
      audioTime.textContent = `${fmtSec(sec)} / ${fmtSec(d)}`;
      playheads.forEach(p => { p.style.left = `${pct.toFixed(2)}%`; p.classList.add('visible'); });
      drawSpeakerTimelines(sec);

      let activeLine = null;
      for (const l of lines) {
        const s = Number(l.dataset.start) || 0, e = Number(l.dataset.end) || s;
        const on = sec >= s && sec <= e + 0.5;
        l.classList.toggle('playing', on);
        if (on) activeLine = l;
      }
      if (follow && activeLine && !activeLine.classList.contains('hidden')) {
        const box = $('transcriptBox');
        box.scrollTo({ top: Math.max(0, activeLine.offsetTop - box.offsetTop - box.clientHeight / 2), behavior: 'smooth' });
      }
    }
    function seekTo(sec) {
      const c = Math.min(getDur(), Math.max(0, sec));
      if (audio.src) { try { audio.currentTime = c; } catch {} }
      syncTime(c);
    }

    playBtn.onclick = () => {
      if (!audio.src) return localInput.click();
      if (audio.paused) audio.play().catch(() => localInput.click());
      else audio.pause();
    };
    audio.addEventListener('play', () => { playBtnLabel.textContent = 'Pause'; });
    audio.addEventListener('pause', () => { playBtnLabel.textContent = 'Play'; });
    audio.addEventListener('timeupdate', () => syncTime(audio.currentTime));
    scrubber.oninput = () => seekTo(Number(scrubber.value));
    speedBtn.onclick = () => { speedIdx = (speedIdx + 1) % speeds.length; speedBtn.textContent = `${speeds[speedIdx]}x`; audio.playbackRate = speeds[speedIdx]; };
    followBtn.onclick = () => { follow = !follow; followBtn.textContent = `Follow: ${follow ? 'On' : 'Off'}`; };
    localInput.onchange = (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      audio.src = URL.createObjectURL(f);
      audio.playbackRate = speeds[speedIdx];
      audio.play().catch(() => {});
    };

    for (const track of seekTracks) {
      const seekPtr = (e) => {
        const rect = track.getBoundingClientRect();
        seekTo(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * getDur());
      };
      track.addEventListener('pointerdown', (e) => { e.preventDefault(); track.classList.add('dragging'); track.setPointerCapture?.(e.pointerId); seekPtr(e); });
      track.addEventListener('pointermove', (e) => { if (track.classList.contains('dragging')) seekPtr(e); });
      const end = (e) => { track.classList.remove('dragging'); if (track.hasPointerCapture?.(e.pointerId)) track.releasePointerCapture(e.pointerId); };
      track.addEventListener('pointerup', end);
      track.addEventListener('pointercancel', end);
    }

    lines.forEach(l => { l.onclick = () => seekTo(Number(l.dataset.start) || 0); });
    document.querySelectorAll('[data-seek]').forEach(el => {
      el.onclick = () => seekTo(Number(el.dataset.seek) || 0);
    });

    $('usePlaybackTimeBtn').onclick = () => {
      $('markerTimeInput').value = fmtSec(currentTime);
    };

    $('addMarkerForm').onsubmit = async (e) => {
      e.preventDefault();
      const label = $('markerLabelInput').value.trim();
      if (!label) return;
      const timestampSec = parseTimeInput($('markerTimeInput').value, Math.floor(currentTime));
      const note = $('markerNoteInput').value.trim();
      const pinned = $('markerPinCb').checked;
      await api(`/api/recordings/${encodeURIComponent(rec.id)}/markers`, {
        method: 'POST',
        body: { timestampSec, label, note, pinned }
      });
      showToast(pinned ? `Bookmark saved to Dashboard at ${fmtSec(timestampSec)}` : `Bookmark added at ${fmtSec(timestampSec)}`);
      renderRecordingDetail();
    };

    document.querySelectorAll('[data-pin-marker]').forEach(btn => {
      btn.onclick = async () => {
        const nextPinned = btn.dataset.pinned !== '1';
        await api(`/api/recordings/${encodeURIComponent(rec.id)}/markers/${btn.dataset.pinMarker}`, {
          method: 'PATCH',
          body: { pinned: nextPinned }
        });
        showToast(nextPinned ? 'Saved to Dashboard' : 'Removed from Dashboard');
        renderRecordingDetail();
      };
    });

    document.querySelectorAll('[data-edit-marker]').forEach(btn => {
      btn.onclick = () => {
        document.querySelector(`[data-marker-edit-form="${btn.dataset.editMarker}"]`)?.classList.toggle('hidden');
      };
    });

    document.querySelectorAll('[data-cancel-edit]').forEach(btn => {
      btn.onclick = () => {
        document.querySelector(`[data-marker-edit-form="${btn.dataset.cancelEdit}"]`)?.classList.add('hidden');
      };
    });

    document.querySelectorAll('[data-marker-edit-form]').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const label = form.querySelector('[name="label"]').value.trim();
        const note = form.querySelector('[name="note"]').value.trim();
        await api(`/api/recordings/${encodeURIComponent(rec.id)}/markers/${form.dataset.markerEditForm}`, {
          method: 'PATCH',
          body: { label, note }
        });
        showToast('Bookmark note saved');
        renderRecordingDetail();
      };
    });

    document.querySelectorAll('[data-del-marker]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/recordings/${encodeURIComponent(rec.id)}/markers/${btn.dataset.delMarker}`, { method: 'DELETE' });
        showToast('Bookmark removed');
        renderRecordingDetail();
      };
    });

    // Transcript word search with <mark> highlighting & match count
    const filterBtns = [...document.querySelectorAll('#recTabReport .filter-btn')];
    let activeSpeaker = 'all';
    function applyTrFilter() {
      const rawQ = ($('trSearch').value || '').trim();
      const q = rawQ.toLowerCase();
      let vis = 0;
      let hitCount = 0;
      for (const l of lines) {
        const rawText = l.dataset.raw || '';
        const sp = l.dataset.speaker || '';
        const speakerOk = activeSpeaker === 'all' || sp === activeSpeaker;
        const textOk = !q || rawText.toLowerCase().includes(q) || sp.toLowerCase().includes(q);
        const ok = speakerOk && textOk;
        l.classList.toggle('hidden', !ok);
        const textEl = l.querySelector('.tr-text');
        if (textEl) {
          textEl.innerHTML = rawQ ? UI.highlightText(rawText, rawQ) : esc(rawText);
          if (ok && rawQ) hitCount += textEl.querySelectorAll('mark.tr-hit').length;
        }
        if (ok) vis++;
      }
      $('trMatchCount').textContent = rawQ
        ? `${vis} line(s) · ${hitCount} match(es)`
        : `${vis} line(s)`;
      if (lines.length > 0) $('trEmpty').classList.toggle('hidden', vis > 0);
    }
    $('trSearch').oninput = applyTrFilter;
    filterBtns.forEach(b => {
      b.onclick = () => {
        activeSpeaker = b.dataset.filter;
        filterBtns.forEach(x => x.classList.toggle('active', x === b));
        applyTrFilter();
      };
    });
    $('resetTrFilters').onclick = () => {
      $('trSearch').value = '';
      activeSpeaker = 'all';
      filterBtns.forEach(x => x.classList.toggle('active', x.dataset.filter === 'all'));
      applyTrFilter();
    };

    if (state.pendingSearchQuery) applyTrFilter();
    if (state.pendingSeekSec !== null) seekTo(state.pendingSeekSec);
    bindChartTooltips();
  }

  // ---- Recording Editor (Pro Real-Audio Waveform Trimmer & Clip Exporter) ----
  function mountRecordingEditor(host, rec, dur, hasStreamableAudio) {
    const segments = rec.segments || [];
    const markers = rec.markers || [];
    const topics = rec.analysis?.topics || [];
    const audioUrl = hasStreamableAudio ? `/api/recordings/${encodeURIComponent(rec.id)}/audio` : '';

    const editorState = {
      ranges: [{ start: 0, end: Math.min(dur, Math.max(10, Math.round(dur * 0.4))) }],
      activeIdx: 0,
      format: hasStreamableAudio ? 'mp3' : 'md',
      includeTranscript: true,
      includeBookmarks: true,
      includeSummary: true,
      title: `${rec.title} — Excerpt`,
      isRealWave: false
    };

    // High-resolution organic mirrored waveform (420 fine amplitude samples)
    // Uses real Web Audio decoded PCM peaks when MP3 is available, with organic speech-envelope fallback.
    const sampleCount = 420;
    const sampleStep = dur / sampleCount;

    function buildSpeechEnvelopePeaks() {
      const peaks = new Float32Array(sampleCount);
      for (let i = 0; i < sampleCount; i++) {
        const t = (i + 0.5) * sampleStep;
        const activeSeg = segments.find(s => t >= (Number(s.start) || 0) && t <= Math.max((Number(s.start) || 0) + 0.5, Number(s.end) || 0));
        // Deterministic pseudo-random harmonics for natural vocal cadence (zero straight flat blocks!)
        const h1 = Math.abs(Math.sin(i * 0.43 + 1.2) * Math.cos(i * 0.17 + 0.7));
        const h2 = Math.abs(Math.sin(i * 1.37 + 0.4));
        const h3 = Math.abs(Math.cos(i * 2.91 + 2.1));
        const syllable = 0.25 + 0.75 * Math.pow(Math.sin(i * 0.29) * 0.5 + 0.5, 0.7);
        if (activeSeg) {
          const segStart = Number(activeSeg.start) || 0;
          const segEnd = Math.max(segStart + 1, Number(activeSeg.end) || segStart + 1);
          const edgeFade = Math.min(1, (t - segStart) / 0.8, (segEnd - t) / 0.8);
          const amp = (0.18 + (h1 * 0.48 + h2 * 0.24 + h3 * 0.14) * syllable) * Math.max(0.25, edgeFade);
          peaks[i] = Math.min(0.96, Math.max(0.08, amp));
        } else {
          peaks[i] = 0.02 + h3 * 0.035;
        }
      }
      return peaks;
    }

    let waveformPeaks = buildSpeechEnvelopePeaks();
    let previewAudio = null;
    let previewRaf = null;
    let previewPlaying = false;
    let currentDrawWave = null;

    // Decode real audio PCM peaks asynchronously when streamable audio exists
    if (audioUrl && (window.AudioContext || window.webkitAudioContext)) {
      fetch(audioUrl, { credentials: 'same-origin' })
        .then(r => r.ok ? r.arrayBuffer() : null)
        .then(async (buf) => {
          if (!buf) return;
          const AudioCtx = window.AudioContext || window.webkitAudioContext;
          const ctx = new AudioCtx();
          try {
            const decoded = await ctx.decodeAudioData(buf.slice(0));
            const channel = decoded.getChannelData(0);
            const blockSize = Math.max(1, Math.floor(channel.length / sampleCount));
            const rawPeaks = new Float32Array(sampleCount);
            let maxP = 0.001;
            for (let i = 0; i < sampleCount; i++) {
              const start = i * blockSize;
              const end = Math.min(channel.length, start + blockSize);
              let sumSq = 0;
              let peak = 0;
              const stride = Math.max(1, Math.floor((end - start) / 48));
              let count = 0;
              for (let j = start; j < end; j += stride) {
                const v = Math.abs(channel[j]);
                if (v > peak) peak = v;
                sumSq += v * v;
                count++;
              }
              const rms = Math.sqrt(sumSq / Math.max(1, count));
              const mixed = peak * 0.65 + rms * 0.35;
              rawPeaks[i] = mixed;
              if (mixed > maxP) maxP = mixed;
            }
            // If the audio is a constant test tone (very low variance), modulate gently with speech segments
            let minP = maxP;
            for (let i = 0; i < sampleCount; i++) if (rawPeaks[i] < minP) minP = rawPeaks[i];
            const dynamicRange = (maxP - minP) / maxP;
            if (dynamicRange > 0.25) {
              for (let i = 0; i < sampleCount; i++) {
                rawPeaks[i] = Math.max(0.03, Math.pow(rawPeaks[i] / maxP, 0.78));
              }
              waveformPeaks = rawPeaks;
              editorState.isRealWave = true;
            } else {
              // Blend real decoded energy with speech envelope so synthetic demo MP3 still shows organic vocal contours
              const env = buildSpeechEnvelopePeaks();
              for (let i = 0; i < sampleCount; i++) {
                waveformPeaks[i] = Math.min(0.96, env[i] * (0.85 + 0.15 * (rawPeaks[i] / maxP)));
              }
              editorState.isRealWave = true;
            }
            if (currentDrawWave) currentDrawWave();
          } finally {
            ctx.close?.().catch(() => {});
          }
        })
        .catch(() => {});
    }

    function fmtClockMs(sec) {
      const s = Math.max(0, Number(sec) || 0);
      const m = Math.floor(s / 60);
      const r = Math.floor(s % 60);
      const cs = Math.floor((s - Math.floor(s)) * 100);
      return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
    }

    function stopPreview() {
      previewPlaying = false;
      if (previewRaf) cancelAnimationFrame(previewRaf);
      previewRaf = null;
      if (previewAudio) {
        try { previewAudio.pause(); } catch {}
      }
    }

    function renderEditor() {
      stopPreview();
      const active = editorState.ranges[editorState.activeIdx] || editorState.ranges[0];
      const totalSelected = Math.round(editorState.ranges.reduce((a, r) => a + Math.max(0, r.end - r.start), 0));

      const matchedSegs = segments.filter(seg => {
        const s = Number(seg.start) || 0;
        const e = Math.max(s + 0.5, Number(seg.end) || s + 0.5);
        return editorState.ranges.some(r => e >= r.start && s <= r.end);
      });
      const matchedMarkers = markers.filter(m =>
        editorState.ranges.some(r => (Number(m.timestamp_sec) || 0) >= r.start && (Number(m.timestamp_sec) || 0) <= r.end)
      );

      const bmPinsHtml = markers.map(m => {
        const l = Math.min(99, Math.max(1, ((Number(m.timestamp_sec) || 0) / dur) * 100));
        return `<div class="editor-bm-pin" style="left:${l.toFixed(2)}%" title="${esc(m.timestamp_str)} — ${esc(m.label)}"></div>`;
      }).join('');

      const activeL = (active.start / dur) * 100;
      const activeW = Math.max(1, ((active.end - active.start) / dur) * 100);
      const activeR = Math.min(100, activeL + activeW);

      const ghostSelectionsHtml = editorState.ranges.map((r, idx) => {
        if (idx === editorState.activeIdx) return '';
        const l = (r.start / dur) * 100;
        const w = Math.max(1, ((r.end - r.start) / dur) * 100);
        return `<div class="editor-selection-ghost" data-select-range="${idx}" style="left:${l.toFixed(2)}%;width:${w.toFixed(2)}%" title="Clip ${idx + 1}: ${fmtSec(r.start)} – ${fmtSec(r.end)}"></div>`;
      }).join('');

      const presetButtons = [
        ...topics.map(tp => {
          const parsed = parseTimeRangeStr(tp.timeRange, dur);
          if (!parsed) return '';
          return `<button type="button" class="btn btn-secondary btn-sm" data-preset-start="${parsed.start}" data-preset-end="${parsed.end}">${UI.icon('folder', { size: 15 })}<span>${esc(tp.name)} (${fmtSec(parsed.start)}–${fmtSec(parsed.end)})</span></button>`;
        }),
        ...markers.map(m => {
          const s = Math.max(0, (Number(m.timestamp_sec) || 0) - 10);
          const e = Math.min(dur, (Number(m.timestamp_sec) || 0) + 10);
          return `<button type="button" class="btn btn-secondary btn-sm" data-preset-start="${s}" data-preset-end="${e}">${UI.icon('bookmark', { size: 15 })}<span>${esc(m.timestamp_str)} ${esc(m.label.slice(0, 26))}</span></button>`;
        })
      ].filter(Boolean).join('');

      host.innerHTML = `
        <div class="stack" style="gap:16px">
          <div>
            <div class="row-between" style="margin-bottom:10px">
              <span class="field-label" style="margin:0">Drag handles to trim edges, or drag the highlighted region to slide the clip</span>
              <span class="tag tag-strong mono" id="edTotalBadge">Selected: ${fmtSec(totalSelected)} across ${editorState.ranges.length} range(s)</span>
            </div>
            <div class="editor-stage">
              <div class="editor-ruler mono">
                <span>00:00</span><span>${fmtSec(dur * 0.25)}</span><span>${fmtSec(dur * 0.5)}</span><span>${fmtSec(dur * 0.75)}</span><span>${fmtSec(dur)}</span>
              </div>
              <div class="editor-timeline" id="editorTimeline">
                <canvas class="editor-wave-canvas" id="edWaveCanvas"></canvas>
                ${bmPinsHtml}
                <div class="editor-mask editor-mask-left" id="edMaskL" style="width:${activeL.toFixed(2)}%"></div>
                <div class="editor-mask editor-mask-right" id="edMaskR" style="width:${Math.max(0, 100 - activeR).toFixed(2)}%"></div>
                ${ghostSelectionsHtml}
                <div class="editor-selection" id="edActiveSel" style="left:${activeL.toFixed(2)}%;width:${activeW.toFixed(2)}%"></div>
                <div class="editor-playhead" id="edPlayhead"></div>
                <div class="editor-handle" id="edHandleStart" data-handle="start" style="left:${activeL.toFixed(2)}%">
                  <div class="editor-handle-tip" id="edTipStart">${fmtSec(active.start)}</div>
                  <div class="editor-handle-pill"><div class="editor-handle-grip"></div></div>
                </div>
                <div class="editor-handle" id="edHandleEnd" data-handle="end" style="left:${activeR.toFixed(2)}%">
                  <div class="editor-handle-tip" id="edTipEnd">${fmtSec(active.end)}</div>
                  <div class="editor-handle-pill"><div class="editor-handle-grip"></div></div>
                </div>
              </div>
              <div class="editor-transport">
                <div class="row-gap">
                  <button type="button" class="btn btn-primary btn-sm" id="edPlaySelBtn" ${hasStreamableAudio ? '' : 'disabled'}>
                    ${UI.icon('play', { size: 15 })}
                    <span id="edPlaySelLabel">Play selection</span>
                  </button>
                  <button type="button" class="btn btn-secondary btn-sm" id="edFullRangeBtn">Full call</button>
                </div>
                <div class="editor-clock" id="edClock">${fmtClockMs(active.start)}</div>
                <span class="muted mono" style="font-size:11.5px" id="edWaveMeta">${hasStreamableAudio ? 'Audio waveform' : 'Speech envelope'}</span>
              </div>
            </div>
          </div>

          <div class="row-gap">
            ${editorState.ranges.map((r, i) => `
              <div class="editor-range-chip ${i === editorState.activeIdx ? 'active' : ''}" data-select-range="${i}" style="cursor:pointer" ${r.reason ? `title="${esc(r.reason)}"` : ''}>
                <span class="mono" data-chip-label="${i}">Clip ${i + 1}: ${fmtSec(r.start)} – ${fmtSec(r.end)}${r.label ? ` · ${esc(r.label.length > 26 ? `${r.label.slice(0, 24)}…` : r.label)}` : ''}</span>
                ${editorState.ranges.length > 1 ? `<button type="button" class="btn btn-secondary btn-sm" style="height:22px;padding:0 6px" data-remove-range="${i}">${UI.icon('x', { size: 12 })}</button>` : ''}
              </div>
            `).join('')}
            <button type="button" class="btn btn-secondary btn-sm" id="addRangeBtn">${UI.icon('plus', { size: 16 })}<span>${UI.t('editor.addRange', 'Add range')}</span></button>
            <button type="button" class="btn btn-secondary btn-sm" id="suggestClipsBtn" title="Automatically detect the best highlight moments using AI or decisions/bookmarks">${UI.icon('lightbulb', { size: 16 })}<span>${UI.t('editor.suggestClips', 'Suggest clips')}</span></button>
          </div>

          <div class="form-grid">
            <div class="form-group">
              <label class="field-label">Clip ${editorState.activeIdx + 1} start (MM:SS)</label>
              <input id="edStartInput" class="input mono" value="${fmtSec(active.start)}" />
            </div>
            <div class="form-group">
              <label class="field-label">Clip ${editorState.activeIdx + 1} end (MM:SS)</label>
              <input id="edEndInput" class="input mono" value="${fmtSec(active.end)}" />
            </div>
            <div class="form-group">
              <label class="field-label">Export title</label>
              <input id="edTitleInput" class="input" value="${esc(editorState.title)}" />
            </div>
            <div class="form-group">
              <label class="field-label">Export format</label>
              <select id="edFormatSelect" class="select">
                <option value="mp3" ${editorState.format === 'mp3' ? 'selected' : ''}>MP3 Audio Clip (.mp3)${hasStreamableAudio ? '' : ' — no audio file'}</option>
                <option value="md" ${editorState.format === 'md' ? 'selected' : ''}>Markdown Excerpt (.md)</option>
                <option value="txt" ${editorState.format === 'txt' ? 'selected' : ''}>Plain Text Transcript (.txt)</option>
                <option value="html" ${editorState.format === 'html' ? 'selected' : ''}>Standalone HTML Report (.html)</option>
                <option value="json" ${editorState.format === 'json' ? 'selected' : ''}>JSON Clip Bundle (.json)</option>
              </select>
            </div>
          </div>

          ${presetButtons ? `<div><span class="field-label">Quick select from topics &amp; bookmarks</span><div class="row-gap">${presetButtons}</div></div>` : ''}

          <div class="editor-check-grid">
            ${UI.checkboxHtml({ id: 'edIncTranscript', label: 'Include transcript lines', description: `${matchedSegs.length} segment(s) in range`, checked: editorState.includeTranscript })}
            ${UI.checkboxHtml({ id: 'edIncBookmarks', label: 'Include bookmarks & notes', description: `${matchedMarkers.length} bookmark(s) in range`, checked: editorState.includeBookmarks })}
            ${UI.checkboxHtml({ id: 'edIncSummary', label: 'Include AI overview', description: 'Attach call context header', checked: editorState.includeSummary })}
          </div>

          <div class="subcard">
            <div class="row-between" style="margin-bottom:8px">
              <span class="item-title">Excerpt preview</span>
              <span class="mono muted" style="font-size:12px">${matchedSegs.length} turn(s) · ${matchedMarkers.length} bookmark(s)</span>
            </div>
            <div class="stack" style="max-height:170px;overflow-y:auto">
              ${matchedSegs.length > 0
                ? matchedSegs.map(s => `<div class="snippet-row"><span class="tag mono">${fmtSec(s.start)}</span><strong style="color:var(--text-primary)">${esc(s.speaker)}:</strong><span>${esc(s.text)}</span></div>`).join('')
                : '<p class="muted" style="font-size:12px">No transcript segments fall inside this range yet.</p>'}
            </div>
          </div>

          <div class="row-between">
            <span class="muted" style="font-size:12px">Multi-range MP3 clips are concatenated seamlessly via FFmpeg.</span>
            <button type="button" class="btn btn-primary" id="exportClipBtn">${UI.icon('download', { size: 15 })}<span>Export selected excerpt</span></button>
          </div>
        </div>
      `;

      UI.enhanceSelects(host);
      UI.translateTree(host);

      const tl = $('editorTimeline');
      const canvas = $('edWaveCanvas');
      const maskL = $('edMaskL');
      const maskR = $('edMaskR');
      const selEl = $('edActiveSel');
      const hStart = $('edHandleStart');
      const hEnd = $('edHandleEnd');
      const tipStart = $('edTipStart');
      const tipEnd = $('edTipEnd');
      const totalBadge = $('edTotalBadge');
      const playheadEl = $('edPlayhead');
      const clockEl = $('edClock');
      const chipLabel = host.querySelector(`[data-chip-label="${editorState.activeIdx}"]`);

      // Organic symmetrical waveform painter on HiDPI canvas
      function drawWaveform() {
        if (!canvas || !tl) return;
        const rect = tl.getBoundingClientRect();
        if (rect.width < 10) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.floor(rect.width * dpr);
        const h = Math.floor(rect.height * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, w, h);

        const styles = getComputedStyle(document.documentElement);
        const activeColor = styles.getPropertyValue('--accent').trim() || '#818cf8';
        const dimColor = styles.getPropertyValue('--series-4').trim() || '#63636e';
        const axisColor = styles.getPropertyValue('--hairline').trim() || 'rgba(255,255,255,0.08)';

        const midY = h / 2;
        const maxAmp = h * 0.44;

        // Subtle center axis line
        ctx.strokeStyle = axisColor;
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.moveTo(0, midY);
        ctx.lineTo(w, midY);
        ctx.stroke();

        // Draw dense organic mirrored audio waveform spikes
        const stepX = w / sampleCount;
        const strokeW = Math.max(1 * dpr, stepX * 0.56);

        ctx.lineCap = 'round';
        ctx.lineWidth = strokeW;

        for (let i = 0; i < sampleCount; i++) {
          const x = (i + 0.5) * stepX;
          const tSec = (i + 0.5) * sampleStep;
          const inSel = editorState.ranges.some(r => tSec >= r.start && tSec <= r.end);
          const amp = waveformPeaks[i] * maxAmp;
          // Slight natural asymmetry between upper & lower wave lobes for authentic soundwave look
          const topAmp = Math.max(1.5 * dpr, amp * (0.92 + 0.14 * Math.sin(i * 1.9)));
          const botAmp = Math.max(1.5 * dpr, amp * (0.90 + 0.14 * Math.cos(i * 2.3)));

          ctx.strokeStyle = inSel ? activeColor : dimColor;
          ctx.globalAlpha = inSel ? 0.92 : 0.48;
          ctx.beginPath();
          ctx.moveTo(x, midY - topAmp);
          ctx.lineTo(x, midY + botAmp);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      currentDrawWave = drawWaveform;
      requestAnimationFrame(drawWaveform);

      function syncDragVisuals() {
        const cur = editorState.ranges[editorState.activeIdx];
        const l = (cur.start / dur) * 100;
        const r = (cur.end / dur) * 100;
        const w = Math.max(1, r - l);
        maskL.style.width = `${l.toFixed(2)}%`;
        maskR.style.width = `${Math.max(0, 100 - r).toFixed(2)}%`;
        selEl.style.left = `${l.toFixed(2)}%`;
        selEl.style.width = `${w.toFixed(2)}%`;
        hStart.style.left = `${l.toFixed(2)}%`;
        hEnd.style.left = `${r.toFixed(2)}%`;
        tipStart.textContent = fmtSec(cur.start);
        tipEnd.textContent = fmtSec(cur.end);
        clockEl.textContent = fmtClockMs(cur.start);
        $('edStartInput').value = fmtSec(cur.start);
        $('edEndInput').value = fmtSec(cur.end);
        if (chipLabel) chipLabel.textContent = `Clip ${editorState.activeIdx + 1}: ${fmtSec(cur.start)} – ${fmtSec(cur.end)}`;
        const tot = Math.round(editorState.ranges.reduce((a, x) => a + Math.max(0, x.end - x.start), 0));
        totalBadge.textContent = `Selected: ${fmtSec(tot)} across ${editorState.ranges.length} range(s)`;
        drawWaveform();
      }

      // Play only the active trimmed selection with live moving playhead
      $('edPlaySelBtn').onclick = () => {
        if (!audioUrl) return;
        const cur = editorState.ranges[editorState.activeIdx];
        if (previewPlaying) {
          stopPreview();
          $('edPlaySelLabel').textContent = 'Play selection';
          playheadEl.classList.remove('visible');
          return;
        }
        if (!previewAudio) {
          previewAudio = new Audio(audioUrl);
        }
        previewAudio.currentTime = cur.start;
        previewAudio.play().then(() => {
          previewPlaying = true;
          $('edPlaySelLabel').textContent = 'Stop preview';
          playheadEl.classList.add('visible');
          const tick = () => {
            if (!previewPlaying) return;
            const nowT = previewAudio.currentTime;
            if (nowT >= cur.end || previewAudio.ended) {
              stopPreview();
              $('edPlaySelLabel').textContent = 'Play selection';
              playheadEl.classList.remove('visible');
              clockEl.textContent = fmtClockMs(cur.start);
              return;
            }
            const pct = Math.min(100, Math.max(0, (nowT / dur) * 100));
            playheadEl.style.left = `${pct.toFixed(2)}%`;
            clockEl.textContent = fmtClockMs(nowT);
            previewRaf = requestAnimationFrame(tick);
          };
          previewRaf = requestAnimationFrame(tick);
        }).catch(() => {});
      };

      $('edFullRangeBtn').onclick = () => {
        editorState.ranges[editorState.activeIdx] = { start: 0, end: dur };
        renderEditor();
      };

      function attachEdgeDrag(handle, which) {
        handle.onpointerdown = (e) => {
          e.preventDefault();
          e.stopPropagation();
          handle.classList.add('dragging');
          handle.setPointerCapture?.(e.pointerId);
          const onMove = (ev) => {
            const rect = tl.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
            const sec = Math.round(ratio * dur);
            const cur = editorState.ranges[editorState.activeIdx];
            if (which === 'start') cur.start = Math.max(0, Math.min(cur.end - 2, sec));
            else cur.end = Math.min(dur, Math.max(cur.start + 2, sec));
            syncDragVisuals();
          };
          const onUp = () => {
            handle.classList.remove('dragging');
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            renderEditor();
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        };
      }

      attachEdgeDrag(hStart, 'start');
      attachEdgeDrag(hEnd, 'end');

      // Drag the entire selected window left/right
      selEl.onpointerdown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        selEl.classList.add('dragging');
        const rect = tl.getBoundingClientRect();
        const cur = editorState.ranges[editorState.activeIdx];
        const origStart = cur.start;
        const span = cur.end - cur.start;
        const startX = e.clientX;
        const onMove = (ev) => {
          const deltaSec = Math.round(((ev.clientX - startX) / rect.width) * dur);
          const nextStart = Math.max(0, Math.min(dur - span, origStart + deltaSec));
          cur.start = nextStart;
          cur.end = nextStart + span;
          syncDragVisuals();
        };
        const onUp = () => {
          selEl.classList.remove('dragging');
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          renderEditor();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      };

      $('edStartInput').onchange = (e) => {
        const cur = editorState.ranges[editorState.activeIdx];
        cur.start = Math.max(0, Math.min(cur.end - 1, parseTimeInput(e.target.value, cur.start)));
        renderEditor();
      };
      $('edEndInput').onchange = (e) => {
        const cur = editorState.ranges[editorState.activeIdx];
        cur.end = Math.min(dur, Math.max(cur.start + 1, parseTimeInput(e.target.value, cur.end)));
        renderEditor();
      };
      $('edTitleInput').oninput = (e) => { editorState.title = e.target.value; };
      $('edFormatSelect').onchange = (e) => { editorState.format = e.target.value; };
      $('edIncTranscript').onchange = (e) => { editorState.includeTranscript = e.target.checked; };
      $('edIncBookmarks').onchange = (e) => { editorState.includeBookmarks = e.target.checked; };
      $('edIncSummary').onchange = (e) => { editorState.includeSummary = e.target.checked; };

      $('addRangeBtn').onclick = () => {
        const last = editorState.ranges[editorState.ranges.length - 1];
        const nextStart = Math.min(dur - 10, (last?.end || 0) + 10);
        const nextEnd = Math.min(dur, nextStart + Math.max(15, Math.round(dur * 0.2)));
        editorState.ranges.push({ start: Math.max(0, nextStart), end: Math.max(nextStart + 5, nextEnd) });
        editorState.activeIdx = editorState.ranges.length - 1;
        renderEditor();
      };

      const suggestBtn = $('suggestClipsBtn');
      if (suggestBtn) {
        suggestBtn.onclick = async () => {
          suggestBtn.disabled = true;
          try {
            const data = await api(`/api/recordings/${encodeURIComponent(rec.id)}/suggest-clips`, { method: 'POST', body: {} });
            const clips = Array.isArray(data?.clips) ? data.clips : [];
            if (clips.length === 0) {
              showToast('No highlight clips could be suggested for this call', { type: 'info' });
              return;
            }
            editorState.ranges = clips.map(c => ({
              start: Math.max(0, Math.min(dur - 1, Math.floor(Number(c.startSec) || 0))),
              end: Math.min(dur, Math.max(2, Math.ceil(Number(c.endSec) || 10))),
              label: c.label || '',
              reason: c.reason || ''
            }));
            editorState.activeIdx = 0;
            renderEditor();
            showToast(`Loaded ${clips.length} suggested clip(s) · ${data.provider || 'Highlights'}`, { type: 'success' });
          } catch (err) {
            showToast(err.message || 'Failed to suggest clips', { type: 'error' });
          } finally {
            suggestBtn.disabled = false;
          }
        };
      }

      host.querySelectorAll('[data-select-range]').forEach(chip => {
        chip.onclick = (e) => {
          if (e.target.closest('[data-remove-range]')) return;
          editorState.activeIdx = Number(chip.dataset.selectRange);
          renderEditor();
        };
      });
      host.querySelectorAll('[data-remove-range]').forEach(btn => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.removeRange);
          editorState.ranges.splice(idx, 1);
          editorState.activeIdx = Math.max(0, Math.min(editorState.activeIdx, editorState.ranges.length - 1));
          renderEditor();
        };
      });
      host.querySelectorAll('[data-preset-start]').forEach(btn => {
        btn.onclick = () => {
          editorState.ranges[editorState.activeIdx] = {
            start: Number(btn.dataset.presetStart),
            end: Number(btn.dataset.presetEnd)
          };
          renderEditor();
        };
      });

      $('exportClipBtn').onclick = async () => {
        const btn = $('exportClipBtn');
        btn.disabled = true;
        try {
          const res = await fetch(`/api/recordings/${encodeURIComponent(rec.id)}/clip`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ranges: editorState.ranges,
              format: editorState.format,
              includeTranscript: editorState.includeTranscript,
              includeBookmarks: editorState.includeBookmarks,
              includeSummary: editorState.includeSummary,
              title: editorState.title
            })
          });
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || `Export failed (HTTP ${res.status})`);
          }
          const blob = await res.blob();
          const cd = res.headers.get('content-disposition') || '';
          const match = cd.match(/filename="([^"]+)"/);
          const filename = match ? match[1] : `${rec.id}-clip.${editorState.format}`;
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          showToast(`Exported ${filename}`);
        } catch (err) {
          showToast(err.message);
        } finally {
          btn.disabled = false;
        }
      };
    }

    renderEditor();
  }

  // ---- View: Live Voice, Live Bookmarks & Multi-Bot Orchestration ----
  async function renderLive() {
    stopLivePolling();
    const gid = state.selectedGuildId || state.guilds[0]?.id;
    if (!gid) {
      $('viewRoot').innerHTML = `<div class="empty-state">${UI.icon('headset', { size: 30 })}<span>No servers connected</span></div>`;
      return;
    }
    const [live, channels, fleet] = await Promise.all([
      api(`/api/guilds/${encodeURIComponent(gid)}/live`),
      api(`/api/guilds/${encodeURIComponent(gid)}/channels`),
      api(`/api/fleet?guildId=${encodeURIComponent(gid)}`).catch(() => ({ bots: [], activeSessions: [], summary: { totalBots: 1, onlineBots: 1, busyBots: 0, idleBots: 1, activeRecordings: 0 } }))
    ]);

    const rec = live.recording;
    const liveMarkers = rec.active ? (rec.markers || []) : [];
    const fleetBots = fleet.bots || [];
    const fleetSessions = fleet.activeSessions || [];
    const fs = fleet.summary || { totalBots: fleetBots.length, onlineBots: 0, busyBots: 0, idleBots: 0, activeRecordings: 0 };

    const activeSessionsHtml = fleetSessions.length > 0
      ? fleetSessions.map(s => `
          <div class="live-banner">
            <div>
              <div class="item-title head-with-icon">${UI.icon('radio', { size: 18 })}<span>${s.paused ? 'Paused' : 'Recording'} · #${esc(s.channelName)}</span><span class="tag tag-strong">${esc(s.workerLabel)}</span></div>
              <div class="page-sub mono">${esc(s.botTag)} · ${esc(s.durationStr)} · ${s.participants} participant(s) · ${s.markers} bookmark(s)</div>
            </div>
            <div class="row-gap">
              <button class="btn btn-secondary btn-sm" data-fleet-ctrl="1" data-worker="${esc(s.workerId)}" data-guild="${esc(s.guildId)}" data-act="${s.paused ? 'resume' : 'pause'}">${UI.icon(s.paused ? 'play' : 'pause', { size: 16 })}<span>${s.paused ? 'Resume' : 'Pause'}</span></button>
              <button class="btn btn-secondary btn-sm" data-fleet-ctrl="1" data-worker="${esc(s.workerId)}" data-guild="${esc(s.guildId)}" data-act="mark">${UI.icon('pin', { size: 16 })}<span>Mark</span></button>
              <button class="btn btn-primary btn-sm" data-fleet-ctrl="1" data-worker="${esc(s.workerId)}" data-guild="${esc(s.guildId)}" data-act="stop">${UI.icon('stop', { size: 16 })}<span>Stop</span></button>
            </div>
          </div>
        `).join('')
      : '';

    const fleetCardsHtml = fleetBots.map(b => {
      const activeInGuild = (b.activeSessions || []).find(s => s.guildId === gid);
      const stClass = activeInGuild ? 'state-recording' : b.status === 'online' ? 'state-online' : b.status === 'error' ? 'state-error' : '';
      const badgeClass = activeInGuild ? 'recording' : b.status === 'online' ? 'online' : b.status === 'error' ? 'error' : '';
      const badgeLabel = activeInGuild ? `Recording #${activeInGuild.channelName}` : b.status === 'online' ? 'Idle · Ready' : b.status;
      return `
        <div class="fleet-bot-card ${stClass}">
          <div class="row-between">
            <div class="row-gap">
              ${UI.icon('bot', { size: 20 })}
              <div>
                <div class="item-title">${esc(b.label)} ${b.isPrimary ? '<span class="tag">Primary</span>' : ''}</div>
                <div class="muted mono" style="font-size:11.5px">${esc(b.botTag || 'Not connected')}</div>
              </div>
            </div>
            <span class="fleet-badge ${badgeClass}">${esc(badgeLabel)}</span>
          </div>
          ${b.error ? `<div class="muted" style="font-size:12px;color:var(--status-warn)">${esc(b.error)}</div>` : ''}
          ${activeInGuild ? `<div class="mono muted" style="font-size:11.5px">Live ${esc(activeInGuild.durationStr)} · ${activeInGuild.participants} speaker(s) · ${activeInGuild.markers} bookmark(s)</div>` : ''}
          ${!b.isPrimary ? `
            <div class="row-gap" style="margin-top:2px">
              ${b.status === 'online'
                ? `<button type="button" class="btn btn-secondary btn-sm" data-worker-power="${esc(b.id)}" data-power="stop">${UI.icon('stop', { size: 15 })}<span>Disconnect</span></button>`
                : `<button type="button" class="btn btn-primary btn-sm" data-worker-power="${esc(b.id)}" data-power="start">${UI.icon('play', { size: 15 })}<span>Connect</span></button>`}
              <button type="button" class="btn btn-secondary btn-sm" data-worker-del="${esc(b.id)}">${UI.icon('trash', { size: 15 })}<span>Remove</span></button>
            </div>` : ''}
        </div>
      `;
    }).join('');

    const idleBotsForAssign = fleetBots.filter(b => b.status === 'online' && !(b.activeSessions || []).some(s => s.guildId === gid));

    const liveBookmarksHtml = rec.active
      ? `<section class="section">
          <div class="section-head">
            <h2 class="head-with-icon">${UI.icon('bookmark', { size: 20 })}<span>Live bookmarks (${liveMarkers.length})</span></h2>
            <span class="tag mono">Syncs automatically · Saved to PostgreSQL when call ends</span>
          </div>
          <form id="liveMarkForm" class="stack" style="gap:10px;margin-bottom:14px">
            <div class="row-gap">
              <input id="liveMarkLabel" class="input" style="flex:1;min-width:200px" placeholder="Bookmark this live moment..." required />
              <button type="submit" class="btn btn-primary btn-sm">${UI.icon('pin', { size: 16 })}<span>Mark now (${esc(rec.durationStr)})</span></button>
            </div>
            <textarea id="liveMarkNote" class="textarea" style="min-height:54px" placeholder="Optional note for this live bookmark..."></textarea>
            ${UI.checkboxHtml({ id: 'liveMarkPin', label: 'Save to Dashboard when call finishes', checked: true })}
          </form>
          <div class="stack">
            ${liveMarkers.length > 0
              ? liveMarkers.map((m, idx) => `
                  <div class="bm-card ${m.pinned ? 'pinned' : ''}">
                    <div class="row-between">
                      <div class="row-gap">
                        <span class="tag tag-strong mono">${esc(m.timestampStr)}</span>
                        <span class="item-title">${esc(m.label)}</span>
                        <span class="tag">${esc(m.markedBy || 'User')}</span>
                      </div>
                      <div class="row-gap">
                        <button type="button" class="btn btn-secondary btn-sm btn-pin ${m.pinned ? 'pinned' : ''}" data-live-bm-pin="${idx}" data-pinned="${m.pinned ? '1' : '0'}">
                          ${UI.icon('pin', { size: 15 })}
                          <span>${m.pinned ? 'Pinned' : 'Pin'}</span>
                        </button>
                        <button type="button" class="btn btn-secondary btn-sm" data-live-bm-edit="${idx}">${UI.icon('edit', { size: 15 })}<span>Note</span></button>
                      </div>
                    </div>
                    ${m.note ? `<div class="bm-note">${esc(m.note)}</div>` : ''}
                    <form class="bm-note-form hidden" data-live-bm-form="${idx}">
                      <textarea class="textarea" name="note" placeholder="Add or update note...">${esc(m.note || '')}</textarea>
                      <button type="submit" class="btn btn-primary btn-sm" style="align-self:flex-start">${UI.icon('saved', { size: 16 })}<span>Save note</span></button>
                    </form>
                  </div>
                `).join('')
              : '<p class="muted">No live bookmarks yet — click Mark now or run /mark in Discord.</p>'}
          </div>
        </section>`
      : '';

    const recBlock = rec.active
      ? `<div class="live-banner">
          <div>
            <div class="item-title head-with-icon">${UI.icon('radio', { size: 18 })}<span>${rec.paused ? 'Recording paused' : 'Recording active'} · #${esc(rec.channelName)}</span></div>
            <div class="page-sub mono">${esc(rec.durationStr)} · ${rec.mode} · ${rec.participants.length} participant(s) · ${liveMarkers.length} live bookmark(s)</div>
          </div>
          <div class="row-gap">
            <button class="btn btn-secondary btn-sm" data-live-rec="${esc(gid)}" data-act="${rec.paused ? 'resume' : 'pause'}">${UI.icon(rec.paused ? 'play' : 'pause', { size: 16 })}<span>${rec.paused ? 'Resume' : 'Pause'}</span></button>
            <button class="btn btn-primary btn-sm" data-live-rec="${esc(gid)}" data-act="stop">${UI.icon('stop', { size: 16 })}<span>Stop</span></button>
          </div>
        </div>
        ${liveBookmarksHtml}`
      : `<section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('radio', { size: 16 })}<span>Start on-demand recording</span></h2><span class="tag">1 active recording per server</span></div>
          <form id="startRecForm" class="form-grid">
            <div class="form-group">
              <label class="field-label">Voice channel</label>
              <select id="startRecVoice" class="select" required>
                ${channels.voice.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="field-label">Archive channel (optional)</label>
              <select id="startRecLog" class="select">
                <option value="">Use configured default</option>
                ${channels.text.map(c => `<option value="${esc(c.id)}">#${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group" style="justify-content:flex-end">
              <button type="submit" class="btn btn-primary">${UI.icon('play', { size: 16 })}<span>Start recording</span></button>
            </div>
          </form>
        </section>`;

    const officesHtml = live.offices.length > 0
      ? live.offices.map(o => `
          <div class="subcard">
            <div class="row-between">
              <div>
                <div class="item-title head-with-icon">${UI.icon('headset', { size: 18 })}<span>${esc(o.name)}</span></div>
                <div class="page-sub">Owner: ${esc(o.ownerName)} · ${o.memberCount}${o.userLimit > 0 ? `/${o.userLimit}` : ''} members</div>
              </div>
              <div class="tag-row">
                ${o.isConnectLocked ? `<span class="tag tag-accent">${UI.t('live.locked', 'Locked')}</span>` : ''}
                ${o.isViewHidden ? `<span class="tag tag-accent">${UI.t('live.hidden', 'Hidden')}</span>` : ''}
                ${!o.isConnectLocked && !o.isViewHidden ? `<span class="tag">${UI.t('live.open', 'Open')}</span>` : ''}
              </div>
            </div>
            <div class="row-gap" style="margin-top:12px">
              <button class="btn btn-secondary btn-sm ${o.isConnectLocked ? 'btn-toggle-active' : ''}" data-office="${esc(o.channelId)}" data-act="lock" aria-pressed="${o.isConnectLocked ? 'true' : 'false'}" ${o.isViewHidden ? 'disabled title="Make visible before locking"' : ''}>${UI.icon('lock', { size: 15 })}<span>${o.isConnectLocked ? UI.t('live.unlock', 'Unlock') : UI.t('live.lock', 'Lock')}</span></button>
              <button class="btn btn-secondary btn-sm ${o.isViewHidden ? 'btn-toggle-active' : ''}" data-office="${esc(o.channelId)}" data-act="hide" aria-pressed="${o.isViewHidden ? 'true' : 'false'}" ${o.isConnectLocked ? 'disabled title="Unlock before hiding"' : ''}>${UI.icon('eye', { size: 15 })}<span>${o.isViewHidden ? UI.t('live.visible', 'Visible') : UI.t('live.hide', 'Hide')}</span></button>
              <button class="btn btn-secondary btn-sm" data-office="${esc(o.channelId)}" data-office-name="${esc(o.name)}" data-office-limit="${o.userLimit || 0}" data-act="rename">${UI.icon('edit', { size: 15 })}<span>${UI.t('common.rename', 'Rename')}</span></button>
              <button class="btn btn-secondary btn-sm" data-office="${esc(o.channelId)}" data-office-name="${esc(o.name)}" data-office-limit="${o.userLimit || 0}" data-act="limit">${UI.icon('users', { size: 15 })}<span>${UI.t('live.limit', 'Limit')}</span></button>
              <button class="btn btn-secondary btn-sm" data-office="${esc(o.channelId)}" data-office-name="${esc(o.name)}" data-act="delete">${UI.icon('trash', { size: 15 })}<span>${UI.t('common.delete', 'Delete')}</span></button>
            </div>
          </div>
        `).join('')
      : `<div class="empty-state">${UI.icon('headset', { size: 30 })}<span>No active personal offices right now</span></div>`;

    const skelsHtml = live.skeletons.length > 0
      ? live.skeletons.map(s => `
          <div class="compact-row">
            <span class="item-title head-with-icon">${UI.icon('cube', { size: 18 })}<span>${esc(s.name)}</span></span>
            <span class="tag mono">${s.memberCount}${s.userLimit > 0 ? `/${s.userLimit}` : ''} members</span>
          </div>
        `).join('')
      : '<p class="muted">No dynamically generated skeleton channels active</p>';

    const ltab = state.liveTab || 'recordings';
    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="head-with-icon">${UI.icon('headset', { size: 26 })}<span>Live voice &amp; multi-bot fleet</span></h1>
          <div class="page-sub">Record multiple voice channels simultaneously in the same server by orchestrating worker bots from one panel</div>
        </div>
        <button class="btn btn-secondary btn-sm" id="refreshLiveBtn">${UI.icon('reset', { size: 16 })}<span>Refresh</span></button>
      </div>

      <section class="kpi-row">
        <div class="kpi"><span class="kpi-label head-with-icon">${UI.icon('bot', { size: 20 })}<span>Fleet bots online</span></span><span class="kpi-value mono">${fs.onlineBots} / ${fs.totalBots}</span><span class="kpi-sub">${fs.idleBots} idle &amp; ready</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon">${UI.icon('radio', { size: 20 })}<span>Simultaneous calls</span></span><span class="kpi-value mono">${fs.activeRecordings}</span><span class="kpi-sub">Active across this server</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon">${UI.icon('briefcase', { size: 20 })}<span>Active offices</span></span><span class="kpi-value mono">${live.offices.length}</span><span class="kpi-sub">Personal voice rooms</span></div>
        <div class="kpi"><span class="kpi-label head-with-icon">${UI.icon('cube', { size: 20 })}<span>Skeleton rooms</span></span><span class="kpi-value mono">${live.skeletons.length}</span><span class="kpi-sub">Auto-scaled voice channels</span></div>
      </section>

      <div class="subtabs" id="liveSubtabs">
        <button type="button" class="subtab ${ltab === 'recordings' ? 'active' : ''}" data-live-tab="recordings">${UI.icon('radio', { size: 16 })}<span>Recordings &amp; Fleet (${fs.activeRecordings})</span></button>
        <button type="button" class="subtab ${ltab === 'offices' ? 'active' : ''}" data-live-tab="offices">${UI.icon('briefcase', { size: 16 })}<span>Personal Offices (${live.offices.length})</span></button>
        <button type="button" class="subtab ${ltab === 'skeletons' ? 'active' : ''}" data-live-tab="skeletons">${UI.icon('cube', { size: 16 })}<span>Skeleton Rooms (${live.skeletons.length})</span></button>
      </div>

      <!-- LIVE TAB 1: RECORDINGS & MULTI-BOT FLEET -->
      <div id="livePanelRecordings" class="stack ${ltab === 'recordings' ? '' : 'hidden'}" style="gap:20px">
        ${activeSessionsHtml || (rec.active ? recBlock : '')}
        ${rec.active ? liveBookmarksHtml : ''}

        <section class="section">
          <div class="section-head">
            <h2 class="head-with-icon">${UI.icon('radio', { size: 20 })}<span>Dispatch recording to any voice channel</span></h2>
            <span class="tag mono">${idleBotsForAssign.length} bot(s) available for simultaneous rooms</span>
          </div>
          <form id="fleetDispatchForm" class="form-grid">
            <div class="form-group">
              <label class="field-label">Voice channel</label>
              <select id="fleetChannelSelect" class="select" required>
                ${channels.voice.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="field-label">Assigned bot</label>
              <select id="fleetWorkerSelect" class="select">
                <option value="auto">Auto-assign idle bot (${idleBotsForAssign.length} available)</option>
                ${fleetBots.map(b => `<option value="${esc(b.id)}">${esc(b.label)} (${esc(b.botTag || b.status)})</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="field-label">Archive channel (optional)</label>
              <select id="fleetLogSelect" class="select">
                <option value="">Use configured default</option>
                ${channels.text.map(c => `<option value="${esc(c.id)}">#${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group" style="justify-content:flex-end">
              <button type="submit" class="btn btn-primary">${UI.icon('play', { size: 16 })}<span>Start recording</span></button>
            </div>
          </form>
        </section>

        <section class="section">
          <div class="section-head">
            <h2 class="head-with-icon">${UI.icon('bot', { size: 20 })}<span>Multi-bot orchestration fleet (${fleetBots.length})</span></h2>
            <span class="tag mono">1 voice channel per bot · Spawn workers to record rooms in parallel</span>
          </div>
          <form id="spawnWorkerForm" class="form-grid" style="margin-bottom:16px">
            <div class="form-group">
              <label class="field-label">Worker bot label</label>
              <input id="workerLabelInput" class="input" placeholder="e.g. Recorder Worker #${fleetBots.length}" />
            </div>
            <div class="form-group">
              <label class="field-label">Discord bot token ${fleet.simulationMode ? '(optional in local preview)' : '(encrypted AES-256-GCM)'}</label>
              <input id="workerTokenInput" type="password" class="input mono" placeholder="${fleet.simulationMode ? 'Leave blank to spawn simulated worker' : 'Paste secondary Discord bot token…'}" ${fleet.simulationMode ? '' : 'required'} />
            </div>
            <div class="form-group" style="justify-content:flex-end">
              <button type="submit" class="btn btn-primary">${UI.icon('plus', { size: 16 })}<span>Spawn worker bot</span></button>
            </div>
          </form>
          <div class="fleet-grid">${fleetCardsHtml}</div>
        </section>
      </div>

      <!-- LIVE TAB 2: PERSONAL OFFICES -->
      <div id="livePanelOffices" class="${ltab === 'offices' ? '' : 'hidden'}">
        <section class="section"><div class="section-head"><h2 class="head-with-icon">${UI.icon('briefcase', { size: 20 })}<span>Active personal offices (${live.offices.length})</span></h2></div><div class="grid-2">${officesHtml}</div></section>
      </div>

      <!-- LIVE TAB 3: SKELETON ROOMS -->
      <div id="livePanelSkeletons" class="${ltab === 'skeletons' ? '' : 'hidden'}">
        <section class="section"><div class="section-head"><h2 class="head-with-icon">${UI.icon('cube', { size: 20 })}<span>Generated skeleton channels (${live.skeletons.length})</span></h2></div><div class="stack">${skelsHtml}</div></section>
      </div>
    `;

    UI.enhanceSelects($('viewRoot'));
    UI.enhanceSlidingGroups($('viewRoot'));
    const liveTabsBar = $('liveSubtabs');
    document.querySelectorAll('[data-live-tab]').forEach(btn => {
      btn.onclick = () => {
        state.liveTab = btn.dataset.liveTab;
        document.querySelectorAll('[data-live-tab]').forEach(b => b.classList.toggle('active', b === btn));
        liveTabsBar?._syncIndicator?.();
        const panels = {
          recordings: $('livePanelRecordings'),
          offices: $('livePanelOffices'),
          skeletons: $('livePanelSkeletons')
        };
        for (const [k, el] of Object.entries(panels)) {
          const active = k === state.liveTab;
          el.classList.toggle('hidden', !active);
          if (active) {
            el.classList.remove('tab-panel-anim');
            void el.offsetWidth;
            el.classList.add('tab-panel-anim');
          }
        }
      };
    });
    $('refreshLiveBtn').onclick = () => renderLive();
    bindLiveRecButtons();

    $('spawnWorkerForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const label = $('workerLabelInput').value.trim() || `Recorder Worker #${fleetBots.length}`;
        const token = $('workerTokenInput').value.trim();
        await api('/api/fleet/workers', {
          method: 'POST',
          body: { label, token, autoStart: true, startNow: true }
        });
        showToast(`Worker "${label}" spawned and online`, { type: 'success' });
        await loadBootstrap();
        renderLive();
      } catch (err) {
        showToast(err.message, { type: 'error' });
      }
    };

    $('fleetDispatchForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/fleet/record/start', {
          method: 'POST',
          body: {
            guildId: gid,
            channelId: $('fleetChannelSelect').value,
            workerId: $('fleetWorkerSelect').value,
            logChannelId: $('fleetLogSelect').value || null
          }
        });
        showToast(`Recording #${res.channelName} with ${res.workerLabel}`, { type: 'success' });
        await loadBootstrap();
        renderLive();
      } catch (err) {
        showToast(err.message, { type: 'error' });
      }
    };

    document.querySelectorAll('[data-fleet-ctrl]').forEach(btn => {
      btn.onclick = async () => {
        const act = btn.dataset.act;
        let label = '';
        if (act === 'mark') {
          const val = await UI.promptModal({
            title: 'Add live bookmark',
            description: 'Save a timestamped highlight on this active recording.',
            iconName: 'pin',
            label: 'Bookmark title',
            placeholder: 'e.g. Architecture decision reached',
            confirmText: 'Add bookmark'
          });
          if (!val || !val.trim()) return;
          label = val.trim();
        }
        try {
          await api('/api/fleet/record/control', {
            method: 'POST',
            body: { workerId: btn.dataset.worker, guildId: btn.dataset.guild, action: act, label }
          });
          showToast(act === 'stop' ? 'Recording stopped' : act === 'mark' ? 'Live bookmark added' : `Recording ${act}d`, { type: 'success' });
          await loadBootstrap();
          renderLive();
        } catch (err) {
          showToast(err.message, { type: 'error' });
        }
      };
    });

    document.querySelectorAll('[data-worker-power]').forEach(btn => {
      btn.onclick = async () => {
        const act = btn.dataset.power;
        try {
          await api(`/api/fleet/workers/${encodeURIComponent(btn.dataset.workerPower)}/${act}`, { method: 'POST' });
          showToast(act === 'start' ? 'Worker bot connected' : 'Worker bot disconnected', { type: act === 'start' ? 'success' : 'info' });
          await loadBootstrap();
          renderLive();
        } catch (err) {
          showToast(err.message, { type: 'error' });
        }
      };
    });

    document.querySelectorAll('[data-worker-del]').forEach(btn => {
      btn.onclick = async () => {
        const ok = await UI.confirmModal({
          title: 'Remove worker bot?',
          description: 'This disconnects the worker bot and removes its encrypted token from the fleet.',
          iconName: 'trash',
          confirmText: 'Remove worker',
          danger: true
        });
        if (!ok) return;
        try {
          await api(`/api/fleet/workers/${encodeURIComponent(btn.dataset.workerDel)}`, { method: 'DELETE' });
          showToast('Worker bot removed', { type: 'warning' });
          await loadBootstrap();
          renderLive();
        } catch (err) {
          showToast(err.message, { type: 'error' });
        }
      };
    });

    if ($('liveMarkForm')) {
      $('liveMarkForm').onsubmit = async (e) => {
        e.preventDefault();
        const label = $('liveMarkLabel').value.trim();
        const note = $('liveMarkNote').value.trim();
        const pinned = $('liveMarkPin').checked;
        if (!label) return;
        await api(`/api/guilds/${encodeURIComponent(gid)}/recording/control`, {
          method: 'POST',
          body: { action: 'mark', label, note, pinned }
        });
        showToast('Live bookmark added');
        await loadBootstrap();
        renderLive();
      };
    }

    document.querySelectorAll('[data-live-bm-pin]').forEach(btn => {
      btn.onclick = async () => {
        const nextPinned = btn.dataset.pinned !== '1';
        await api(`/api/guilds/${encodeURIComponent(gid)}/recording/control`, {
          method: 'POST',
          body: { action: 'update_mark', index: Number(btn.dataset.liveBmPin), pinned: nextPinned }
        });
        renderLive();
      };
    });
    document.querySelectorAll('[data-live-bm-edit]').forEach(btn => {
      btn.onclick = () => {
        document.querySelector(`[data-live-bm-form="${btn.dataset.liveBmEdit}"]`)?.classList.toggle('hidden');
      };
    });
    document.querySelectorAll('[data-live-bm-form]').forEach(form => {
      form.onsubmit = async (e) => {
        e.preventDefault();
        await api(`/api/guilds/${encodeURIComponent(gid)}/recording/control`, {
          method: 'POST',
          body: { action: 'update_mark', index: Number(form.dataset.liveBmForm), note: form.querySelector('[name="note"]').value.trim() }
        });
        showToast('Live bookmark note updated');
        renderLive();
      };
    });

    if ($('startRecForm')) {
      $('startRecForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api(`/api/guilds/${encodeURIComponent(gid)}/recording/control`, {
            method: 'POST',
            body: { action: 'start', channelId: $('startRecVoice').value, logChannelId: $('startRecLog').value || null }
          });
          showToast('Recording started');
          await loadBootstrap();
          renderLive();
        } catch (err) { showToast(err.message); }
      };
    }

    document.querySelectorAll('[data-office]').forEach(btn => {
      btn.onclick = async () => {
        const act = btn.dataset.act;
        const officeName = btn.dataset.officeName || 'Voice Office';
        const curLimit = btn.dataset.officeLimit || '0';
        let value = null;
        if (act === 'rename') {
          value = await UI.promptModal({
            title: 'Rename voice office',
            description: `Update the Discord voice channel name for "${officeName}".`,
            iconName: 'edit',
            label: 'New channel name',
            placeholder: 'e.g. Design Review Room',
            defaultValue: officeName,
            confirmText: 'Rename office'
          });
          if (!value || !value.trim()) return;
          value = value.trim();
        } else if (act === 'limit') {
          value = await UI.promptModal({
            title: 'Set member limit',
            description: `Configure the maximum number of participants for "${officeName}".`,
            iconName: 'users',
            label: 'Member limit',
            type: 'number',
            min: 0,
            max: 99,
            defaultValue: curLimit,
            hint: 'Enter 0 for unlimited members (max 99).',
            confirmText: 'Apply limit'
          });
          if (value === null || value === '') return;
        } else if (act === 'delete') {
          const ok = await UI.confirmModal({
            title: 'Delete voice office?',
            description: `Close and delete "${officeName}" immediately from Discord?`,
            iconName: 'trash',
            confirmText: 'Delete channel',
            danger: true
          });
          if (!ok) return;
        }
        try {
          await api(`/api/guilds/${encodeURIComponent(gid)}/offices/${encodeURIComponent(btn.dataset.office)}/action`, {
            method: 'POST',
            body: { action: act, value }
          });
          showToast('Office updated', { type: 'success' });
          renderLive();
        } catch (err) { showToast(err.message, { type: 'error' }); }
      };
    });

    // Auto-refresh live bookmarks when recording is active (paused while typing)
    UI.translateTree($('viewRoot'));
    if (rec.active) {
      livePollTimer = setInterval(() => {
        const activeTag = document.activeElement?.tagName;
        if (state.route === 'live' && activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
          renderLive();
        }
      }, 6000);
    }
  }

  function bindLiveRecButtons() {
    document.querySelectorAll('[data-live-rec]').forEach(btn => {
      btn.onclick = async () => {
        const gid = btn.dataset.liveRec;
        const action = btn.dataset.act;
        let label = '';
        let note = '';
        if (action === 'mark') {
          const res = await UI.openModal({
            title: 'Bookmark live moment',
            description: 'Capture the current recording timestamp with an optional note.',
            iconName: 'pin',
            fields: [
              { name: 'label', label: 'Bookmark label', placeholder: 'e.g. Launch timeline approved', required: true },
              { name: 'note', label: 'Optional note', placeholder: 'Add context or follow-up details…', multiline: true, required: false }
            ],
            confirmText: 'Save bookmark'
          });
          if (!res || !res.label?.trim()) return;
          label = res.label.trim();
          note = (res.note || '').trim();
        }
        try {
          await api(`/api/guilds/${encodeURIComponent(gid)}/recording/control`, {
            method: 'POST',
            body: { action, label, note, pinned: action === 'mark' }
          });
          showToast(`Recording: ${action}`, { type: 'success' });
          await loadBootstrap();
          renderCurrentRoute();
        } catch (err) { showToast(err.message, { type: 'error' }); }
      };
    });
  }

  // ---- View: Audit Logs & Rate Limits ----
  async function renderLogs() {
    const gid = state.selectedGuildId;
    const qs = new URLSearchParams();
    if (gid) qs.set('guildId', gid);
    if (state.logCategory) qs.set('category', state.logCategory);
    if (state.logSearch) qs.set('search', state.logSearch);
    const data = await api(`/api/logs?${qs.toString()}`);

    const st = data.stats || { totalEvents: 0, rateLimits24h: 0, blacklists24h: 0, configChanges24h: 0, channelActions24h: 0 };
    const activeBl = data.activeBlacklist || [];
    const rlStats = data.rateLimitStats || [];
    const guildNames = new Map(state.guilds.map(g => [g.id, g.name]));

    const eventIcon = (type) => {
      if (type === 'rate_limit_hit' || type === 'user_blacklisted' || type === 'audio_transcribe_failed') return UI.icon('warning', { size: 18 });
      if (type === 'user_unbanned') return UI.icon('checkmark', { size: 18 });
      if (type.startsWith('config_') || type.startsWith('trigger_') || type.startsWith('template_')) return UI.icon('settings', { size: 18 });
      if (type.startsWith('recording_') || type === 'audio_transcribed') return UI.icon('headphones', { size: 18 });
      if (type === 'call_qa_asked') return UI.icon('message', { size: 18 });
      if (type.startsWith('marker_')) return UI.icon('bookmark', { size: 18 });
      if (type.startsWith('skeleton_')) return UI.icon('cube', { size: 18 });
      return UI.icon('headset', { size: 18 });
    };

    const eventLabel = (type) => String(type || 'event').replace(/_/g, ' ');

    const rlHtml = rlStats.length > 0
      ? rlStats.map(r => {
          const pct = Math.min(100, Math.round((r.recentCreations / Math.max(1, r.maxPerMin)) * 100));
          return `
            <div class="share-row">
              <div class="share-top">
                <span class="share-name">${esc(r.guildName)}</span>
                <span class="mono muted">${r.recentCreations} / ${r.maxPerMin} per min · cooldown ${(r.userCooldownMs / 1000).toFixed(0)}s</span>
              </div>
              <div class="share-track"><div class="share-fill" style="width:${pct}%;background:${pct > 80 ? 'var(--status-warn)' : 'var(--accent)'}"></div></div>
            </div>
          `;
        }).join('')
      : '<p class="muted">No connected servers</p>';

    const blHtml = activeBl.length > 0
      ? activeBl.map(b => `
          <div class="compact-row">
            <div class="row-gap">
              ${UI.icon('warning', { size: 16 })}
              <strong>${esc(b.userName)}</strong>
              <span class="tag mono">${esc(b.userId)}</span>
              <span class="tag">${esc(b.guildName)}</span>
            </div>
            <div class="row-gap">
              <span class="tag mono">${fmtSec(b.remainingSec)} left</span>
              <button type="button" class="btn btn-secondary btn-sm" data-log-unban="${esc(b.userId)}" data-log-guild="${esc(b.guildId)}">${UI.icon('checkmark', { size: 15 })}<span>Unban</span></button>
            </div>
          </div>
        `).join('')
      : '<p class="muted">No users currently blacklisted</p>';

    const itemsHtml = (data.items || []).length > 0
      ? data.items.map(ev => {
          const metaPairs = ev.meta && typeof ev.meta === 'object'
            ? Object.entries(ev.meta)
                .filter(([, v]) => v !== null && v !== undefined && v !== '')
                .slice(0, 5)
                .map(([k, v]) => `<span class="tag mono">${esc(k)}: ${esc(typeof v === 'object' ? JSON.stringify(v) : String(v))}</span>`)
                .join('')
            : '';
          const isWarn = ev.event_type === 'rate_limit_hit' || ev.event_type === 'user_blacklisted' || ev.event_type === 'audio_transcribe_failed';
          return `
            <div class="list-row ${isWarn ? 'warn-row' : ''}">
              <div class="row-between">
                <div class="row-gap">
                  ${eventIcon(ev.event_type)}
                  <span class="item-title" style="text-transform:capitalize">${esc(eventLabel(ev.event_type))}</span>
                  <span class="tag">${esc(guildNames.get(ev.guild_id) || ev.guild_id)}</span>
                  ${ev.user_id ? `<span class="tag mono">user:${esc(ev.user_id)}</span>` : ''}
                  ${ev.channel_id ? `<span class="tag mono">ch:${esc(ev.channel_id)}</span>` : ''}
                </div>
                <span class="mono muted" style="font-size:12px">${fmtDate(ev.created_at)}</span>
              </div>
              ${metaPairs ? `<div class="tag-row" style="margin-top:8px">${metaPairs}</div>` : ''}
            </div>
          `;
        }).join('')
      : `<div class="empty-state">${UI.icon('receipt', { size: 30 })}<div>No audit events match your filter</div></div>`;

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="head-with-icon">${UI.icon('receipt', { size: 22 })}<span>Audit logs &amp; rate limits</span></h1>
          <div class="page-sub">Real-time anti-abuse monitor, temporary blacklist, and full server audit trail</div>
        </div>
        <button class="btn btn-primary btn-sm" id="refreshLogsBtn">${UI.icon('reset', { size: 16 })}<span>Refresh</span></button>
      </div>

      <section class="kpi-row">
        <div class="kpi">
          <span class="kpi-label head-with-icon">${UI.icon('receipt', { size: 20 })}<span>Events logged</span></span>
          <span class="kpi-value mono">${st.totalEvents}</span>
          <span class="kpi-sub">${st.channelActions24h} channel actions (24h)</span>
        </div>
        <div class="kpi">
          <span class="kpi-label head-with-icon">${UI.icon('warning', { size: 20 })}<span>Rate limits (24h)</span></span>
          <span class="kpi-value mono">${st.rateLimits24h}</span>
          <span class="kpi-sub">${st.blacklists24h} auto-blacklisted</span>
        </div>
        <div class="kpi">
          <span class="kpi-label head-with-icon">${UI.icon('lock', { size: 20 })}<span>Active blacklist</span></span>
          <span class="kpi-value mono">${activeBl.length}</span>
          <span class="kpi-sub">Temporary anti-abuse holds</span>
        </div>
        <div class="kpi">
          <span class="kpi-label head-with-icon">${UI.icon('settings', { size: 20 })}<span>Config changes (24h)</span></span>
          <span class="kpi-value mono">${st.configChanges24h}</span>
          <span class="kpi-sub">Web Panel &amp; slash updates</span>
        </div>
      </section>

      <div class="grid-2">
        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('flash', { size: 16 })}<span>Live rate-limit monitor</span></h2></div>
          <div class="stack">${rlHtml}</div>
        </section>

        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('warning', { size: 16 })}<span>Active temporary blacklist (${activeBl.length})</span></h2></div>
          <div class="stack">${blHtml}</div>
        </section>
      </div>

      <section class="section">
        <div class="section-head">
          <h2 class="head-with-icon">${UI.icon('filter', { size: 16 })}<span>Audit trail (${data.total})</span></h2>
          <div class="row-gap">
            <div style="width:210px">
              <select id="logCategorySelect" class="select">
                <option value="" ${state.logCategory === '' ? 'selected' : ''}>All categories</option>
                <option value="ratelimit" ${state.logCategory === 'ratelimit' ? 'selected' : ''}>Rate limits &amp; anti-abuse</option>
                <option value="channels" ${state.logCategory === 'channels' ? 'selected' : ''}>Dynamic channels</option>
                <option value="recordings" ${state.logCategory === 'recordings' ? 'selected' : ''}>Recordings &amp; bookmarks</option>
                <option value="settings" ${state.logCategory === 'settings' ? 'selected' : ''}>Settings &amp; config</option>
              </select>
            </div>
            <div class="input-icon-wrap" style="width:240px">
              <span class="input-icon">${UI.icon('search', { size: 15 })}</span>
              <input id="logSearchInput" type="search" class="input" placeholder="Filter by event, user, actor..." value="${esc(state.logSearch)}" />
            </div>
          </div>
        </div>
        <div class="stack">${itemsHtml}</div>
      </section>
    `;

    UI.enhanceSelects($('viewRoot'));
    $('refreshLogsBtn').onclick = () => renderLogs();
    $('logCategorySelect').onchange = (e) => {
      state.logCategory = e.target.value;
      renderLogs();
    };
    let debounce = null;
    $('logSearchInput').oninput = (e) => {
      state.logSearch = e.target.value;
      clearTimeout(debounce);
      debounce = setTimeout(() => renderLogs(), 220);
    };
    document.querySelectorAll('[data-log-unban]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/guilds/${encodeURIComponent(btn.dataset.logGuild)}/blacklist/${encodeURIComponent(btn.dataset.logUnban)}`, { method: 'DELETE' });
        showToast('User removed from blacklist');
        renderLogs();
      };
    });
  }

  // ---- View: Server Settings ----
  async function renderSettings() {
    const gid = state.selectedGuildId || state.guilds[0]?.id;
    if (!gid) {
      $('viewRoot').innerHTML = `<div class="empty-state">${UI.icon('toggle-left', { size: 30 })}<span>Select a server to edit settings</span></div>`;
      return;
    }

    const [cfg, channels, keysData] = await Promise.all([
      api(`/api/guilds/${encodeURIComponent(gid)}/config`),
      api(`/api/guilds/${encodeURIComponent(gid)}/channels`),
      api('/api/keys').catch(() => ({ items: [] }))
    ]);
    const apiKeys = keysData.items || [];

    const voiceMap = new Map(channels.voice.map(c => [c.id, c.name]));
    const s = cfg.settings || {};

    const triggersHtml = (cfg.offices?.triggers || []).length > 0
      ? cfg.offices.triggers.map(tr => `
          <div class="compact-row">
            <span><strong>#${esc(voiceMap.get(tr.channelId) || tr.channelId)}</strong> · <span class="mono">${esc(tr.nameFormat || s.officeNameFormat)}</span></span>
            <button class="btn btn-secondary btn-sm" data-del-trigger="${esc(tr.channelId)}" type="button">${UI.icon('trash', { size: 15 })}<span>Remove</span></button>
          </div>
        `).join('')
      : '<p class="muted">No office triggers configured</p>';

    const templatesHtml = (cfg.skeletons || []).length > 0
      ? cfg.skeletons.map(sk => `
          <div class="compact-row">
            <span><strong>#${esc(voiceMap.get(sk.templateId) || sk.templateId)}</strong></span>
            <button class="btn btn-secondary btn-sm" data-del-template="${esc(sk.templateId)}" type="button">${UI.icon('trash', { size: 15 })}<span>Remove</span></button>
          </div>
        `).join('')
      : '<p class="muted">No skeleton templates configured</p>';

    const blacklistHtml = (cfg.blacklist || []).length > 0
      ? cfg.blacklist.map(b => `
          <div class="compact-row">
            <span class="mono">${esc(b.userId)}</span>
            <div class="row-gap">
              <span class="tag mono">Until ${fmtDate(b.expiresAt)}</span>
              <button class="btn btn-secondary btn-sm" data-unban="${esc(b.userId)}" type="button">Unban</button>
            </div>
          </div>
        `).join('')
      : '<p class="muted">No users currently blacklisted</p>';

    const recDestId = cfg.recording?.threadId || cfg.recording?.channelId || '';

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1 class="head-with-icon">${UI.icon('settings', { size: 22 })}<span>Settings</span></h1>
          <div class="page-sub">All changes persist in PostgreSQL and apply live without restarting the bot</div>
        </div>
      </div>

      <form id="settingsForm" class="stack" style="gap:24px">
        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('sliders', { size: 16 })}<span>General &amp; recording</span></h2></div>
          <div class="form-grid">
            <div class="form-group">
              <label class="field-label">Language</label>
              <select id="cfgLang" class="select">
                <option value="en" ${(cfg.language || 'en') === 'en' ? 'selected' : ''}>English (en)</option>
                <option value="pt" ${cfg.language === 'pt' ? 'selected' : ''}>Português (pt)</option>
                <option value="es" ${cfg.language === 'es' ? 'selected' : ''}>Español (es)</option>
              </select>
            </div>
            <div class="form-group">
              <label class="field-label">Auto-record voice channel</label>
              <select id="cfgRecVoice" class="select">
                <option value="">Disabled</option>
                ${channels.voice.map(c => `<option value="${esc(c.id)}" ${cfg.recording?.voiceChannelId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="field-label">Recording archive channel</label>
              <select id="cfgRecLog" class="select">
                <option value="">None</option>
                ${channels.text.map(c => `<option value="${esc(c.id)}" data-thread="${c.isThread ? '1' : '0'}" ${recDestId === c.id ? 'selected' : ''}>#${esc(c.name)}${c.isThread ? ' (thread)' : ''}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="field-label">Storage mode</label>
              <select id="cfgStorageMode" class="select">
                ${[
                  ['catbox', 'Catbox upload'],
                  ['s3', `S3 / R2 / MinIO${cfg.s3Configured ? '' : ' (env not set)'}`],
                  ['s3-local', `S3 / R2 / MinIO + local copy${cfg.s3Configured ? '' : ' (env not set)'}`],
                  ['discord', 'Discord attachment (<= 8 MB)'],
                  ['local', 'Local disk only'],
                  ['both', 'Catbox + local copy']
                ].map(([v, l]) => `<option value="${v}" ${(cfg.recordingStorage?.mode || 'catbox') === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label class="field-label">Storage folder / S3 prefix</label>
              <input id="cfgStorageFolder" class="input" value="${esc(cfg.recordingStorage?.folder || '')}" placeholder="e.g. staff-meetings" />
            </div>
          </div>
        </section>

        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('flash', { size: 16 })}<span>Dynamic channels &amp; rate limits</span></h2></div>
          <div class="form-grid">
            <div class="form-group">
              <label class="field-label">Default office name format</label>
              <input id="cfgOfficeFmt" class="input" value="${esc(s.officeNameFormat || "[P] {username}'s Office")}" />
            </div>
            <div class="form-group">
              <label class="field-label">Default office user limit (0 = unlimited)</label>
              <input id="cfgOfficeLimit" type="number" min="0" max="99" class="input" value="${s.officeUserLimit ?? 0}" />
            </div>
            <div class="form-group">
              <label class="field-label">Office empty delete delay (ms)</label>
              <input id="cfgOfficeDelay" type="number" min="1000" max="60000" class="input" value="${s.officeDeleteDelayMs ?? 5000}" />
            </div>
            <div class="form-group">
              <label class="field-label">Skeleton numbering format</label>
              <input id="cfgSkelFmt" class="input mono" value="${esc(s.skeletonNameFormat || '{baseName} #{number}')}" placeholder="{baseName} #{number}" />
              <div class="muted mono" id="skelFmtPreview" style="font-size:11px"></div>
            </div>
            <div class="form-group">
              <label class="field-label">Skeleton min empty channels</label>
              <input id="cfgSkelMin" type="number" min="1" max="5" class="input" value="${s.skeletonMinAvailable ?? 1}" />
            </div>
            <div class="form-group">
              <label class="field-label">Skeleton max per template</label>
              <input id="cfgSkelMax" type="number" min="1" max="30" class="input" value="${s.skeletonMaxPerTemplate ?? 10}" />
            </div>
            <div class="form-group">
              <label class="field-label">Max channel creations / min</label>
              <input id="cfgRateMax" type="number" min="1" max="60" class="input" value="${s.rateMaxPerMin ?? 10}" />
            </div>
            <div class="form-group">
              <label class="field-label">Per-user cooldown (ms)</label>
              <input id="cfgUserCd" type="number" min="1000" max="120000" class="input" value="${s.rateUserCooldownMs ?? 10000}" />
            </div>
            <div class="form-group">
              <label class="field-label">Blacklist duration (ms)</label>
              <input id="cfgBlMs" type="number" min="10000" max="3600000" class="input" value="${s.antiAbuseBlacklistMs ?? 300000}" />
            </div>
          </div>
          <div style="margin-top:14px">
            <span class="field-label">Skeleton numbering presets (<span class="mono">{baseName}</span>, <span class="mono">{number}</span>, <span class="mono">{number:02}</span>, <span class="mono">{roman}</span>)</span>
            <div class="row-gap">
              ${['{baseName} #{number}', '{baseName} {number:02}', '{baseName} — {number}', '{baseName} {roman}', '#{number} · {baseName}'].map(p =>
                `<button type="button" class="btn btn-secondary btn-sm mono" data-skel-preset="${esc(p)}">${esc(p)}</button>`
              ).join('')}
            </div>
          </div>
        </section>

        <div class="settings-actions">
          <span class="muted" style="font-size:12px">Applies live across all active voice channels</span>
          <button type="submit" class="btn btn-primary">${UI.icon('saved', { size: 15 })}<span>Save settings</span></button>
        </div>
      </form>

      <div class="grid-2">
        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('briefcase', { size: 16 })}<span>Office triggers</span></h2></div>
          <form id="addTriggerForm" class="row-gap" style="margin-bottom:12px">
            <div style="flex:1;min-width:160px">
              <select id="newTriggerChannel" class="select">
                ${channels.voice.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <input id="newTriggerFormat" class="input" style="flex:1;min-width:160px" placeholder="Optional format: Room - {username}" />
            <button type="submit" class="btn btn-secondary btn-sm">${UI.icon('plus', { size: 16 })}<span>Add</span></button>
          </form>
          <div class="stack">${triggersHtml}</div>
        </section>

        <section class="section">
          <div class="section-head"><h2 class="head-with-icon">${UI.icon('cube', { size: 16 })}<span>Skeleton templates</span></h2></div>
          <form id="addTemplateForm" class="row-gap" style="margin-bottom:12px">
            <div style="flex:1;min-width:160px">
              <select id="newTemplateChannel" class="select">
                ${channels.voice.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <button type="submit" class="btn btn-secondary btn-sm">${UI.icon('plus', { size: 16 })}<span>Add</span></button>
          </form>
          <div class="stack">${templatesHtml}</div>
        </section>
      </div>

      <section class="section">
        <div class="section-head"><h2 class="head-with-icon">${UI.icon('lock', { size: 20 })}<span>Temporary blacklist</span></h2></div>
        <div class="stack">${blacklistHtml}</div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2 class="head-with-icon">${UI.icon('key', { size: 20 })}<span>Developer REST API &amp; keys</span></h2>
          <div class="row-gap">
            <a class="btn btn-secondary btn-sm mono" href="/api/v1/openapi.json" target="_blank" rel="noopener">OpenAPI 3.1 JSON</a>
          </div>
        </div>
        <p class="body-muted" style="margin-top:0;margin-bottom:14px">
          Query recordings, transcripts, bookmarks, analytics, knowledge graphs, audit logs, and grounded Call Q&amp;A programmatically via <code class="mono">${esc(window.location.origin)}/api/v1/*</code> using <code class="mono">Authorization: Bearer &lt;key&gt;</code> or <code class="mono">x-api-key</code>.
        </p>
        <div id="newApiKeyBanner" class="subcard hidden" style="margin-bottom:14px">
          <div class="row-between">
            <span class="item-title">New API key created — copy it now (shown once)</span>
            <button type="button" class="btn btn-primary btn-sm" id="copyNewApiKeyBtn">Copy key</button>
          </div>
          <div id="newApiKeyValue" class="mono" style="margin-top:8px;font-size:12.5px;word-break:break-all;color:var(--accent)"></div>
        </div>
        <form id="createApiKeyForm" class="form-grid" style="margin-bottom:14px">
          <div class="form-group">
            <label class="field-label">Key name</label>
            <input id="apiKeyNameInput" class="input" placeholder="e.g. Zapier Sync / BI Dashboard" required />
          </div>
          <div class="form-group">
            <label class="field-label">Server scope</label>
            <select id="apiKeyScopeSelect" class="select">
              <option value="">All accessible servers</option>
              <option value="${esc(gid)}">This server only</option>
            </select>
          </div>
          <div class="form-group" style="justify-content:flex-end">
            <button type="submit" class="btn btn-primary">${UI.icon('plus', { size: 16 })}<span>Generate API key</span></button>
          </div>
        </form>
        <div class="stack" style="margin-bottom:14px">
          ${apiKeys.length > 0
            ? apiKeys.map(k => `
                <div class="compact-row">
                  <div class="row-gap">
                    <strong>${esc(k.name)}</strong>
                    <span class="tag mono">${esc(k.key_prefix)}</span>
                    <span class="tag">${k.guild_id ? 'Single server' : 'All servers'}</span>
                  </div>
                  <div class="row-gap">
                    <span class="muted mono" style="font-size:11.5px">${k.last_used_at ? `Used ${fmtDate(k.last_used_at)}` : `Created ${fmtDate(k.created_at)}`}</span>
                    <button type="button" class="btn btn-secondary btn-sm" data-revoke-key="${esc(k.id)}">${UI.icon('trash', { size: 15 })}<span>Revoke</span></button>
                  </div>
                </div>
              `).join('')
            : '<p class="muted">No API keys generated yet</p>'}
        </div>
        <pre class="subcard mono" style="font-size:11.5px;overflow-x:auto;color:var(--text-secondary)">curl -H "Authorization: Bearer dc_live_..." "${esc(window.location.origin)}/api/v1/recordings?limit=10"
curl -X POST -H "x-api-key: dc_live_..." -H "Content-Type: application/json" -d '{"question":"What decisions were made?"}' "${esc(window.location.origin)}/api/v1/ask"</pre>
      </section>
    `;

    UI.enhanceSelects($('viewRoot'));

    const toRoman = (n) => ['I', 'II', 'III'][n - 1] || String(n);
    const updateSkelPreview = () => {
      const fmt = ($('cfgSkelFmt').value || '{baseName} #{number}').trim();
      const renderSample = (num) => fmt
        .replace(/\{baseName\}/g, 'Lobby')
        .replace(/\{number:02\}/g, String(num).padStart(2, '0'))
        .replace(/\{number\}/g, String(num))
        .replace(/\{roman\}/g, toRoman(num));
      $('skelFmtPreview').textContent = `Preview: ${renderSample(1)}, ${renderSample(2)}, ${renderSample(3)}`;
    };
    updateSkelPreview();
    $('cfgSkelFmt').oninput = updateSkelPreview;
    document.querySelectorAll('[data-skel-preset]').forEach(btn => {
      btn.onclick = () => {
        $('cfgSkelFmt').value = btn.dataset.skelPreset;
        updateSkelPreview();
      };
    });

    $('settingsForm').onsubmit = async (e) => {
      e.preventDefault();
      const logOpt = $('cfgRecLog').selectedOptions[0];
      const isThread = logOpt?.dataset?.thread === '1';
      const voiceId = $('cfgRecVoice').value;
      const logId = $('cfgRecLog').value;
      try {
        await api(`/api/guilds/${encodeURIComponent(gid)}/config`, {
          method: 'PUT',
          body: {
            language: $('cfgLang').value,
            recording: voiceId ? { voiceChannelId: voiceId, channelId: isThread ? null : logId, threadId: isThread ? logId : null } : null,
            recordingStorage: { mode: $('cfgStorageMode').value, folder: $('cfgStorageFolder').value.trim() || null },
            settings: {
              officeNameFormat: $('cfgOfficeFmt').value.trim(),
              officeUserLimit: Number($('cfgOfficeLimit').value),
              officeDeleteDelayMs: Number($('cfgOfficeDelay').value),
              skeletonNameFormat: $('cfgSkelFmt').value.trim() || '{baseName} #{number}',
              skeletonMinAvailable: Number($('cfgSkelMin').value),
              skeletonMaxPerTemplate: Number($('cfgSkelMax').value),
              rateMaxPerMin: Number($('cfgRateMax').value),
              rateUserCooldownMs: Number($('cfgUserCd').value),
              antiAbuseBlacklistMs: Number($('cfgBlMs').value)
            }
          }
        });
        showToast('Settings saved');
      } catch (err) { showToast(err.message); }
    };

    $('addTriggerForm').onsubmit = async (e) => {
      e.preventDefault();
      await api(`/api/guilds/${encodeURIComponent(gid)}/triggers`, {
        method: 'POST',
        body: { channelId: $('newTriggerChannel').value, nameFormat: $('newTriggerFormat').value.trim() || null }
      });
      showToast('Office trigger added');
      renderSettings();
    };

    $('addTemplateForm').onsubmit = async (e) => {
      e.preventDefault();
      await api(`/api/guilds/${encodeURIComponent(gid)}/templates`, {
        method: 'POST',
        body: { templateId: $('newTemplateChannel').value }
      });
      showToast('Skeleton template added');
      renderSettings();
    };

    document.querySelectorAll('[data-del-trigger]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/guilds/${encodeURIComponent(gid)}/triggers/${encodeURIComponent(btn.dataset.delTrigger)}`, { method: 'DELETE' });
        showToast('Office trigger removed');
        renderSettings();
      };
    });

    document.querySelectorAll('[data-del-template]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/guilds/${encodeURIComponent(gid)}/templates/${encodeURIComponent(btn.dataset.delTemplate)}`, { method: 'DELETE' });
        showToast('Skeleton template removed');
        renderSettings();
      };
    });

    document.querySelectorAll('[data-unban]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/guilds/${encodeURIComponent(gid)}/blacklist/${encodeURIComponent(btn.dataset.unban)}`, { method: 'DELETE' });
        showToast('User removed from blacklist');
        renderSettings();
      };
    });

    $('createApiKeyForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const created = await api('/api/keys', {
          method: 'POST',
          body: {
            name: $('apiKeyNameInput').value.trim(),
            guildId: $('apiKeyScopeSelect').value || null
          }
        });
        $('apiKeyNameInput').value = '';
        if (created?.rawKey) {
          $('newApiKeyValue').textContent = created.rawKey;
          $('newApiKeyBanner').classList.remove('hidden');
          $('copyNewApiKeyBtn').onclick = async () => {
            try {
              await navigator.clipboard.writeText(created.rawKey);
              showToast('API key copied to clipboard', { type: 'success' });
            } catch {
              showToast('Select and copy the key manually', { type: 'info' });
            }
          };
          showToast(`API key "${created.name}" generated`, { type: 'success' });
        }
      } catch (err) {
        showToast(err.message, { type: 'error' });
      }
    };

    document.querySelectorAll('[data-revoke-key]').forEach(btn => {
      btn.onclick = async () => {
        const ok = await UI.confirmModal({
          title: 'Revoke API key?',
          description: 'Any external integration using this key will immediately receive HTTP 401 Unauthorized.',
          iconName: 'key',
          confirmText: 'Revoke key',
          danger: true
        });
        if (!ok) return;
        await api(`/api/keys/${encodeURIComponent(btn.dataset.revokeKey)}`, { method: 'DELETE' });
        showToast('API key revoked', { type: 'warning' });
        renderSettings();
      };
    });
  }

  // ---- View: Grounded Call-Audio Chat (/chat) ----
  function renderChatMarkdown(raw) {
    return esc(raw || '')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code class="mono" style="background:var(--surface);padding:1px 5px;border-radius:4px;font-size:12px">$1</code>');
  }

  async function renderChat() {
    const gid = state.selectedGuildId;
    const qs = gid ? `guildId=${encodeURIComponent(gid)}&` : '';
    const [recData, sessData] = await Promise.all([
      api(`/api/recordings?${qs}limit=50`),
      api(`/api/chat/sessions?${qs}`).catch(() => ({ items: [] }))
    ]);
    const recordings = recData.items || [];
    state.chatSessions = sessData.items || [];

    // Load active session if selected (or keep empty new chat when pending question / none selected)
    if (state.chatSessionId && !state.chatSessions.some(s => s.id === state.chatSessionId)) {
      state.chatSessionId = null;
      state.chatMessages = [];
    }
    if (!state.chatSessionId && !state.chatPendingQuestion && state.chatSessions.length > 0 && state.chatMessages.length === 0) {
      state.chatSessionId = state.chatSessions[0].id;
    }
    if (state.chatSessionId) {
      const fullSess = await api(`/api/chat/sessions/${encodeURIComponent(state.chatSessionId)}`).catch(() => null);
      if (fullSess) {
        state.chatMessages = fullSess.messages || [];
        state.chatRecordingId = fullSess.recording_id || '';
      }
    }

    if (state.chatRecordingId && !recordings.some(r => r.id === state.chatRecordingId)) {
      state.chatRecordingId = '';
    }

    const latestTitle = recordings[0]?.title || '';
    const suggestions = recordings.length > 0
      ? [
          'What decisions were made in the recorded calls?',
          'How was the overall sentiment and tone across calls?',
          'Which bookmarks and action items were saved?',
          'Who spoke the most and what was their speaking pace?',
          'What is the capital of France?'
        ]
      : [];

    $('viewRoot').innerHTML = `
      <div class="chat-page-wrap">
        <div class="page-head">
          <div>
            <h1 class="head-with-icon">${UI.icon('message', { size: 26 })}<span>AI Agent</span></h1>
            <div class="page-sub">Multi-session AI agent grounded in recorded call transcripts, sentiments, speaker metrics, bookmarks, actions, and decisions — refuses anything outside the recordings</div>
          </div>
          <div class="row-gap">
            <span class="chat-guard-pill">
              ${UI.icon('lock', { size: 15 })}
              <span>Recorded audio only</span>
            </span>
          </div>
        </div>

        <div class="chat-workspace">
          <aside class="chat-sessions-panel">
            <div class="chat-sessions-head">
              <span class="item-title" style="font-size:13px">Sessions</span>
              <button type="button" class="btn btn-primary btn-sm" id="newChatSessionBtn">
                ${UI.icon('plus', { size: 15 })}
                <span>New chat</span>
              </button>
            </div>
            <div id="chatSessionsList" class="chat-sessions-list"></div>
          </aside>

          <section class="chat-shell">
            <div class="chat-topbar">
              <div class="row-gap" style="flex:1;min-width:220px">
                <span class="muted" style="font-size:12px">Scope:</span>
                <div style="width:min(340px, 100%)">
                  <select id="chatScopeSelect" class="select">
                    <option value="" ${state.chatRecordingId === '' ? 'selected' : ''}>All recorded calls (${recordings.length})</option>
                    ${recordings.map(r => `<option value="${esc(r.id)}" ${state.chatRecordingId === r.id ? 'selected' : ''}>${esc(r.title)} (${esc(r.duration_str)})</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="row-gap">
                <span class="tag mono">/ask in Discord</span>
              </div>
            </div>

            <div id="chatMessages" class="chat-messages"></div>

            <form id="chatForm" class="chat-composer">
              <textarea id="chatInput" class="chat-input" rows="1" placeholder="${recordings.length > 0 ? 'Ask something discussed, decided, or bookmarked in the recorded calls…' : 'No recorded calls indexed yet…'}" ${recordings.length === 0 ? 'disabled' : ''}></textarea>
              <button type="submit" id="chatSendBtn" class="btn btn-primary" ${recordings.length === 0 ? 'disabled' : ''}>
                ${UI.icon('send', { size: 16 })}
                <span>Ask</span>
              </button>
            </form>
          </section>
        </div>
      </div>
    `;

    UI.enhanceSelects($('viewRoot'));
    const sessionsListEl = $('chatSessionsList');
    const msgHost = $('chatMessages');
    const inputEl = $('chatInput');
    const sendBtn = $('chatSendBtn');

    function paintSessions() {
      if (!state.chatSessions.length) {
        sessionsListEl.innerHTML = `<div class="muted" style="font-size:12px;padding:14px 10px;text-align:center">No chat sessions yet.<br/>Ask a question to start one.</div>`;
        return;
      }
      sessionsListEl.innerHTML = state.chatSessions.map(s => {
        const active = s.id === state.chatSessionId;
        return `
          <div class="chat-session-item ${active ? 'active' : ''}" data-open-session="${esc(s.id)}" role="button" tabindex="0">
            <div class="chat-session-info">
              <div class="chat-session-title">${esc(s.title || 'New chat')}</div>
              <div class="chat-session-meta">${s.message_count || 0} msg(s)</div>
            </div>
            <button type="button" class="chat-session-del" data-del-session="${esc(s.id)}" title="Delete session" aria-label="Delete session">
              ${UI.icon('trash', { size: 14 })}
            </button>
          </div>
        `;
      }).join('');

      sessionsListEl.querySelectorAll('[data-open-session]').forEach(el => {
        el.onclick = async (e) => {
          if (e.target.closest('[data-del-session]')) return;
          const sid = el.dataset.openSession;
          if (sid === state.chatSessionId) return;
          state.chatSessionId = sid;
          const full = await api(`/api/chat/sessions/${encodeURIComponent(sid)}`).catch(() => null);
          if (full) {
            state.chatMessages = full.messages || [];
            state.chatRecordingId = full.recording_id || '';
            const scopeEl = $('chatScopeSelect');
            if (scopeEl) {
              scopeEl.value = state.chatRecordingId;
              scopeEl._syncCustomSelect?.();
            }
          }
          paintSessions();
          paintMessages(false);
        };
      });

      sessionsListEl.querySelectorAll('[data-del-session]').forEach(btn => {
        btn.onclick = async (e) => {
          e.stopPropagation();
          const sid = btn.dataset.delSession;
          await api(`/api/chat/sessions/${encodeURIComponent(sid)}`, { method: 'DELETE' });
          state.chatSessions = state.chatSessions.filter(s => s.id !== sid);
          if (state.chatSessionId === sid) {
            state.chatSessionId = state.chatSessions[0]?.id || null;
            if (state.chatSessionId) {
              const nextFull = await api(`/api/chat/sessions/${encodeURIComponent(state.chatSessionId)}`).catch(() => null);
              state.chatMessages = nextFull?.messages || [];
            } else {
              state.chatMessages = [];
            }
          }
          showToast('Chat session deleted', { type: 'warning' });
          paintSessions();
          paintMessages(false);
        };
      });
    }

    function paintMessages(isLoading = false) {
      if (state.chatMessages.length === 0 && !isLoading) {
        msgHost.innerHTML = `
          <div class="chat-welcome">
            ${UI.icon('headphones', { size: 34 })}
            <h2>Ask your recorded calls</h2>
            <p>${recordings.length > 0
              ? `Searching strictly across ${recordings.length} recorded call(s)${latestTitle ? ` (latest: “${esc(latestTitle)}”)` : ''}. Questions unrelated to recorded audio are automatically refused.`
              : 'Record a voice call first — once transcribed and stored, you can ask questions strictly based on those recordings.'}</p>
            ${suggestions.length > 0 ? `
              <div class="chat-suggestions">
                ${suggestions.map(s => `<button type="button" class="chat-sug-btn" data-chat-sug="${esc(s)}">${esc(s)}</button>`).join('')}
              </div>` : ''}
          </div>
        `;
        msgHost.querySelectorAll('[data-chat-sug]').forEach(btn => {
          btn.onclick = () => submitQuestion(btn.dataset.chatSug);
        });
        return;
      }

      const html = state.chatMessages.map(m => {
        if (m.role === 'user') {
          return `<div class="chat-msg user"><div class="chat-bubble">${esc(m.content)}</div></div>`;
        }
        const citesHtml = (m.citations || []).length > 0
          ? `<div class="chat-citations">
              ${m.citations.map(c => `
                <button type="button" class="chat-cite-chip" data-cite-rec="${esc(c.recordingId)}" data-cite-sec="${c.timestampSec || 0}" title="${esc(c.quote || '')}">
                  ${UI.icon('clock', { size: 14 })}
                  <span>${esc(c.recordingTitle)}</span>
                  <span class="mono">${esc(c.timestampStr)}</span>
                  ${c.speaker ? `<span class="muted">· ${esc(c.speaker)}</span>` : ''}
                </button>
              `).join('')}
            </div>`
          : '';
        return `
          <div class="chat-msg assistant ${m.refusal ? 'refusal' : ''}">
            <div class="chat-bubble">${renderChatMarkdown(m.content)}</div>
            ${citesHtml}
            <div class="chat-meta">${m.refusal ? 'Guardrail refusal · Not found in recorded audio' : `Grounded in ${m.recordingsSearched || 0} call(s)`}${m.provider ? ` · ${esc(m.provider)}` : ''}</div>
          </div>
        `;
      }).join('');

      const loadingHtml = isLoading
        ? `<div class="chat-msg assistant"><div class="chat-bubble"><div class="chat-typing"><span></span><span></span><span></span></div></div></div>`
        : '';

      msgHost.innerHTML = html + loadingHtml;
      msgHost.querySelectorAll('[data-cite-rec]').forEach(btn => {
        btn.onclick = () => navigate('recording-detail', btn.dataset.citeRec, { t: btn.dataset.citeSec });
      });
      msgHost.scrollTop = msgHost.scrollHeight;
    }

    let sending = false;
    async function submitQuestion(rawText) {
      const q = String(rawText || '').trim();
      if (!q || sending || recordings.length === 0) return;
      sending = true;
      sendBtn.disabled = true;
      inputEl.value = '';
      inputEl.style.height = 'auto';

      const history = state.chatMessages.slice(-6).map(m => ({ role: m.role, content: m.content }));
      state.chatMessages.push({ role: 'user', content: q });
      paintMessages(true);

      try {
        const res = await api('/api/chat/ask', {
          method: 'POST',
          body: {
            guildId: state.selectedGuildId || undefined,
            recordingId: state.chatRecordingId || undefined,
            sessionId: state.chatSessionId || undefined,
            question: q,
            history
          }
        });
        if (res.sessionId) {
          state.chatSessionId = res.sessionId;
        }
        state.chatMessages.push({
          role: 'assistant',
          content: res.answer,
          refusal: Boolean(res.groundedOnlyRefusal || !res.answered),
          citations: res.citations || [],
          recordingsSearched: res.recordingsSearched || 0,
          provider: res.provider || ''
        });
        const refreshed = await api(`/api/chat/sessions?${qs}`).catch(() => null);
        if (refreshed?.items) state.chatSessions = refreshed.items;
      } catch (err) {
        state.chatMessages.push({
          role: 'assistant',
          content: `Could not query recordings: ${err.message}`,
          refusal: true,
          citations: [],
          recordingsSearched: 0
        });
        showToast(err.message, { type: 'error' });
      } finally {
        sending = false;
        sendBtn.disabled = false;
        paintSessions();
        paintMessages(false);
        inputEl.focus();
      }
    }

    $('newChatSessionBtn').onclick = async () => {
      if (state.chatMessages.length === 0) {
        inputEl.focus();
        showToast('Current chat is already empty', { type: 'info' });
        return;
      }
      const existingEmpty = state.chatSessions.find(s => Number(s.message_count || 0) === 0);
      if (existingEmpty) {
        state.chatSessionId = existingEmpty.id;
        state.chatMessages = [];
        paintSessions();
        paintMessages(false);
        inputEl.focus();
        return;
      }
      const created = await api('/api/chat/sessions', {
        method: 'POST',
        body: { guildId: state.selectedGuildId || null, recordingId: state.chatRecordingId || null, title: 'New chat' }
      });
      state.chatSessionId = created.id;
      state.chatMessages = [];
      state.chatSessions = [created, ...state.chatSessions.filter(s => s.id !== created.id)];
      paintSessions();
      paintMessages(false);
      inputEl.focus();
      showToast('Started new chat session', { type: 'info' });
    };

    $('chatScopeSelect').onchange = async (e) => {
      state.chatRecordingId = e.target.value;
      if (state.chatSessionId) {
        await api(`/api/chat/sessions/${encodeURIComponent(state.chatSessionId)}`, {
          method: 'PATCH',
          body: { recordingId: state.chatRecordingId || null }
        }).catch(() => {});
      }
      showToast(state.chatRecordingId ? 'Scoped chat to selected recording' : 'Scoped chat to all recorded calls', { type: 'info' });
    };

    $('chatForm').onsubmit = (e) => {
      e.preventDefault();
      submitQuestion(inputEl.value);
    };

    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submitQuestion(inputEl.value);
      }
    });
    inputEl.addEventListener('input', () => {
      inputEl.style.height = 'auto';
      inputEl.style.height = `${Math.min(140, inputEl.scrollHeight)}px`;
    });

    paintSessions();
    paintMessages(false);

    if (state.chatPendingQuestion) {
      const pending = state.chatPendingQuestion;
      state.chatPendingQuestion = '';
      state.chatSessionId = null;
      state.chatMessages = [];
      submitQuestion(pending);
    }
  }

  // ---- Command K Palette (Ctrl+K / Cmd+K) ----
  function initCommandPalette() {
    const overlay = $('cmdkOverlay');
    const input = $('cmdkInput');
    const list = $('cmdkList');
    const trigger = $('cmdkTrigger');
    const hint = $('cmdkShortcutHint');
    if (!overlay || !input || !list) return;

    const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
    if (hint) hint.textContent = isMac ? '⌘K' : 'Ctrl K';

    let isOpen = false;
    let activeIndex = 0;
    let cachedRecs = [];
    let cachedBms = [];
    let lastFetchGuild = '__none__';
    let flatItems = [];

    async function refreshCache() {
      const gid = state.selectedGuildId || '';
      if (lastFetchGuild === gid && cachedRecs.length > 0) return;
      lastFetchGuild = gid;
      const qs = gid ? `guildId=${encodeURIComponent(gid)}&` : '';
      const [recs, bms] = await Promise.all([
        api(`/api/recordings?${qs}limit=25`).catch(() => ({ items: [] })),
        api(`/api/bookmarks?${qs}limit=20`).catch(() => ({ items: [] }))
      ]);
      cachedRecs = recs.items || [];
      cachedBms = bms.items || [];
    }

    function buildGroups(query) {
      const q = (query || '').trim().toLowerCase();
      const match = (str) => !q || String(str || '').toLowerCase().includes(q);

      const navItems = [
        { id: 'nav:overview', title: 'Overview', sub: 'Dashboard & analytics', icon: 'home', run: () => navigate('overview') },
        { id: 'nav:recordings', title: 'Recordings', sub: 'Search calls & transcripts', icon: 'headphones', run: () => navigate('recordings') },
        { id: 'nav:chat', title: 'AI Agent', sub: 'Ask about transcripts, sentiments & decisions', icon: 'message', run: () => navigate('chat') },
        { id: 'nav:knowledge', title: 'Knowledge', sub: 'Speakers, topics & decisions', icon: 'globe', run: () => navigate('knowledge') },
        { id: 'nav:bookmarks', title: 'Bookmarks & notes', sub: 'Saved call moments', icon: 'bookmark', run: () => navigate('bookmarks') },
        { id: 'nav:live', title: 'Live voice', sub: 'Active recordings & rooms', icon: 'headset', run: () => navigate('live') },
        { id: 'nav:logs', title: 'Audit logs & rate limits', sub: 'Anti-abuse & audit trail', icon: 'receipt', run: () => navigate('logs') },
        { id: 'nav:settings', title: 'Settings', sub: 'Server & storage config', icon: 'settings', run: () => navigate('settings') }
      ].filter(it => match(`${it.title} ${it.sub}`));

      const recItems = cachedRecs
        .filter(r => match(`${r.title} ${r.channel_name} ${r.overview}`))
        .slice(0, 6)
        .map(r => ({
          id: `rec:${r.id}`,
          title: r.title,
          sub: `#${r.channel_name || 'Voice'} · ${r.duration_str}`,
          icon: 'headphones',
          run: () => navigate('recording-detail', r.id)
        }));

      const bmItems = cachedBms
        .filter(b => match(`${b.label} ${b.note} ${b.recording_title}`))
        .slice(0, 5)
        .map(b => ({
          id: `bm:${b.id}`,
          title: b.label,
          sub: `${b.recording_title} · ${b.timestamp_str}`,
          icon: 'pin',
          run: () => navigate('recording-detail', b.recording_id, { t: b.timestamp_sec })
        }));

      const actionItems = [
        ...(q.length >= 2 ? [{
          id: 'act:ask',
          title: `AI Agent: "${query.trim()}"`,
          sub: 'Answer strictly from recordings',
          icon: 'message',
          run: () => {
            state.chatPendingQuestion = query.trim();
            navigate('chat');
          }
        }] : []),
        {
          id: 'act:theme',
          title: 'Toggle light / dark theme',
          sub: 'Appearance',
          icon: 'weather-moon',
          run: () => {
            const cur = document.documentElement.getAttribute('data-theme');
            document.querySelector(`[data-theme-choice="${cur === 'dark' ? 'light' : 'dark'}"]`)?.click();
          }
        },
        {
          id: 'act:sound',
          title: UI.isSoundEnabled() ? 'Mute icon sounds' : 'Enable icon sounds',
          sub: 'Interface audio',
          icon: 'bell',
          run: () => $('soundToggle')?.click()
        },
        {
          id: 'act:refresh',
          title: 'Refresh current view',
          sub: 'Reload data from server',
          icon: 'reset',
          run: () => {
            renderCurrentRoute();
            showToast('View refreshed', { type: 'info' });
          }
        }
      ].filter(it => it.id === 'act:ask' || match(`${it.title} ${it.sub}`));

      const groups = [];
      if (q.length >= 2 && actionItems[0]?.id === 'act:ask') {
        groups.push({ label: 'Ask recorded calls', items: [actionItems.shift()] });
      }
      if (navItems.length) groups.push({ label: 'Navigation', items: navItems });
      if (recItems.length) groups.push({ label: 'Recordings', items: recItems });
      if (bmItems.length) groups.push({ label: 'Bookmarks', items: bmItems });
      if (actionItems.length) groups.push({ label: 'Actions', items: actionItems });
      return groups;
    }

    function renderPalette() {
      const groups = buildGroups(input.value);
      flatItems = [];
      if (groups.length === 0) {
        list.innerHTML = '<div class="cmdk-empty">No matching commands, recordings, or bookmarks.</div>';
        return;
      }
      const html = groups.map(g => {
        const rows = g.items.map(item => {
          const idx = flatItems.length;
          flatItems.push(item);
          return `
            <button type="button" class="cmdk-item ${idx === activeIndex ? 'active' : ''}" data-cmdk-idx="${idx}" role="option" aria-selected="${idx === activeIndex}">
              <span class="cmdk-item-left">
                ${UI.icon(item.icon, { size: 16 })}
                <span class="cmdk-item-title">${esc(item.title)}</span>
              </span>
              <span class="cmdk-item-sub">${esc(item.sub)}</span>
            </button>
          `;
        }).join('');
        return `<div class="cmdk-group-title">${esc(g.label)}</div>${rows}`;
      }).join('');

      list.innerHTML = html;
      if (activeIndex >= flatItems.length) activeIndex = Math.max(0, flatItems.length - 1);

      list.querySelectorAll('[data-cmdk-idx]').forEach(btn => {
        btn.onmouseenter = () => {
          activeIndex = Number(btn.dataset.cmdkIdx);
          list.querySelectorAll('.cmdk-item').forEach((el, i) => el.classList.toggle('active', i === activeIndex));
        };
        btn.onclick = () => runSelected(Number(btn.dataset.cmdkIdx));
      });
    }

    function runSelected(idx) {
      const item = flatItems[idx];
      if (!item) return;
      closePalette();
      item.run();
    }

    async function openPalette() {
      if ($('appShell')?.classList.contains('hidden')) return;
      isOpen = true;
      activeIndex = 0;
      input.value = '';
      overlay.setAttribute('aria-hidden', 'false');
      overlay.classList.add('open');
      renderPalette();
      requestAnimationFrame(() => input.focus());
      await refreshCache();
      if (isOpen) renderPalette();
    }

    function closePalette() {
      isOpen = false;
      overlay.classList.remove('open');
      overlay.setAttribute('aria-hidden', 'true');
    }

    trigger?.addEventListener('click', openPalette);
    $('popSearchBtn')?.addEventListener('click', () => {
      $('profilePopover')?.classList.remove('open');
      $('profilePopover')?.setAttribute('aria-hidden', 'true');
      $('profileTrigger')?.setAttribute('aria-expanded', 'false');
      openPalette();
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closePalette();
    });
    input.addEventListener('input', () => {
      activeIndex = 0;
      renderPalette();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (flatItems.length) {
          activeIndex = (activeIndex + 1) % flatItems.length;
          renderPalette();
          list.querySelector('.cmdk-item.active')?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (flatItems.length) {
          activeIndex = (activeIndex - 1 + flatItems.length) % flatItems.length;
          renderPalette();
          list.querySelector('.cmdk-item.active')?.scrollIntoView({ block: 'nearest' });
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        runSelected(activeIndex);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closePalette();
      }
    });

    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (isOpen) closePalette();
        else openPalette();
      } else if (e.key === 'Escape' && isOpen) {
        closePalette();
      }
    });
  }

  let routeRenderToken = 0;
  async function renderCurrentRoute() {
    if (location.hash === '#/login' && !state.authMeta?.authRequired) {
      showAuth('', { previewMode: true });
      return;
    }
    if ($('authScreen') && !$('authScreen').classList.contains('hidden') && state.authMeta?.authenticated) {
      $('authScreen').classList.add('hidden');
      $('appShell').classList.remove('hidden');
    }
    const token = ++routeRenderToken;
    stopLivePolling();
    const prevRoute = state.route;
    const prevRecId = state.selectedRecordingId;
    parseHash();
    const isRouteSwitch = state.hasMountedRoute && (prevRoute !== state.route || prevRecId !== state.selectedRecordingId);
    highlightNav(!state.hasMountedRoute);

    const root = $('viewRoot');
    if (isRouteSwitch && root) {
      root.classList.remove('view-entering');
      root.classList.add('view-leaving');
      await new Promise(r => setTimeout(r, 95));
      if (token !== routeRenderToken) return;
    }

    try {
      if (state.route === 'overview') await renderOverview();
      else if (state.route === 'recordings') await renderRecordings();
      else if (state.route === 'recording-detail') await renderRecordingDetail();
      else if (state.route === 'chat') await renderChat();
      else if (state.route === 'knowledge') await renderKnowledge();
      else if (state.route === 'bookmarks') await renderBookmarks();
      else if (state.route === 'live') await renderLive();
      else if (state.route === 'logs') await renderLogs();
      else if (state.route === 'settings') await renderSettings();
    } catch (err) {
      if (err.message !== 'Unauthorized') {
        root.innerHTML = `
          <div class="error-state-plain">
            ${UI.icon('warning', { size: 34 })}
            <h2>${esc(err.message || 'Something went wrong')}</h2>
            <p>Could not reach the Discord Calls backend. Check that the bot server is running and try again.</p>
            <button type="button" class="btn btn-secondary btn-sm" id="retryErrorBtn">${UI.icon('reset', { size: 15 })}<span>Try again</span></button>
          </div>
        `;
        if ($('retryErrorBtn')) $('retryErrorBtn').onclick = () => renderCurrentRoute();
      }
    }

    if (token !== routeRenderToken) return;
    state.hasMountedRoute = true;
    UI.translateTree(root);
    if (root) {
      root.classList.remove('view-leaving');
      root.classList.remove('view-entering');
      void root.offsetWidth;
      root.classList.add('view-entering');
    }
  }

  // ---- Init ----
  async function init() {
    // 3-way Theme (System / Light / Dark) with smooth sliding indicator
    const mqLight = window.matchMedia?.('(prefers-color-scheme: light)');
    let themePref = localStorage.getItem('dc_theme') || 'dark';
    const syncPopSliders = (instant = false) => {
      document.querySelectorAll('#profilePopover .pop-seg, #authScreen .pop-seg').forEach(el => el._syncIndicator?.(instant));
    };
    const applyTheme = (pref, instant = false) => {
      themePref = ['system', 'light', 'dark'].includes(pref) ? pref : 'dark';
      localStorage.setItem('dc_theme', themePref);
      const effective = themePref === 'system' ? (mqLight?.matches ? 'light' : 'dark') : themePref;
      document.documentElement.setAttribute('data-theme', effective);
      document.querySelectorAll('[data-theme-choice]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.themeChoice === themePref);
      });
      syncPopSliders(instant);
    };
    UI.enhanceSlidingGroups($('profilePopover'));
    UI.enhanceSlidingGroups($('authScreen'));
    applyTheme(themePref, true);
    mqLight?.addEventListener?.('change', () => { if (themePref === 'system') applyTheme('system', true); });
    document.querySelectorAll('[data-theme-choice]').forEach(btn => {
      btn.onclick = () => applyTheme(btn.dataset.themeChoice, false);
    });

    // Language toggle (PT / EN) with smooth sliding indicator + real live UI translation
    let uiLang = UI.getLang();
    const applyLang = (lang, notify = false) => {
      const nextLang = lang === 'pt' ? 'pt' : 'en';
      const changed = nextLang !== uiLang;
      uiLang = UI.setLang(nextLang);
      document.querySelectorAll('[data-lang-choice]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.langChoice === uiLang);
      });
      syncPopSliders(!notify);
      UI.translateTree(document.body);
      if (notify && changed) {
        if (state.hasMountedRoute) renderCurrentRoute();
        showToast(uiLang === 'pt' ? 'Idioma definido para Português (PT)' : 'Language set to English (EN)', { type: 'info' });
      }
    };
    applyLang(uiLang, false);
    document.querySelectorAll('[data-lang-choice]').forEach(btn => {
      btn.onclick = () => applyLang(btn.dataset.langChoice, true);
    });

    // Icon sounds iOS switch
    const syncSoundUi = () => {
      const on = UI.isSoundEnabled();
      $('soundToggle')?.setAttribute('aria-checked', on ? 'true' : 'false');
      UI.setSoundEnabled(on);
    };
    syncSoundUi();
    $('soundToggle').onclick = () => {
      UI.setSoundEnabled(!UI.isSoundEnabled());
      syncSoundUi();
      showToast(UI.isSoundEnabled() ? 'Icon sounds enabled' : 'Icon sounds muted');
    };

    // Bottom Profile Card + Floating Popover (smooth open & close transitions)
    const profileTrigger = $('profileTrigger');
    const profilePopover = $('profilePopover');
    const popHint = $('popShortcutHint');
    if (popHint) {
      const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
      popHint.textContent = isMac ? '⌘K' : 'Ctrl K';
    }
    const closeProfilePopover = () => {
      profilePopover?.classList.remove('open');
      profilePopover?.setAttribute('aria-hidden', 'true');
      profileTrigger?.setAttribute('aria-expanded', 'false');
    };
    profileTrigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !profilePopover?.classList.contains('open');
      profilePopover?.classList.toggle('open', willOpen);
      profilePopover?.setAttribute('aria-hidden', willOpen ? 'false' : 'true');
      profileTrigger?.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen) requestAnimationFrame(() => syncPopSliders(true));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#profileMenuWrap')) closeProfilePopover();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeProfilePopover();
    });

    UI.mountAsciiFooter();
    initCommandPalette();

    $('discordLoginBtn').onclick = async () => {
      const btn = $('discordLoginBtn');
      $('loginError').classList.add('hidden');
      btn.disabled = true;
      try {
        const res = await fetch('/api/auth/sign-in/social', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'discord',
            callbackURL: `${window.location.origin}/`
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.url) {
          throw new Error(data.message || data.error || 'Failed to start Discord OAuth2 sign-in');
        }
        window.location.href = data.url;
      } catch (err) {
        btn.disabled = false;
        $('loginError').textContent = err.message;
        $('loginError').classList.remove('hidden');
      }
    };

    $('logoutBtn').onclick = async () => {
      closeProfilePopover();
      if (!state.authMeta?.authRequired) {
        location.hash = '#/login';
        return;
      }
      await fetch('/api/auth/sign-out', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      }).catch(() => {});
      showAuth();
    };

    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.onclick = () => navigate(btn.dataset.route);
    });

    $('guildSelect').onchange = (e) => {
      if (e.target.value === state.selectedGuildId) return;
      state.selectedGuildId = e.target.value;
      syncProfileGuildLabel();
      renderCurrentRoute();
    };

    window.addEventListener('hashchange', renderCurrentRoute);

    // Wait for <jigg-icon> custom elements to finish registering before revealing the shell
    // so sidebar icons never flash empty and pop back in on refresh.
    const iconsReady = window.customElements?.whenDefined
      ? Promise.race([
          window.customElements.whenDefined('jigg-icon'),
          new Promise(resolve => setTimeout(resolve, 1500))
        ])
      : Promise.resolve();

    const [authStatus] = await Promise.all([
      fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json()),
      iconsReady
    ]);
    syncSoundUi();

    if (authStatus.authenticated) {
      showApp(authStatus);
      await loadBootstrap();
      syncProfileGuildLabel();
      await renderCurrentRoute();
    } else {
      const urlErr = new URLSearchParams(window.location.search).get('error');
      if (!authStatus.discordConfigured) {
        $('discordLoginBtn').disabled = true;
        showAuth('Discord OAuth2 is not configured yet. Set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET in .env.');
      } else if (urlErr) {
        showAuth(`Sign-in error: ${urlErr}`);
      } else {
        showAuth();
      }
    }
  }

  init();
})();
