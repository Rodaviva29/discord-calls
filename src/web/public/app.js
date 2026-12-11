(function () {
  const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)'];

  const state = {
    route: 'overview',
    selectedRecordingId: null,
    selectedGuildId: '',
    guilds: [],
    status: null,
    chartMetric: 'recordings',
    chartDays: 30,
    recSearch: ''
  };

  const $ = (id) => document.getElementById(id);

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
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

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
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

  function showAuth(message = '') {
    $('appShell').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    if (message) {
      $('loginError').textContent = message;
      $('loginError').classList.remove('hidden');
    }
  }

  function showApp(authMeta) {
    $('authScreen').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    $('logoutBtn').classList.toggle('hidden', !authMeta?.authRequired);

    const badge = $('userBadge');
    if (authMeta?.user) {
      const name = authMeta.user.name || 'Discord User';
      const initial = name.charAt(0).toUpperCase() || 'D';
      const role = authMeta.isSuperAdmin ? 'Super admin' : 'Server admin';
      const avatar = authMeta.user.image
        ? `<img class="user-avatar" src="${esc(authMeta.user.image)}" alt="" />`
        : `<div class="user-avatar">${esc(initial)}</div>`;
      badge.innerHTML = `${avatar}<div class="user-info"><span class="user-name">${esc(name)}</span><span class="user-role">${esc(role)}</span></div>`;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  // ---- Navigation & Hash Routing ----
  function parseHash() {
    const raw = (location.hash || '#/overview').replace(/^#\/?/, '');
    const parts = raw.split('/').filter(Boolean);
    if (parts[0] === 'recordings' && parts[1]) {
      state.route = 'recording-detail';
      state.selectedRecordingId = decodeURIComponent(parts[1]);
    } else if (['overview', 'recordings', 'live', 'settings'].includes(parts[0])) {
      state.route = parts[0];
      state.selectedRecordingId = null;
    } else {
      state.route = 'overview';
      state.selectedRecordingId = null;
    }
  }

  function navigate(route, recId = null) {
    if (route === 'recording-detail' && recId) {
      location.hash = `#/recordings/${encodeURIComponent(recId)}`;
    } else {
      location.hash = `#/${route}`;
    }
  }

  function highlightNav() {
    const active = state.route === 'recording-detail' ? 'recordings' : state.route;
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.route === active);
    });
  }

  async function loadBootstrap() {
    const [statusData, guildsData] = await Promise.all([api('/api/status'), api('/api/guilds')]);
    state.status = statusData;
    state.guilds = guildsData.guilds || [];

    $('botStatusDot').classList.toggle('online', statusData.botTag !== 'Offline');
    $('botMeta').textContent = `${statusData.botTag} · ${statusData.pingMs >= 0 ? `${statusData.pingMs}ms` : 'offline'}`;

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
  }

  // ---- SVG Charts ----
  function renderDailyChartSvg(daily, metric) {
    if (!daily || daily.length === 0) return '<p class="muted">No activity data yet</p>';
    const vals = daily.map(d => Number(d[metric]) || 0);
    const maxVal = Math.max(1, ...vals);
    const w = 720, h = 220, padL = 8, padR = 8, padT = 16, padB = 26;
    const cw = w - padL - padR, ch = h - padT - padB;
    const gap = 4;
    const bw = Math.max(4, (cw - gap * (daily.length - 1)) / daily.length);

    const grid = [0, 0.5, 1].map(f => {
      const y = padT + ch * (1 - f);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + cw}" y2="${y.toFixed(1)}" stroke="var(--hairline)" stroke-width="1" />`;
    }).join('');

    const bars = daily.map((d, i) => {
      const v = Number(d[metric]) || 0;
      const ratio = v / maxVal;
      const bh = Math.max(v > 0 ? 4 : 1, ratio * ch);
      const x = padL + i * (bw + gap);
      const y = padT + ch - bh;
      const fill = v === 0 ? 'var(--raised)' : ratio > 0.65 ? 'var(--series-1)' : 'var(--series-3)';
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${fill}"><title>${d.date}: ${v}</title></rect>`;
    }).join('');

    const labelIndices = [0, Math.floor(daily.length / 2), daily.length - 1];
    const labels = [...new Set(labelIndices)].map(i => {
      const x = padL + i * (bw + gap) + bw / 2;
      const anchor = i === 0 ? 'start' : i === daily.length - 1 ? 'end' : 'middle';
      return `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="${anchor}" fill="var(--text-muted)" font-size="11" font-family="ui-monospace, monospace">${daily[i].date.slice(5)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${w} ${h}" class="svg-chart">${grid}${bars}${labels}</svg>`;
  }

  function renderSentimentChartSvg(trend) {
    if (!trend || trend.length < 2) {
      return '<p class="muted">Record at least 2 calls with AI analysis to plot sentiment trend</p>';
    }
    const w = 680, h = 180, padX = 16, padT = 16, padB = 26;
    const cw = w - padX * 2, ch = h - padT - padB;
    const step = cw / (trend.length - 1);

    const grid = [0, 50, 100].map(score => {
      const y = padT + ch * (1 - score / 100);
      return `<line x1="${padX}" y1="${y.toFixed(1)}" x2="${padX + cw}" y2="${y.toFixed(1)}" stroke="var(--hairline)" stroke-width="1" />`;
    }).join('');

    const pts = trend.map((pt, i) => ({
      x: padX + i * step,
      y: padT + ch * (1 - Math.min(100, Math.max(0, pt.score)) / 100),
      pt
    }));

    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const dots = pts.map(p => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="var(--text-primary)" class="sentiment-dot" data-rec-id="${esc(p.pt.id)}" style="cursor:pointer"><title>${esc(p.pt.title)} (${p.pt.date}): ${p.pt.score}/100 · ${esc(p.pt.tone)}</title></circle>`).join('');

    const xLabels = [0, trend.length - 1].map(i => {
      const p = pts[i];
      return `<text x="${p.x.toFixed(1)}" y="${h - 6}" text-anchor="${i === 0 ? 'start' : 'end'}" fill="var(--text-muted)" font-size="11" font-family="ui-monospace, monospace">${trend[i].date}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${w} ${h}" class="svg-chart">${grid}<path d="${line}" fill="none" stroke="var(--series-2)" stroke-width="2" stroke-linejoin="round" />${dots}${xLabels}</svg>`;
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
    const w = 680, h = 210, padX = 8, padT = 18, padB = 26;
    const cw = w - padX * 2, ch = h - padT - padB;
    const gap = 4;
    const bw = Math.max(4, (cw - gap * (bucketsCount - 1)) / bucketsCount);

    const grid = [0, 0.5, 1].map(f => {
      const y = padT + ch * (1 - f);
      return `<line x1="${padX}" y1="${y.toFixed(1)}" x2="${padX + cw}" y2="${y.toFixed(1)}" stroke="var(--hairline)" stroke-width="1" />`;
    }).join('');

    const bars = buckets.map((val, i) => {
      const r = val / maxVal;
      const bh = Math.max(val > 0 ? 3 : 0, r * ch);
      const x = padX + i * (bw + gap);
      const y = padT + ch - bh;
      const fill = r > 0.7 ? 'var(--series-1)' : r > 0.35 ? 'var(--series-2)' : 'var(--series-4)';
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${fill}"><title>${fmtSec(i * size)} – ${fmtSec((i + 1) * size)}: ${Math.round(val)}s</title></rect>`;
    }).join('');

    const pins = (markers || []).map(m => {
      const ratio = Math.min(1, Math.max(0, (Number(m.timestamp_sec) || 0) / dur));
      const x = padX + ratio * cw;
      return `<line x1="${x.toFixed(1)}" y1="${padT - 6}" x2="${x.toFixed(1)}" y2="${padT + ch}" stroke="var(--text-primary)" stroke-width="1" stroke-dasharray="3 3" /><circle cx="${x.toFixed(1)}" cy="${padT - 6}" r="3" fill="var(--text-primary)"><title>${esc(m.timestamp_str)} — ${esc(m.label)}</title></circle>`;
    }).join('');

    const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const x = padX + f * cw;
      const anchor = f === 0 ? 'start' : f === 1 ? 'end' : 'middle';
      return `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="${anchor}" fill="var(--text-muted)" font-size="11" font-family="ui-monospace, monospace">${fmtSec(dur * f)}</text>`;
    }).join('');

    return `<svg viewBox="0 0 ${w} ${h}" class="svg-chart">${grid}${bars}${pins}${ticks}</svg>`;
  }

  // ---- View: Overview ----
  async function renderOverview() {
    const gid = state.selectedGuildId;
    const qs = `?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}days=${state.chartDays}`;
    const [analytics, recentRecs] = await Promise.all([
      api(`/api/analytics${qs}`),
      api(`/api/recordings?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}limit=5`)
    ]);

    const s = analytics.summary;
    const activeRecs = (state.status?.activeRecordings || []).filter(r => !gid || r.guildId === gid);

    const liveBannerHtml = activeRecs.map(r => `
      <div class="live-banner">
        <div>
          <div class="item-title">${r.paused ? 'Recording paused' : 'Recording live'} · #${esc(r.channelName)}</div>
          <div class="page-sub mono">${esc(r.guildName)} · ${esc(r.durationStr)} · ${r.participants} participant(s) · ${r.markers} marker(s)</div>
        </div>
        <div class="row-gap">
          <button class="btn btn-secondary btn-sm" data-live-rec="${esc(r.guildId)}" data-act="${r.paused ? 'resume' : 'pause'}">${r.paused ? 'Resume' : 'Pause'}</button>
          <button class="btn btn-secondary btn-sm" data-live-rec="${esc(r.guildId)}" data-act="mark">Mark</button>
          <button class="btn btn-primary btn-sm" data-live-rec="${esc(r.guildId)}" data-act="stop">Stop</button>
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

    const recentHtml = (recentRecs.items || []).length > 0
      ? recentRecs.items.map(r => `
          <div class="list-row clickable" data-open-rec="${esc(r.id)}">
            <div class="row-between">
              <span class="item-title">${esc(r.title)}</span>
              <div class="tag-row">
                <span class="tag mono">${esc(r.duration_str)}</span>
                <span class="tag tag-strong">${esc(r.overall_tone || 'Neutral')}</span>
              </div>
            </div>
            <div class="page-sub mono">#${esc(r.channel_name || 'Voice')} · ${fmtDate(r.recorded_at)} · ${r.participant_count} participant(s) · ${r.sentiment_score}/100</div>
          </div>
        `).join('')
      : '<div class="empty-state"><span>No recordings stored yet</span></div>';

    const prov = state.status?.providers || {};

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1>Overview</h1>
          <div class="page-sub">Voice activity, call intelligence, and system health</div>
        </div>
        <div class="row-gap">
          <button class="btn btn-secondary btn-sm ${state.chartDays === 14 ? 'active' : ''}" data-days="14">14d</button>
          <button class="btn btn-secondary btn-sm ${state.chartDays === 30 ? 'active' : ''}" data-days="30">30d</button>
          <button class="btn btn-primary btn-sm" id="refreshBtn">Refresh</button>
        </div>
      </div>

      ${liveBannerHtml}

      <section class="kpi-row">
        <div class="kpi">
          <span class="kpi-label">Total recordings</span>
          <span class="kpi-value mono">${s.totalRecordings}</span>
          <span class="kpi-sub">${fmtHours(s.totalDurationSec)} archived</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">Words transcribed</span>
          <span class="kpi-value mono">${Number(s.totalWords).toLocaleString('en-US')}</span>
          <span class="kpi-sub">Avg sentiment ${s.avgSentiment}/100</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">Dynamic channels (${state.chartDays}d)</span>
          <span class="kpi-value mono">${s.officesCreated + s.skeletonsCreated}</span>
          <span class="kpi-sub">${s.officesCreated} offices · ${s.skeletonsCreated} skeletons</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">Live now</span>
          <span class="kpi-value mono">${state.status?.activeOffices || 0}</span>
          <span class="kpi-sub">Offices · ${state.status?.activeSkeletons || 0} skeletons</span>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2>Activity over time</h2>
          <div class="row-gap">
            ${['recordings', 'durationMin', 'offices', 'skeletons'].map(m => {
              const label = { recordings: 'Calls', durationMin: 'Minutes', offices: 'Offices', skeletons: 'Skeletons' }[m];
              return `<button class="filter-btn ${state.chartMetric === m ? 'active' : ''}" data-metric="${m}" type="button">${label}</button>`;
            }).join('')}
          </div>
        </div>
        <div class="split-2-1">
          <div>${renderDailyChartSvg(analytics.daily, state.chartMetric)}</div>
          <div class="aside-col">
            <h3>Top speakers</h3>
            ${speakersHtml}
          </div>
        </div>
      </section>

      <div class="grid-2">
        <section class="section">
          <div class="section-head"><h2>Sentiment trend</h2><span class="tag mono">Click point to open call</span></div>
          ${renderSentimentChartSvg(analytics.sentimentTrend)}
        </section>

        <section class="section">
          <div class="section-head"><h2>System &amp; providers</h2></div>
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
          <h2>Recent recordings</h2>
          <button class="btn btn-secondary btn-sm" id="viewAllRecsBtn">View all</button>
        </div>
        <div class="stack">${recentHtml}</div>
      </section>
    `;

    $('refreshBtn').onclick = () => renderCurrentRoute();
    $('viewAllRecsBtn').onclick = () => navigate('recordings');
    document.querySelectorAll('[data-metric]').forEach(btn => {
      btn.onclick = () => { state.chartMetric = btn.dataset.metric; renderOverview(); };
    });
    document.querySelectorAll('[data-days]').forEach(btn => {
      btn.onclick = () => { state.chartDays = Number(btn.dataset.days); renderOverview(); };
    });
    document.querySelectorAll('[data-open-rec]').forEach(el => {
      el.onclick = () => navigate('recording-detail', el.dataset.openRec);
    });
    document.querySelectorAll('.sentiment-dot').forEach(el => {
      el.onclick = () => navigate('recording-detail', el.dataset.recId);
    });
    bindLiveRecButtons();
  }

  // ---- View: Recordings Explorer ----
  async function renderRecordings() {
    const gid = state.selectedGuildId;
    const qs = `?${gid ? `guildId=${encodeURIComponent(gid)}&` : ''}${state.recSearch ? `search=${encodeURIComponent(state.recSearch)}&` : ''}limit=50`;
    const data = await api(`/api/recordings${qs}`);

    const listHtml = data.items.length > 0
      ? data.items.map(r => `
          <div class="list-row clickable" data-open-rec="${esc(r.id)}">
            <div class="row-between">
              <span class="item-title">${esc(r.title)}</span>
              <div class="tag-row">
                <span class="tag mono">${esc(r.duration_str)}</span>
                <span class="tag mono">${r.sentiment_score}/100</span>
                <span class="tag tag-strong">${esc(r.overall_tone || 'Neutral')}</span>
              </div>
            </div>
            ${r.overview ? `<p class="body-muted">${esc(r.overview)}</p>` : ''}
            <div class="page-sub mono">#${esc(r.channel_name || 'Voice')} · ${fmtDate(r.recorded_at)} · ${r.participant_count} speaker(s) · ${r.marker_count} bookmark(s) · ${esc(r.storage_mode)}</div>
          </div>
        `).join('')
      : `<div class="empty-state">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
          <div>No recordings match your search</div>
          ${state.recSearch ? '<button class="btn btn-secondary btn-sm" id="clearRecSearch">Reset search</button>' : ''}
        </div>`;

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <h1>Recordings</h1>
          <div class="page-sub">${data.total} call(s) indexed in PostgreSQL</div>
        </div>
        <div class="row-gap" style="min-width:260px">
          <input id="recSearchInput" type="search" class="input" placeholder="Search titles, topics, transcripts" value="${esc(state.recSearch)}" />
        </div>
      </div>
      <div class="stack">${listHtml}</div>
    `;

    let debounce = null;
    $('recSearchInput').addEventListener('input', (e) => {
      state.recSearch = e.target.value;
      clearTimeout(debounce);
      debounce = setTimeout(() => renderRecordings(), 220);
    });
    if ($('clearRecSearch')) {
      $('clearRecSearch').onclick = () => { state.recSearch = ''; renderRecordings(); };
    }
    document.querySelectorAll('[data-open-rec]').forEach(el => {
      el.onclick = () => navigate('recording-detail', el.dataset.openRec);
    });
  }

  // ---- View: Recording Detail (Interactive Web Intelligence View) ----
  async function renderRecordingDetail() {
    const rec = await api(`/api/recordings/${encodeURIComponent(state.selectedRecordingId)}`);
    const analysis = rec.analysis || {};
    const segments = rec.segments || [];
    const participants = rec.participants || [];
    const markers = rec.markers || [];
    const dur = Math.max(10, Number(rec.duration_sec) || segments.reduce((m, s) => Math.max(m, Number(s.end) || 0), 0));

    const speakerColor = new Map();
    participants.forEach((p, i) => speakerColor.set(p.display_name, SERIES[i % SERIES.length]));
    for (const seg of segments) {
      if (!speakerColor.has(seg.speaker)) speakerColor.set(seg.speaker, SERIES[speakerColor.size % SERIES.length]);
    }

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

    const speakerNames = [...speakerColor.keys()];
    const timelineHtml = speakerNames.length > 0
      ? speakerNames.map(name => {
          const segs = segments.filter(s => s.speaker === name);
          const color = speakerColor.get(name);
          const bars = segs.map(seg => {
            const l = Math.min(100, ((Number(seg.start) || 0) / dur) * 100);
            const w = Math.max(0.6, Math.min(100 - l, (((Number(seg.end) || 0) - (Number(seg.start) || 0)) / dur) * 100));
            return `<div class="tl-seg" style="left:${l.toFixed(2)}%;width:${w.toFixed(2)}%;background:${color}" title="[${fmtSec(seg.start)}] ${esc((seg.text || '').slice(0, 120))}"></div>`;
          }).join('');
          return `<div class="tl-row">
            <div class="tl-label"><span class="swatch" style="background:${color}"></span><span>${esc(name)}</span></div>
            <div class="tl-track" data-seek-track="1">${bars}${pinsHtml}<div class="playhead" data-playhead="1"></div></div>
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

    const hasStreamableAudio = rec.hasLocalAudio || Boolean(rec.audio_url);
    const audioSrc = hasStreamableAudio ? `/api/recordings/${encodeURIComponent(rec.id)}/audio` : '';

    const markersHtml = markers.length > 0
      ? markers.map(m => `
          <div class="compact-row" style="cursor:pointer" data-seek="${m.timestamp_sec}">
            <span><span class="mono" style="margin-right:10px;color:var(--text-primary)">${esc(m.timestamp_str)}</span>${esc(m.label)}</span>
            <div class="row-gap">
              <span class="tag">${esc(m.marked_by || 'User')}</span>
              <button class="btn btn-secondary btn-sm" data-del-marker="${m.id}" type="button">Remove</button>
            </div>
          </div>
        `).join('')
      : '<p class="muted">No bookmarked timestamps yet</p>';

    const transcriptHtml = segments.length > 0
      ? segments.map(seg => `
          <div class="tr-line" data-speaker="${esc(seg.speaker)}" data-start="${Number(seg.start) || 0}" data-end="${Number(seg.end) || 0}">
            <span class="mono muted">${fmtSec(seg.start)}</span>
            <span class="tr-speaker"><span class="swatch" style="background:${speakerColor.get(seg.speaker)}"></span>${esc(seg.speaker)}</span>
            <span class="tr-text">${esc(seg.text)}</span>
          </div>
        `).join('')
      : `<pre class="body-muted" style="white-space:pre-wrap">${esc(rec.transcript_text || 'No transcript available')}</pre>`;

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div>
          <button class="btn btn-secondary btn-sm" id="backRecsBtn" style="margin-bottom:10px">Back to recordings</button>
          <h1>${esc(rec.title)}</h1>
          <div class="page-sub mono">#${esc(rec.channel_name || 'Voice')} · ${fmtDate(rec.recorded_at)} · ${esc(rec.ai_provider || 'No AI')}</div>
        </div>
        <div class="row-gap">
          <a class="btn btn-secondary btn-sm" href="/api/recordings/${encodeURIComponent(rec.id)}/export?format=html">Export HTML</a>
          <a class="btn btn-secondary btn-sm" href="/api/recordings/${encodeURIComponent(rec.id)}/export?format=md">Export MD</a>
          ${hasStreamableAudio ? `<a class="btn btn-primary btn-sm" href="${audioSrc}" target="_blank">Audio</a>` : ''}
          <button class="btn btn-secondary btn-sm" id="deleteRecBtn" type="button">Delete</button>
        </div>
      </div>

      <section class="kpi-row">
        <div class="kpi"><span class="kpi-label">Duration</span><span class="kpi-value mono">${esc(rec.duration_str)}</span><span class="kpi-sub">${rec.pause_count} pause(s)</span></div>
        <div class="kpi"><span class="kpi-label">Participants</span><span class="kpi-value mono">${participants.length}</span><span class="kpi-sub">${segments.length} turns</span></div>
        <div class="kpi"><span class="kpi-label">Words spoken</span><span class="kpi-value mono">${Number(rec.word_count || 0).toLocaleString('en-US')}</span><span class="kpi-sub">${markers.length} bookmarks</span></div>
        <div class="kpi"><span class="kpi-label">Sentiment</span><span class="kpi-value mono">${rec.sentiment_score}/100</span><span class="kpi-sub">${esc(rec.overall_tone || 'Neutral')}</span></div>
      </section>

      <section class="section">
        <div class="split-2-1">
          <div>
            <div class="section-head"><h2>Overview</h2></div>
            <p class="body-muted">${esc(rec.overview || 'No executive summary generated')}</p>
          </div>
          <div class="aside-col">${overviewAside}</div>
        </div>
      </section>

      <section class="section">
        <div class="section-head"><h2>Graph — Speaking activity</h2></div>
        <div class="split-2-1">
          <div>${renderCallActivitySvg(segments, dur, markers)}</div>
          <div class="aside-col"><h3>Speaking share</h3>${shareHtml}</div>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h2>Speaker timeline</h2>
          <span class="tag mono">Drag timeline or click transcript to seek</span>
        </div>
        <div class="audio-bar">
          <button class="btn btn-primary btn-sm" id="playBtn" type="button">Play</button>
          <input class="audio-scrubber" id="audioScrubber" type="range" min="0" max="${dur}" step="0.1" value="0" />
          <span class="mono muted" id="audioTime">00:00 / ${fmtSec(dur)}</span>
          <button class="btn btn-secondary btn-sm mono" id="speedBtn" type="button">1x</button>
          <button class="btn btn-secondary btn-sm" id="followBtn" type="button">Follow: On</button>
          <label class="btn btn-secondary btn-sm" for="localAudioInput">Load MP3</label>
          <input id="localAudioInput" type="file" accept="audio/*" style="display:none" />
          <audio id="callAudio" preload="metadata" ${audioSrc ? `src="${audioSrc}"` : ''}></audio>
        </div>
        <div class="tl-axis mono">${[0, 0.25, 0.5, 0.75, 1].map(f => `<span>${fmtSec(dur * f)}</span>`).join('')}</div>
        ${timelineHtml}
      </section>

      ${participants.length > 0 ? `<section class="section"><div class="section-head"><h2>Speaker insights</h2></div><div class="grid-2">${insightsHtml}</div></section>` : ''}

      <div class="grid-2">
        <section class="section"><div class="section-head"><h2>Topics</h2></div><div class="stack">${topicsHtml}</div></section>
        <section class="section"><div class="section-head"><h2>Decisions</h2></div><div class="stack">${decisionsHtml}</div></section>
      </div>

      <section class="section">
        <div class="section-head"><h2>Emotions &amp; tone</h2><span class="mono">${rec.sentiment_score} / 100 · ${esc(rec.overall_tone || 'Neutral')}</span></div>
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
        <div class="section-head"><h2>Bookmarked timestamps</h2></div>
        <form id="addMarkerForm" class="row-gap" style="margin-bottom:12px">
          <input id="markerLabelInput" class="input" style="flex:1;min-width:200px" placeholder="Add bookmark at current playback time" required />
          <button type="submit" class="btn btn-primary btn-sm">Add bookmark</button>
        </form>
        <div class="stack">${markersHtml}</div>
      </section>

      <section class="section">
        <div class="section-head"><h2>Transcript</h2></div>
        <div class="row-gap" style="margin-bottom:14px">
          <input id="trSearch" type="search" class="input" style="flex:1;min-width:200px" placeholder="Search" />
          <button class="filter-btn active" data-filter="all" type="button">All</button>
          ${speakerNames.map(n => `<button class="filter-btn" data-filter="${esc(n)}" type="button"><span class="swatch" style="background:${speakerColor.get(n)}"></span>${esc(n)}</button>`).join('')}
        </div>
        <div class="transcript-box" id="transcriptBox">
          ${transcriptHtml}
          <div class="empty-state hidden" id="trEmpty">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/></svg>
            <div>No matching transcript lines</div>
            <button class="btn btn-secondary btn-sm" id="resetTrFilters" type="button">Reset filters</button>
          </div>
        </div>
      </section>
    `;

    $('backRecsBtn').onclick = () => navigate('recordings');
    $('deleteRecBtn').onclick = async () => {
      if (!confirm('Delete this recording from the database?')) return;
      await api(`/api/recordings/${encodeURIComponent(rec.id)}`, { method: 'DELETE' });
      showToast('Recording deleted');
      navigate('recordings');
    };

    // Audio sync + drag timeline scrubbing
    const audio = $('callAudio');
    const playBtn = $('playBtn');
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
    function syncTime(sec) {
      currentTime = sec;
      const d = getDur();
      const pct = Math.min(100, Math.max(0, (sec / d) * 100));
      scrubber.max = d;
      scrubber.value = sec;
      audioTime.textContent = `${fmtSec(sec)} / ${fmtSec(d)}`;
      playheads.forEach(p => { p.style.left = `${pct.toFixed(2)}%`; p.classList.add('visible'); });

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
    audio.addEventListener('play', () => { playBtn.textContent = 'Pause'; });
    audio.addEventListener('pause', () => { playBtn.textContent = 'Play'; });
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
      el.onclick = (e) => {
        if (e.target.closest('[data-del-marker]')) return;
        seekTo(Number(el.dataset.seek) || 0);
      };
    });

    $('addMarkerForm').onsubmit = async (e) => {
      e.preventDefault();
      const label = $('markerLabelInput').value.trim();
      if (!label) return;
      await api(`/api/recordings/${encodeURIComponent(rec.id)}/markers`, {
        method: 'POST',
        body: { timestampSec: Math.floor(currentTime), label }
      });
      showToast(`Bookmark added at ${fmtSec(currentTime)}`);
      renderRecordingDetail();
    };

    document.querySelectorAll('[data-del-marker]').forEach(btn => {
      btn.onclick = async () => {
        await api(`/api/recordings/${encodeURIComponent(rec.id)}/markers/${btn.dataset.delMarker}`, { method: 'DELETE' });
        showToast('Bookmark removed');
        renderRecordingDetail();
      };
    });

    // Transcript filtering
    const filterBtns = [...document.querySelectorAll('.filter-btn')];
    let activeSpeaker = 'all';
    function applyTrFilter() {
      const q = ($('trSearch').value || '').trim().toLowerCase();
      let vis = 0;
      for (const l of lines) {
        const ok = (activeSpeaker === 'all' || l.dataset.speaker === activeSpeaker) && (!q || l.textContent.toLowerCase().includes(q));
        l.classList.toggle('hidden', !ok);
        if (ok) vis++;
      }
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
  }

  // ---- View: Live Voice & Offices ----
  async function renderLive() {
    const gid = state.selectedGuildId || state.guilds[0]?.id;
    if (!gid) {
      $('viewRoot').innerHTML = '<div class="empty-state">No servers connected</div>';
      return;
    }
    const [live, channels] = await Promise.all([
      api(`/api/guilds/${encodeURIComponent(gid)}/live`),
      api(`/api/guilds/${encodeURIComponent(gid)}/channels`)
    ]);

    const rec = live.recording;
    const recBlock = rec.active
      ? `<div class="live-banner">
          <div>
            <div class="item-title">${rec.paused ? 'Recording paused' : 'Recording active'} · #${esc(rec.channelName)}</div>
            <div class="page-sub mono">${esc(rec.durationStr)} · ${rec.mode} · ${rec.participants.length} participant(s) · ${rec.markers.length} marker(s)</div>
          </div>
          <div class="row-gap">
            <button class="btn btn-secondary btn-sm" data-live-rec="${esc(gid)}" data-act="${rec.paused ? 'resume' : 'pause'}">${rec.paused ? 'Resume' : 'Pause'}</button>
            <button class="btn btn-secondary btn-sm" data-live-rec="${esc(gid)}" data-act="mark">Mark</button>
            <button class="btn btn-primary btn-sm" data-live-rec="${esc(gid)}" data-act="stop">Stop</button>
          </div>
        </div>`
      : `<section class="section">
          <div class="section-head"><h2>Start on-demand recording</h2><span class="tag">1 active recording per server</span></div>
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
              <button type="submit" class="btn btn-primary">Start recording</button>
            </div>
          </form>
        </section>`;

    const officesHtml = live.offices.length > 0
      ? live.offices.map(o => `
          <div class="subcard">
            <div class="row-between">
              <div>
                <div class="item-title">${esc(o.name)}</div>
                <div class="page-sub">Owner: ${esc(o.ownerName)} · ${o.memberCount}${o.userLimit > 0 ? `/${o.userLimit}` : ''} members</div>
              </div>
              <div class="tag-row">
                <span class="tag">${o.isViewHidden ? 'Hidden' : o.isConnectLocked ? 'Locked' : 'Open'}</span>
              </div>
            </div>
            <div class="row-gap" style="margin-top:12px">
              <button class="btn btn-secondary btn-sm" data-office="${esc(o.channelId)}" data-act="lock">${o.isConnectLocked ? 'Unlock' : 'Lock'}</button>
              <button class="btn btn-secondary btn-sm" data-office="${esc(o.channelId)}" data-act="hide">${o.isViewHidden ? 'Unhide' : 'Hide'}</button>
              <button class="btn btn-secondary btn-sm" data-office="${esc(o.channelId)}" data-act="rename">Rename</button>
              <button class="btn btn-secondary btn-sm" data-office="${esc(o.channelId)}" data-act="limit">Limit</button>
              <button class="btn btn-secondary btn-sm" data-office="${esc(o.channelId)}" data-act="delete">Delete</button>
            </div>
          </div>
        `).join('')
      : '<div class="empty-state">No active personal offices right now</div>';

    const skelsHtml = live.skeletons.length > 0
      ? live.skeletons.map(s => `
          <div class="compact-row">
            <span class="item-title">${esc(s.name)}</span>
            <span class="tag mono">${s.memberCount}${s.userLimit > 0 ? `/${s.userLimit}` : ''} members</span>
          </div>
        `).join('')
      : '<p class="muted">No dynamically generated skeleton channels active</p>';

    $('viewRoot').innerHTML = `
      <div class="page-head">
        <div><h1>Live voice</h1><div class="page-sub">Real-time control over active offices, skeletons, and recordings</div></div>
        <button class="btn btn-secondary btn-sm" id="refreshLiveBtn">Refresh</button>
      </div>
      ${recBlock}
      <section class="section"><div class="section-head"><h2>Active personal offices (${live.offices.length})</h2></div><div class="grid-2">${officesHtml}</div></section>
      <section class="section"><div class="section-head"><h2>Generated skeleton channels (${live.skeletons.length})</h2></div><div class="stack">${skelsHtml}</div></section>
    `;

    $('refreshLiveBtn').onclick = () => renderLive();
    bindLiveRecButtons();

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
        let value = null;
        if (act === 'rename') {
          value = prompt('New office name:');
          if (!value) return;
        } else if (act === 'limit') {
          value = prompt('Member limit (0 = unlimited, max 99):', '0');
          if (value === null) return;
        } else if (act === 'delete' && !confirm('Delete this active voice channel?')) {
          return;
        }
        try {
          await api(`/api/guilds/${encodeURIComponent(gid)}/offices/${encodeURIComponent(btn.dataset.office)}/action`, {
            method: 'POST',
            body: { action: act, value }
          });
          showToast('Office updated');
          renderLive();
        } catch (err) { showToast(err.message); }
      };
    });
  }

  function bindLiveRecButtons() {
    document.querySelectorAll('[data-live-rec]').forEach(btn => {
      btn.onclick = async () => {
        const gid = btn.dataset.liveRec;
        const action = btn.dataset.act;
        let label = '';
        if (action === 'mark') {
          label = prompt('Bookmark label (optional):', '') ?? '';
        }
        try {
          await api(`/api/guilds/${encodeURIComponent(gid)}/recording/control`, {
            method: 'POST',
            body: { action, label }
          });
          showToast(`Recording: ${action}`);
          await loadBootstrap();
          renderCurrentRoute();
        } catch (err) { showToast(err.message); }
      };
    });
  }

  // ---- View: Server Settings ----
  async function renderSettings() {
    const gid = state.selectedGuildId || state.guilds[0]?.id;
    if (!gid) {
      $('viewRoot').innerHTML = '<div class="empty-state">Select a server to edit settings</div>';
      return;
    }

    const [cfg, channels] = await Promise.all([
      api(`/api/guilds/${encodeURIComponent(gid)}/config`),
      api(`/api/guilds/${encodeURIComponent(gid)}/channels`)
    ]);

    const voiceMap = new Map(channels.voice.map(c => [c.id, c.name]));
    const s = cfg.settings || {};

    const triggersHtml = (cfg.offices?.triggers || []).length > 0
      ? cfg.offices.triggers.map(tr => `
          <div class="compact-row">
            <span><strong>#${esc(voiceMap.get(tr.channelId) || tr.channelId)}</strong> · <span class="mono">${esc(tr.nameFormat || s.officeNameFormat)}</span></span>
            <button class="btn btn-secondary btn-sm" data-del-trigger="${esc(tr.channelId)}" type="button">Remove</button>
          </div>
        `).join('')
      : '<p class="muted">No office triggers configured</p>';

    const templatesHtml = (cfg.skeletons || []).length > 0
      ? cfg.skeletons.map(sk => `
          <div class="compact-row">
            <span><strong>#${esc(voiceMap.get(sk.templateId) || sk.templateId)}</strong></span>
            <button class="btn btn-secondary btn-sm" data-del-template="${esc(sk.templateId)}" type="button">Remove</button>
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
        <div><h1>Settings</h1><div class="page-sub">All changes persist in PostgreSQL and apply live without restarting the bot</div></div>
      </div>

      <form id="settingsForm" class="stack" style="gap:24px">
        <section class="section">
          <div class="section-head"><h2>General &amp; recording</h2></div>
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
          <div class="section-head"><h2>Dynamic channels &amp; rate limits</h2></div>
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
          <div style="margin-top:16px">
            <button type="submit" class="btn btn-primary">Save settings</button>
          </div>
        </section>
      </form>

      <div class="grid-2">
        <section class="section">
          <div class="section-head"><h2>Office triggers</h2></div>
          <form id="addTriggerForm" class="row-gap" style="margin-bottom:12px">
            <select id="newTriggerChannel" class="select" style="flex:1">
              ${channels.voice.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
            </select>
            <input id="newTriggerFormat" class="input" style="flex:1" placeholder="Optional format: Room - {username}" />
            <button type="submit" class="btn btn-secondary btn-sm">Add</button>
          </form>
          <div class="stack">${triggersHtml}</div>
        </section>

        <section class="section">
          <div class="section-head"><h2>Skeleton templates</h2></div>
          <form id="addTemplateForm" class="row-gap" style="margin-bottom:12px">
            <select id="newTemplateChannel" class="select" style="flex:1">
              ${channels.voice.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
            </select>
            <button type="submit" class="btn btn-secondary btn-sm">Add</button>
          </form>
          <div class="stack">${templatesHtml}</div>
        </section>
      </div>

      <section class="section">
        <div class="section-head"><h2>Temporary blacklist</h2></div>
        <div class="stack">${blacklistHtml}</div>
      </section>
    `;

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
  }

  async function renderCurrentRoute() {
    parseHash();
    highlightNav();
    try {
      if (state.route === 'overview') await renderOverview();
      else if (state.route === 'recordings') await renderRecordings();
      else if (state.route === 'recording-detail') await renderRecordingDetail();
      else if (state.route === 'live') await renderLive();
      else if (state.route === 'settings') await renderSettings();
    } catch (err) {
      if (err.message !== 'Unauthorized') {
        $('viewRoot').innerHTML = `<div class="empty-state"><div>${esc(err.message)}</div></div>`;
      }
    }
  }

  // ---- Init ----
  async function init() {
    const savedTheme = localStorage.getItem('dc_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', savedTheme);
    $('themeToggle').textContent = savedTheme === 'dark' ? 'Light mode' : 'Dark mode';

    $('themeToggle').onclick = () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('dc_theme', next);
      $('themeToggle').textContent = next === 'dark' ? 'Light mode' : 'Dark mode';
    };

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
      state.selectedGuildId = e.target.value;
      renderCurrentRoute();
    };

    window.addEventListener('hashchange', renderCurrentRoute);

    const authStatus = await fetch('/api/auth/me', { credentials: 'same-origin' }).then(r => r.json());
    if (authStatus.authenticated) {
      showApp(authStatus);
      await loadBootstrap();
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
