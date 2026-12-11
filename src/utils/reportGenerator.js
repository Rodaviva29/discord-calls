const { formatTimestamp } = require('./transcriber');
const { emptyAnalysis } = require('./summarizer');

// Pure monochrome luminance series (CSS variables adapt automatically between dark & light themes)
const SPEAKER_SERIES = [
    'var(--series-1)',
    'var(--series-2)',
    'var(--series-3)',
    'var(--series-4)',
    'var(--series-5)',
    'var(--series-6)'
];

const ASCII_FOOTER = [
    '          .-----------.',
    "        .'  .-------.  '.",
    '       /   /  ^   ^  \\   \\',
    '      |== |   \\___/   | ==|',
    '      |==  \\         /  ==|',
    "       \\    '---+---'    /",
    "        '._     |     _.'",
    "           '----+----'",
    '     ---  . : | : .  ---',
    '         Discord Calls'
].join('\n');

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Compute deterministic per-speaker metrics from segments.
 */
function computeSpeakerMetrics(segments = [], participantNames = []) {
    const map = new Map();

    const ensure = (name) => {
        if (!map.has(name)) {
            const idx = map.size;
            map.set(name, {
                speaker: name,
                seriesIndex: idx,
                color: SPEAKER_SERIES[idx % SPEAKER_SERIES.length],
                talkSec: 0,
                turns: 0,
                words: 0,
                segments: []
            });
        }
        return map.get(name);
    };

    for (const seg of segments) {
        const entry = ensure(seg.speaker || 'Unknown');
        const dur = Math.max(0.5, (Number(seg.end) || 0) - (Number(seg.start) || 0));
        const words = (seg.text || '').trim().split(/\s+/).filter(Boolean).length;
        entry.talkSec += dur;
        entry.turns += 1;
        entry.words += words;
        entry.segments.push({
            start: Math.max(0, Number(seg.start) || 0),
            end: Math.max(Number(seg.end) || 0, (Number(seg.start) || 0) + 0.5),
            text: seg.text || ''
        });
    }

    for (const name of participantNames) {
        ensure(name);
    }

    const speakers = [...map.values()].sort((a, b) => b.talkSec - a.talkSec);
    const totalTalkSec = speakers.reduce((acc, s) => acc + s.talkSec, 0);

    for (let i = 0; i < speakers.length; i++) {
        const s = speakers[i];
        s.seriesIndex = i;
        s.color = SPEAKER_SERIES[i % SPEAKER_SERIES.length];
        s.sharePct = totalTalkSec > 0 ? Math.round((s.talkSec / totalTalkSec) * 100) : 0;
        s.wpm = s.talkSec > 5 ? Math.round((s.words / s.talkSec) * 60) : 0;
    }

    return { speakers, totalTalkSec };
}

/**
 * Build monochrome SVG Speaking Activity chart (spans 2/3 width, quiet grid, mono labels, marker pins).
 */
function buildActivityGraphSvg(segments, totalDurationSec, markers = []) {
    const bucketsCount = 32;
    const duration = Math.max(10, totalDurationSec);
    const bucketSize = duration / bucketsCount;
    const buckets = new Array(bucketsCount).fill(0);

    for (const seg of segments) {
        const start = Math.max(0, Number(seg.start) || 0);
        const end = Math.max(start + 0.5, Number(seg.end) || start + 0.5);
        const bStart = Math.min(bucketsCount - 1, Math.floor(start / bucketSize));
        const bEnd = Math.min(bucketsCount - 1, Math.floor(end / bucketSize));
        for (let b = bStart; b <= bEnd; b++) {
            const overlapStart = Math.max(start, b * bucketSize);
            const overlapEnd = Math.min(end, (b + 1) * bucketSize);
            buckets[b] += Math.max(0, overlapEnd - overlapStart);
        }
    }

    const maxVal = Math.max(1, ...buckets);
    const w = 680;
    const h = 240;
    const padLeft = 8;
    const padRight = 8;
    const padTop = 20;
    const padBot = 28;
    const chartW = w - padLeft - padRight;
    const chartH = h - padTop - padBot;
    const barGap = 4;
    const barW = Math.max(4, (chartW - barGap * (bucketsCount - 1)) / bucketsCount);

    const gridLines = [0, 0.33, 0.66, 1].map(frac => {
        const y = padTop + chartH * (1 - frac);
        return `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${padLeft + chartW}" y2="${y.toFixed(1)}" stroke="var(--hairline)" stroke-width="1" />`;
    }).join('\n');

    const bars = buckets.map((val, i) => {
        const x = padLeft + i * (barW + barGap);
        const ratio = val / maxVal;
        const bh = Math.max(val > 0 ? 3 : 0, ratio * chartH);
        const y = padTop + chartH - bh;
        const startLabel = formatTimestamp(i * bucketSize);
        const endLabel = formatTimestamp((i + 1) * bucketSize);
        const fill = ratio > 0.72 ? 'var(--text-primary)' : ratio > 0.35 ? 'var(--series-2)' : 'var(--series-4)';
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${fill}">
            <title>${startLabel} – ${endLabel}: ${Math.round(val)}s speech</title>
        </rect>`;
    }).join('\n');

    const markerLines = markers.map(m => {
        const ratio = Math.min(1, Math.max(0, (Number(m.timestampSec) || 0) / duration));
        const x = padLeft + ratio * chartW;
        return `<g>
            <line x1="${x.toFixed(1)}" y1="${padTop - 8}" x2="${x.toFixed(1)}" y2="${padTop + chartH}" stroke="var(--text-primary)" stroke-width="1" stroke-dasharray="3 3" />
            <circle cx="${x.toFixed(1)}" cy="${padTop - 8}" r="3" fill="var(--text-primary)">
                <title>${escapeHtml(m.timestampStr)} — ${escapeHtml(m.label)}</title>
            </circle>
        </g>`;
    }).join('\n');

    const axisLabels = [0, 0.25, 0.5, 0.75, 1].map(frac => {
        const x = padLeft + frac * chartW;
        const anchor = frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle';
        return `<text x="${x.toFixed(1)}" y="${h - 6}" text-anchor="${anchor}" fill="var(--text-muted)" font-size="11" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace">${formatTimestamp(duration * frac)}</text>`;
    }).join('\n');

    return `<svg viewBox="0 0 ${w} ${h}" class="activity-svg" role="img" aria-label="Speaking activity over time">
        ${gridLines}
        ${bars}
        ${markerLines}
        ${axisLabels}
    </svg>`;
}

/**
 * Generate a clean, monochrome, unslopped, self-contained HTML Call Intelligence Report.
 * Consistent sections: Overview, Graph, Speaker Timeline, Speaker Insights, Topics, Decisions,
 * Emotions, Bookmarked Timestamps, Transcript, and Discord Calls ASCII footer.
 */
function generateHtmlReport({
    analysis = emptyAnalysis(),
    segments = [],
    transcript = '',
    participantNames = [],
    durationStr = '0h 00m 00s',
    durationSec = 0,
    channelName = 'Voice Channel',
    guildName = 'Discord Server',
    recordedAt = new Date(),
    markers = [],
    pauseCount = 0,
    audioUrl = null,
    providerName = ''
}) {
    const safeAnalysis = { ...emptyAnalysis(), ...analysis };
    const { speakers, totalTalkSec } = computeSpeakerMetrics(segments, participantNames);

    const maxSegEnd = segments.reduce((m, s) => Math.max(m, Number(s.end) || 0), 0);
    const effectiveDurationSec = Math.max(10, Number(durationSec) || 0, maxSegEnd);
    const totalWords = speakers.reduce((acc, s) => acc + s.words, 0)
        || (transcript ? transcript.trim().split(/\s+/).filter(Boolean).length : 0);

    const dateFormatted = recordedAt instanceof Date
        ? recordedAt.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
        : String(recordedAt);

    const insightBySpeaker = new Map();
    for (const item of safeAnalysis.speakerInsights || []) {
        if (item?.speaker) insightBySpeaker.set(item.speaker.toLowerCase(), item);
    }
    const toneBySpeaker = new Map();
    for (const item of safeAnalysis.emotions?.speakerTones || []) {
        if (item?.speaker) toneBySpeaker.set(item.speaker.toLowerCase(), item);
    }

    // Speaking share ranked list (paired beside the 2/3 activity graph)
    const shareListHtml = speakers.length > 0
        ? speakers.map(s => `
            <div class="share-row">
                <div class="share-top">
                    <span class="share-name"><span class="swatch" style="background:${s.color}"></span>${escapeHtml(s.speaker)}</span>
                    <span class="mono muted">${s.sharePct}% · ${formatTimestamp(s.talkSec)}</span>
                </div>
                <div class="share-track">
                    <div class="share-fill" style="width:${s.sharePct}%;background:${s.color}"></div>
                </div>
            </div>
        `).join('')
        : '<p class="empty">No speaking share data</p>';

    // Speaker Timeline rows
    const timelineTicks = [0, 0.25, 0.5, 0.75, 1].map(f =>
        `<span>${formatTimestamp(effectiveDurationSec * f)}</span>`
    ).join('');

    const markerPinsHtml = markers.map(m => {
        const leftPct = Math.min(99, Math.max(0, ((Number(m.timestampSec) || 0) / effectiveDurationSec) * 100));
        return `<div class="marker-pin" style="left:${leftPct.toFixed(2)}%" title="${escapeHtml(m.timestampStr)} — ${escapeHtml(m.label)}"></div>`;
    }).join('');

    const timelineRowsHtml = speakers.length > 0
        ? speakers.map(s => {
            const bars = s.segments.map(seg => {
                const leftPct = Math.min(100, (seg.start / effectiveDurationSec) * 100);
                const widthPct = Math.max(0.6, Math.min(100 - leftPct, ((seg.end - seg.start) / effectiveDurationSec) * 100));
                const tip = `[${formatTimestamp(seg.start)}] ${seg.text.slice(0, 140)}`;
                return `<div class="tl-seg" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%;background:${s.color}" title="${escapeHtml(tip)}"></div>`;
            }).join('');

            return `<div class="tl-row">
                <div class="tl-label" title="${escapeHtml(s.speaker)}">
                    <span class="swatch" style="background:${s.color}"></span>
                    <span>${escapeHtml(s.speaker)}</span>
                </div>
                <div class="tl-track" data-seek-track="1">
                    ${bars}
                    ${markerPinsHtml}
                    <div class="playhead" data-playhead="1"></div>
                </div>
            </div>`;
        }).join('')
        : '<p class="empty">No timeline segments captured</p>';

    // Speaker Insights cards
    const speakerInsightsHtml = speakers.length > 0
        ? speakers.map(s => {
            const ai = insightBySpeaker.get(s.speaker.toLowerCase());
            const tone = toneBySpeaker.get(s.speaker.toLowerCase());
            return `<div class="subcard">
                <div class="row-between">
                    <div class="speaker-id">
                        <span class="swatch" style="background:${s.color}"></span>
                        <span class="item-title">${escapeHtml(s.speaker)}</span>
                    </div>
                    <div class="tag-row">
                        ${ai?.role ? `<span class="tag">${escapeHtml(ai.role)}</span>` : ''}
                        ${tone?.tone ? `<span class="tag tag-strong">${escapeHtml(tone.tone)}</span>` : ''}
                    </div>
                </div>
                <div class="metric-strip">
                    <div><span class="meta-label">Talk time</span><span class="metric-val mono">${formatTimestamp(s.talkSec)}</span></div>
                    <div><span class="meta-label">Share</span><span class="metric-val mono">${s.sharePct}%</span></div>
                    <div><span class="meta-label">Turns</span><span class="metric-val mono">${s.turns}</span></div>
                    <div><span class="meta-label">Pace</span><span class="metric-val mono">${s.wpm > 0 ? `${s.wpm} wpm` : '—'}</span></div>
                </div>
                ${ai?.summary ? `<p class="body-muted">${escapeHtml(ai.summary)}</p>` : ''}
            </div>`;
        }).join('')
        : '<p class="empty">No speaker metrics available</p>';

    // Topics
    const topicsHtml = safeAnalysis.topics.length > 0
        ? safeAnalysis.topics.map(tp => `
            <div class="list-row">
                <div class="row-between">
                    <span class="item-title">${escapeHtml(tp.name || 'Topic')}</span>
                    <div class="tag-row">
                        ${tp.timeRange ? `<span class="tag mono">${escapeHtml(tp.timeRange)}</span>` : ''}
                        ${tp.tag ? `<span class="tag">${escapeHtml(tp.tag)}</span>` : ''}
                    </div>
                </div>
                ${tp.summary ? `<p class="body-muted">${escapeHtml(tp.summary)}</p>` : ''}
            </div>
        `).join('')
        : '<p class="empty">No distinct topics identified</p>';

    // Decisions
    const decisionsHtml = safeAnalysis.decisions.length > 0
        ? safeAnalysis.decisions.map(d => `
            <div class="list-row decision-row">
                <div class="row-between">
                    <span class="item-title">${escapeHtml(d.decision || '')}</span>
                    <div class="tag-row">
                        ${d.owner ? `<span class="tag tag-strong">${escapeHtml(d.owner)}</span>` : ''}
                        ${d.timestamp ? `<span class="tag mono">${escapeHtml(d.timestamp)}</span>` : ''}
                    </div>
                </div>
                ${d.context ? `<p class="body-muted">${escapeHtml(d.context)}</p>` : ''}
            </div>
        `).join('')
        : '<p class="empty">No concrete decisions recorded</p>';

    // Action items
    const actionsHtml = safeAnalysis.actionItems.length > 0
        ? `<div class="sub-section">
            <h3>Action items</h3>
            <div class="stack-sm">
                ${safeAnalysis.actionItems.map(a => `
                    <div class="compact-row">
                        <span>${escapeHtml(a.task || '')}</span>
                        <div class="tag-row">
                            ${a.owner ? `<span class="tag">${escapeHtml(a.owner)}</span>` : ''}
                            ${a.priority ? `<span class="tag mono">${escapeHtml(a.priority)}</span>` : ''}
                        </div>
                    </div>
                `).join('')}
            </div>
        </div>`
        : '';

    // Emotions
    const emotions = safeAnalysis.emotions || emptyAnalysis().emotions;
    const b = emotions.breakdown || { positive: 34, neutral: 56, concerned: 10 };

    const speakerTonesHtml = (emotions.speakerTones || []).length > 0
        ? `<div class="tone-grid">
            ${emotions.speakerTones.map(st => `
                <div class="subcard">
                    <div class="row-between">
                        <span class="item-title">${escapeHtml(st.speaker || '')}</span>
                        <span class="tag tag-strong">${escapeHtml(st.tone || 'Neutral')}</span>
                    </div>
                    ${st.note ? `<p class="body-muted" style="margin-top:8px">${escapeHtml(st.note)}</p>` : ''}
                </div>
            `).join('')}
        </div>`
        : '';

    const keyMomentsHtml = (emotions.keyMoments || []).length > 0
        ? `<div class="sub-section">
            <h3>Key moments</h3>
            <div class="stack-sm">
                ${emotions.keyMoments.map(km => `
                    <div class="compact-row">
                        <span><span class="mono time-ref">${escapeHtml(km.timestamp || '--:--')}</span>${escapeHtml(km.description || '')}</span>
                        <span class="tag">${escapeHtml(km.emotion || '')}</span>
                    </div>
                `).join('')}
            </div>
        </div>`
        : '';

    // Bookmarked Timestamps (clickable to seek audio)
    const markersHtml = markers.length > 0
        ? `<div class="stack-sm">
            ${markers.map(m => `
                <div class="compact-row seekable" data-seek="${Math.max(0, Number(m.timestampSec) || 0)}">
                    <span><span class="mono time-ref">${escapeHtml(m.timestampStr)}</span>${escapeHtml(m.label)}</span>
                    <span class="tag">${escapeHtml(m.markedBy || '')}</span>
                </div>
            `).join('')}
        </div>`
        : '<p class="empty">No timestamps were bookmarked during this call</p>';

    // Transcript (each line clickable to seek audio + highlights while playing)
    const transcriptRows = segments.length > 0
        ? segments.map(seg => {
            const sp = speakers.find(x => x.speaker === seg.speaker);
            const swatchColor = sp?.color || 'var(--series-1)';
            return `<div class="tr-line seekable" data-speaker="${escapeHtml(seg.speaker)}" data-start="${Number(seg.start) || 0}" data-end="${Number(seg.end) || 0}">
                <span class="tr-time mono">${formatTimestamp(seg.start)}</span>
                <span class="tr-speaker"><span class="swatch" style="background:${swatchColor}"></span>${escapeHtml(seg.speaker)}</span>
                <span class="tr-text">${escapeHtml(seg.text)}</span>
            </div>`;
        }).join('')
        : `<pre class="tr-raw">${escapeHtml(transcript || 'No transcript available')}</pre>`;

    const speakerFilterButtons = speakers.map(s =>
        `<button class="filter-btn" type="button" data-filter="${escapeHtml(s.speaker)}"><span class="swatch" style="background:${s.color}"></span>${escapeHtml(s.speaker)}</button>`
    ).join('');

    // Overview side panel: Open questions (if any) + compact session snapshot (mirrors 2fr/1fr graph split)
    const topSpeaker = speakers[0];
    const openQuestionsHtml = (safeAnalysis.openQuestions || []).length > 0
        ? `<h3>Open questions</h3>
            <ul class="oq-list">
                ${safeAnalysis.openQuestions.slice(0, 3).map(q => `<li>${escapeHtml(q)}</li>`).join('')}
            </ul>`
        : `<h3>Session snapshot</h3>
            <div class="kv-row"><span>Overall tone</span><span>${escapeHtml(emotions.overallTone || 'Neutral')}</span></div>
            <div class="kv-row"><span>Sentiment</span><span class="mono">${emotions.sentimentScore} / 100</span></div>
            <div class="kv-row"><span>Top speaker</span><span>${escapeHtml(topSpeaker ? `${topSpeaker.speaker} (${topSpeaker.sharePct}%)` : '—')}</span></div>
            <div class="kv-row"><span>Topics</span><span class="mono">${safeAnalysis.topics.length}</span></div>`;

    return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(safeAnalysis.title)} — Discord Calls</title>
<style>
  :root {
    --bg: #141415;
    --surface: #19191b;
    --raised: #232325;
    --hairline: rgba(237, 237, 237, 0.08);
    --hairline-strong: rgba(237, 237, 237, 0.16);
    --text-primary: #ededed;
    --text-secondary: #a1a1a6;
    --text-muted: #85858b;
    --btn-primary-bg: #ededed;
    --btn-primary-fg: #141415;
    --btn-highlight: inset 0 1px 0 rgba(255, 255, 255, 0.10);
    --shadow-card: none;
    --series-1: #ededed;
    --series-2: #b8b8be;
    --series-3: #8a8a92;
    --series-4: #63636a;
    --series-5: #45454b;
    --series-6: #323237;
    --ease: cubic-bezier(0.22, 1, 0.36, 1);
  }
  [data-theme="light"] {
    --bg: #fafafa;
    --surface: #ffffff;
    --raised: #f4f4f5;
    --hairline: rgba(23, 23, 23, 0.08);
    --hairline-strong: rgba(23, 23, 23, 0.18);
    --text-primary: #171717;
    --text-secondary: #525252;
    --text-muted: #737373;
    --btn-primary-bg: #171717;
    --btn-primary-fg: #ffffff;
    --btn-highlight: none;
    --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.04);
    --series-1: #171717;
    --series-2: #404040;
    --series-3: #737373;
    --series-4: #a3a3a3;
    --series-5: #c4c4c4;
    --series-6: #dcdcdc;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
    line-height: 1.5;
    background: var(--bg);
    color: var(--text-primary);
    -webkit-font-smoothing: antialiased;
    padding: 32px 24px 64px;
  }

  .page {
    max-width: 1120px;
    margin: 0 auto;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }

  /* Header */
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 24px;
    flex-wrap: wrap;
    padding-bottom: 24px;
    border-bottom: 1px solid var(--hairline);
  }
  .wordmark {
    font-size: 13px;
    font-weight: 500;
    color: var(--text-muted);
    margin-bottom: 8px;
  }
  h1 {
    font-size: 28px;
    line-height: 1.2;
    font-weight: 500;
    letter-spacing: -0.015em;
    color: var(--text-primary);
  }
  .meta-bar {
    display: flex;
    gap: 16px;
    flex-wrap: wrap;
    margin-top: 8px;
    font-size: 13px;
    color: var(--text-muted);
  }
  .header-actions {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  /* Buttons */
  .btn {
    height: 36px;
    padding: 0 16px;
    border-radius: 8px;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    transition: background-color 150ms var(--ease), border-color 150ms var(--ease), transform 120ms var(--ease), opacity 150ms var(--ease);
  }
  .btn:active { transform: scale(0.98); }
  .btn-primary {
    background: var(--btn-primary-bg);
    color: var(--btn-primary-fg);
    border: 1px solid transparent;
  }
  .btn-primary:hover { opacity: 0.88; }
  .btn-secondary {
    background: var(--raised);
    color: var(--text-primary);
    border: 1px solid var(--hairline);
    box-shadow: var(--btn-highlight);
  }
  .btn-secondary:hover { border-color: var(--hairline-strong); }

  /* KPI Stat Row */
  .kpi-row {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 12px;
  }
  @media (max-width: 760px) {
    .kpi-row { grid-template-columns: repeat(2, 1fr); }
  }
  .kpi {
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: 12px;
    padding: 16px 20px;
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .kpi-label { font-size: 12px; color: var(--text-muted); }
  .kpi-value {
    font-size: 28px;
    line-height: 1;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
  }
  .kpi-sub { font-size: 12px; color: var(--text-muted); font-variant-numeric: tabular-nums; }

  /* Sections */
  .section {
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: 12px;
    padding: 20px 24px;
    box-shadow: var(--shadow-card);
  }
  .section-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    margin-bottom: 16px;
  }
  h2 {
    font-size: 15px;
    line-height: 1.3;
    font-weight: 500;
    color: var(--text-primary);
  }
  h3 {
    font-size: 13px;
    line-height: 1.4;
    font-weight: 500;
    color: var(--text-secondary);
    margin-bottom: 12px;
  }
  .overview-split {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: 24px;
    align-items: start;
  }
  @media (max-width: 820px) {
    .overview-split { grid-template-columns: 1fr; }
  }
  .overview-text {
    font-size: 14px;
    line-height: 1.65;
    color: var(--text-secondary);
  }
  .overview-aside {
    border-left: 1px solid var(--hairline);
    padding-left: 24px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  @media (max-width: 820px) {
    .overview-aside { border-left: none; border-top: 1px solid var(--hairline); padding-left: 0; padding-top: 16px; }
  }
  .kv-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    font-size: 13px;
  }
  .kv-row span:first-child { color: var(--text-muted); }
  .kv-row span:last-child { color: var(--text-primary); font-weight: 500; text-align: right; }
  .oq-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
    color: var(--text-secondary);
  }
  .oq-list li::before {
    content: "— ";
    color: var(--text-muted);
  }

  /* Asymmetric Graph Layout (2/3 main chart, 1/3 ranked share list) */
  .graph-split {
    display: grid;
    grid-template-columns: 2fr 1fr;
    gap: 24px;
    align-items: start;
  }
  @media (max-width: 820px) {
    .graph-split { grid-template-columns: 1fr; }
  }
  .activity-svg { width: 100%; height: auto; display: block; }
  .share-panel {
    border-left: 1px solid var(--hairline);
    padding-left: 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  @media (max-width: 820px) {
    .share-panel { border-left: none; border-top: 1px solid var(--hairline); padding-left: 0; padding-top: 20px; }
  }
  .share-row { display: flex; flex-direction: column; gap: 6px; }
  .share-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-size: 13px; }
  .share-name { display: inline-flex; align-items: center; gap: 8px; color: var(--text-primary); font-weight: 500; }
  .share-track { height: 6px; background: var(--raised); border-radius: 3px; overflow: hidden; }
  .share-fill { height: 100%; border-radius: 3px; }

  .swatch {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    display: inline-block;
    flex-shrink: 0;
  }

  /* Speaker Timeline */
  .tl-axis {
    display: flex;
    justify-content: space-between;
    margin-left: 144px;
    margin-bottom: 8px;
    font-size: 12px;
    color: var(--text-muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-variant-numeric: tabular-nums;
  }
  .tl-row {
    display: grid;
    grid-template-columns: 136px 1fr;
    gap: 8px;
    align-items: center;
    margin-bottom: 8px;
  }
  .tl-row:last-child { margin-bottom: 0; }
  .tl-label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tl-track {
    position: relative;
    height: 20px;
    background: var(--raised);
    border-radius: 4px;
    overflow: hidden;
    cursor: ew-resize;
    user-select: none;
    touch-action: none;
  }
  .tl-track.dragging { cursor: grabbing; }
  .tl-seg {
    position: absolute;
    top: 3px;
    bottom: 3px;
    border-radius: 2px;
    transition: opacity 150ms var(--ease);
  }
  .tl-seg:hover { opacity: 0.78; }
  .marker-pin {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--text-primary);
    opacity: 0.45;
    z-index: 3;
    pointer-events: none;
  }
  .playhead {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0%;
    width: 2px;
    background: var(--text-primary);
    z-index: 4;
    pointer-events: none;
    opacity: 0;
    transition: opacity 150ms var(--ease);
  }
  .playhead.visible { opacity: 1; }

  /* Audio Sync Player inside Speaker Timeline */
  .audio-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    background: var(--raised);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    padding: 8px 12px;
    margin-bottom: 16px;
  }
  .audio-btn {
    height: 32px;
    padding: 0 12px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    background: var(--surface);
    color: var(--text-primary);
    border: 1px solid var(--hairline);
    transition: border-color 150ms var(--ease), background-color 150ms var(--ease), transform 120ms var(--ease);
  }
  .audio-btn:hover { border-color: var(--hairline-strong); }
  .audio-btn:active { transform: scale(0.98); }
  .audio-btn.primary {
    background: var(--btn-primary-bg);
    color: var(--btn-primary-fg);
    border-color: transparent;
  }
  .audio-btn.active {
    border-color: var(--text-primary);
    color: var(--text-primary);
  }
  .audio-scrubber {
    flex: 1;
    min-width: 140px;
    appearance: none;
    height: 4px;
    border-radius: 2px;
    background: var(--hairline-strong);
    outline: none;
    cursor: pointer;
  }
  .audio-scrubber::-webkit-slider-thumb {
    appearance: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--text-primary);
    cursor: pointer;
  }
  .audio-scrubber::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border: none;
    border-radius: 50%;
    background: var(--text-primary);
    cursor: pointer;
  }
  .audio-time {
    font-size: 12px;
    color: var(--text-secondary);
    white-space: nowrap;
  }
  .audio-hint {
    font-size: 12px;
    color: var(--text-muted);
  }
  .seekable { cursor: pointer; }
  .tr-line.playing {
    background: var(--raised);
    box-shadow: inset 2px 0 0 var(--text-primary);
  }
  .tr-line.playing .tr-text { color: var(--text-primary); }

  /* Grids & Subcards (Nested radius: 12 outer -> 8 inner -> 4 tags) */
  .speaker-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 12px;
  }
  .grid-2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
    gap: 24px;
  }
  .tone-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 12px;
    margin-top: 16px;
  }
  .subcard {
    background: var(--raised);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    padding: 16px;
  }
  .row-between {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }
  .speaker-id { display: flex; align-items: center; gap: 8px; }
  .item-title { font-size: 14px; font-weight: 500; color: var(--text-primary); }
  .body-muted { font-size: 13px; line-height: 1.5; color: var(--text-secondary); margin-top: 8px; }
  .muted { color: var(--text-muted); }

  .metric-strip {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
    margin: 12px 0;
    padding: 12px 0;
    border-top: 1px solid var(--hairline);
    border-bottom: 1px solid var(--hairline);
  }
  .meta-label { display: block; font-size: 12px; color: var(--text-muted); margin-bottom: 2px; }
  .metric-val { font-size: 13px; font-weight: 500; color: var(--text-primary); }

  .stack { display: flex; flex-direction: column; gap: 8px; }
  .stack-sm { display: flex; flex-direction: column; gap: 8px; }
  .list-row {
    background: var(--raised);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    padding: 12px 16px;
  }
  .decision-row {
    border-left: 2px solid var(--text-primary);
  }
  .compact-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    background: var(--raised);
    border: 1px solid var(--hairline);
    border-radius: 8px;
    padding: 10px 16px;
    font-size: 13px;
    color: var(--text-secondary);
  }

  /* Quiet Rectangular Keycap Tags (4px radius, never glowing pills) */
  .tag-row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .tag {
    font-size: 12px;
    line-height: 16px;
    padding: 2px 8px;
    border-radius: 4px;
    background: var(--surface);
    border: 1px solid var(--hairline);
    color: var(--text-muted);
  }
  .tag-strong {
    color: var(--text-primary);
    border-color: var(--hairline-strong);
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-variant-numeric: tabular-nums;
  }
  .time-ref {
    color: var(--text-primary);
    margin-right: 12px;
    font-size: 12px;
  }
  .sub-section {
    margin-top: 20px;
    padding-top: 16px;
    border-top: 1px solid var(--hairline);
  }

  /* Emotions Monochrome Meter */
  .emotion-head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 16px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .tone-primary { font-size: 20px; font-weight: 500; color: var(--text-primary); }
  .score-readout { font-size: 20px; font-weight: 500; color: var(--text-primary); font-variant-numeric: tabular-nums; }
  .sentiment-bar {
    display: flex;
    height: 8px;
    border-radius: 4px;
    overflow: hidden;
    background: var(--raised);
    gap: 2px;
    margin-bottom: 12px;
  }
  .seg-pos { background: var(--series-1); }
  .seg-neu { background: var(--series-3); }
  .seg-con { background: var(--series-5); }
  .sentiment-legend {
    display: flex;
    gap: 20px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--text-muted);
  }
  .sentiment-legend span { display: inline-flex; align-items: center; gap: 6px; }

  /* Transcript Controls & Rows */
  .tr-controls {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
    margin-bottom: 16px;
  }
  .search-input {
    flex: 1;
    min-width: 200px;
    height: 36px;
    background: var(--raised);
    border: 1px solid var(--hairline);
    color: var(--text-primary);
    border-radius: 8px;
    padding: 0 12px;
    font-size: 13px;
    outline: none;
    transition: border-color 150ms var(--ease);
  }
  .search-input::placeholder { color: var(--text-muted); }
  .search-input:focus { border-color: var(--hairline-strong); }

  .filter-btn {
    height: 32px;
    padding: 0 12px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    background: var(--raised);
    border: 1px solid var(--hairline);
    color: var(--text-muted);
    border-radius: 6px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: border-color 150ms var(--ease), color 150ms var(--ease), background-color 150ms var(--ease);
  }
  .filter-btn:hover { color: var(--text-primary); border-color: var(--hairline-strong); }
  .filter-btn.active {
    background: var(--btn-primary-bg);
    color: var(--btn-primary-fg);
    border-color: transparent;
  }
  .filter-btn.active .swatch {
    background: var(--btn-primary-fg) !important;
  }

  .tr-empty {
    display: none;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 40px 16px;
    text-align: center;
    color: var(--text-muted);
    background: var(--raised);
    border: 1px solid var(--hairline);
    border-radius: 8px;
  }
  .tr-empty.visible { display: flex; }
  .tr-empty-title { font-size: 14px; font-weight: 500; color: var(--text-secondary); }
  .tr-empty-sub { font-size: 12px; color: var(--text-muted); }

  .transcript-box {
    max-height: 440px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-right: 4px;
  }
  .tr-line {
    display: grid;
    grid-template-columns: 56px 140px 1fr;
    gap: 12px;
    padding: 8px 12px;
    border-radius: 6px;
    font-size: 13px;
    line-height: 1.5;
    transition: background-color 120ms var(--ease);
  }
  .tr-line:hover { background: var(--raised); }
  .tr-line.hidden { display: none; }
  .tr-time { color: var(--text-muted); font-size: 12px; padding-top: 2px; }
  .tr-speaker {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-weight: 500;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tr-text { color: var(--text-secondary); }
  .tr-raw { white-space: pre-wrap; font-family: inherit; font-size: 13px; color: var(--text-secondary); }
  .empty { color: var(--text-muted); font-size: 13px; }

  /* Monochrome ASCII Footer */
  .ascii-footer {
    margin-top: 16px;
    padding-top: 32px;
    border-top: 1px solid var(--hairline);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    text-align: center;
  }
  .ascii-art {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12px;
    line-height: 1.25;
    color: var(--text-muted);
    white-space: pre;
    user-select: none;
  }
  .footer-caption {
    font-size: 12px;
    color: var(--text-muted);
  }

  @media print {
    body { background: #fff; color: #171717; padding: 0; }
    .header-actions, .tr-controls, .audio-bar { display: none; }
    .transcript-box { max-height: none; }
  }
</style>
</head>
<body>
  <main class="page">
    <header class="header">
      <div>
        <div class="wordmark">Discord Calls</div>
        <h1>${escapeHtml(safeAnalysis.title)}</h1>
        <div class="meta-bar">
          <span>${escapeHtml(guildName)}</span>
          <span>#${escapeHtml(channelName)}</span>
          <span class="mono">${escapeHtml(dateFormatted)}</span>
          ${providerName ? `<span>${escapeHtml(providerName)}</span>` : ''}
        </div>
      </div>
      <div class="header-actions">
        ${audioUrl ? `<a class="btn btn-primary" href="${escapeHtml(audioUrl)}" target="_blank" rel="noopener">Download audio</a>` : ''}
        <button class="btn btn-secondary" id="themeToggle" type="button">Light mode</button>
      </div>
    </header>

    <section class="kpi-row" aria-label="Call metrics">
      <div class="kpi">
        <span class="kpi-label">Duration</span>
        <span class="kpi-value mono">${escapeHtml(durationStr)}</span>
        <span class="kpi-sub">${pauseCount === 0 ? 'Continuous' : `${pauseCount} ${pauseCount === 1 ? 'pause' : 'pauses'}`}</span>
      </div>
      <div class="kpi">
        <span class="kpi-label">Participants</span>
        <span class="kpi-value mono">${speakers.length}</span>
        <span class="kpi-sub">${formatTimestamp(totalTalkSec)} active speech</span>
      </div>
      <div class="kpi">
        <span class="kpi-label">Words spoken</span>
        <span class="kpi-value mono">${totalWords.toLocaleString('en-US')}</span>
        <span class="kpi-sub">${segments.length} turns captured</span>
      </div>
      <div class="kpi">
        <span class="kpi-label">Bookmarked moments</span>
        <span class="kpi-value mono">${markers.length}</span>
        <span class="kpi-sub">${safeAnalysis.decisions.length} decisions logged</span>
      </div>
    </section>

    <section class="section">
      <div class="overview-split">
        <div>
          <div class="section-head"><h2>Overview</h2></div>
          <p class="overview-text">${escapeHtml(safeAnalysis.overview || 'No executive summary generated')}</p>
        </div>
        <aside class="overview-aside">
          ${openQuestionsHtml}
        </aside>
      </div>
    </section>

    <section class="section">
      <div class="section-head">
        <h2>Graph — Speaking activity</h2>
        ${markers.length > 0 ? '<span class="tag mono">Dashed pins = marked timestamps</span>' : ''}
      </div>
      <div class="graph-split">
        <div>
          ${buildActivityGraphSvg(segments, effectiveDurationSec, markers)}
        </div>
        <div class="share-panel">
          <h3>Speaking share</h3>
          ${shareListHtml}
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-head">
        <h2>Speaker timeline</h2>
        <span class="tag mono">Drag timeline or click transcript to seek</span>
      </div>
      <div class="audio-bar">
        <button class="audio-btn primary" id="playBtn" type="button" aria-label="Play or pause audio">
          <svg id="playIcon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"></polygon></svg>
          <span id="playLabel">Play</span>
        </button>
        <input class="audio-scrubber" id="audioScrubber" type="range" min="0" max="${Math.round(effectiveDurationSec)}" step="0.1" value="0" aria-label="Audio position" />
        <span class="audio-time mono" id="audioTime">00:00 / ${formatTimestamp(effectiveDurationSec)}</span>
        <button class="audio-btn mono" id="speedBtn" type="button" title="Playback speed">1x</button>
        <button class="audio-btn active" id="followBtn" type="button" title="Auto-scroll transcript with audio">Follow</button>
        <label class="audio-btn" for="localAudioInput" title="Load a local MP3 file to sync offline">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
          <span>Load MP3</span>
        </label>
        <input id="localAudioInput" type="file" accept="audio/*" style="display:none" />
        <audio id="callAudio" preload="metadata"${audioUrl ? ` src="${escapeHtml(audioUrl)}"` : ''}></audio>
      </div>
      <div class="tl-axis">${timelineTicks}</div>
      ${timelineRowsHtml}
    </section>

    <section class="section">
      <div class="section-head"><h2>Speaker insights</h2></div>
      <div class="speaker-grid">${speakerInsightsHtml}</div>
    </section>

    <div class="grid-2">
      <section class="section">
        <div class="section-head"><h2>Topics</h2></div>
        <div class="stack">${topicsHtml}</div>
      </section>

      <section class="section">
        <div class="section-head"><h2>Decisions</h2></div>
        <div class="stack">${decisionsHtml}</div>
        ${actionsHtml}
      </section>
    </div>

    <section class="section">
      <div class="section-head"><h2>Emotions &amp; tone</h2></div>
      <div class="emotion-head">
        <div>
          <span class="meta-label">Overall tone</span>
          <div class="tone-primary">${escapeHtml(emotions.overallTone || 'Neutral')}</div>
        </div>
        <div style="text-align:right">
          <span class="meta-label">Sentiment score</span>
          <div class="score-readout mono">${emotions.sentimentScore} / 100</div>
        </div>
      </div>
      <div class="sentiment-bar">
        <div class="seg-pos" style="width:${b.positive}%"></div>
        <div class="seg-neu" style="width:${b.neutral}%"></div>
        <div class="seg-con" style="width:${b.concerned}%"></div>
      </div>
      <div class="sentiment-legend">
        <span><span class="swatch" style="background:var(--series-1)"></span>Positive ${b.positive}%</span>
        <span><span class="swatch" style="background:var(--series-3)"></span>Neutral ${b.neutral}%</span>
        <span><span class="swatch" style="background:var(--series-5)"></span>Concerned ${b.concerned}%</span>
      </div>
      ${speakerTonesHtml}
      ${keyMomentsHtml}
    </section>

    <section class="section">
      <div class="section-head"><h2>Bookmarked timestamps</h2></div>
      ${markersHtml}
    </section>

    <section class="section">
      <div class="section-head"><h2>Transcript</h2></div>
      <div class="tr-controls">
        <input type="search" id="trSearch" class="search-input" placeholder="Search" aria-label="Search transcript" />
        <button class="filter-btn active" type="button" data-filter="all">All</button>
        ${speakerFilterButtons}
      </div>
      <div class="transcript-box" id="transcriptBox">
        ${transcriptRows}
        <div class="tr-empty" id="trEmpty" role="status" aria-live="polite">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            <line x1="8" y1="11" x2="14" y2="11"></line>
          </svg>
          <div class="tr-empty-title">No matching transcript lines</div>
          <div class="tr-empty-sub" id="trEmptySub">Try another keyword or clear the active speaker filter</div>
          <button class="audio-btn" id="resetFiltersBtn" type="button">Reset filters</button>
        </div>
      </div>
    </section>

    <footer class="ascii-footer">
      <pre class="ascii-art" aria-hidden="true">${escapeHtml(ASCII_FOOTER)}</pre>
      <div class="footer-caption mono">End of call report · ${escapeHtml(dateFormatted)}</div>
    </footer>
  </main>

<script>
  (function () {
    const toggle = document.getElementById('themeToggle');
    const root = document.documentElement;
    toggle.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      toggle.textContent = next === 'dark' ? 'Light mode' : 'Dark mode';
    });

    const searchInput = document.getElementById('trSearch');
    const filterBtns = Array.from(document.querySelectorAll('.filter-btn'));
    const lines = Array.from(document.querySelectorAll('.tr-line'));
    const trEmpty = document.getElementById('trEmpty');
    const resetFiltersBtn = document.getElementById('resetFiltersBtn');
    let activeSpeaker = 'all';

    function applyFilters() {
      const q = (searchInput.value || '').trim().toLowerCase();
      let visibleCount = 0;
      for (const line of lines) {
        const sp = line.getAttribute('data-speaker');
        const matchesSpeaker = activeSpeaker === 'all' || sp === activeSpeaker;
        const matchesQuery = !q || line.textContent.toLowerCase().includes(q);
        const show = matchesSpeaker && matchesQuery;
        line.classList.toggle('hidden', !show);
        if (show) visibleCount++;
      }
      if (trEmpty && lines.length > 0) {
        trEmpty.classList.toggle('visible', visibleCount === 0);
      }
    }

    searchInput.addEventListener('input', applyFilters);
    for (const btn of filterBtns) {
      btn.addEventListener('click', () => {
        activeSpeaker = btn.getAttribute('data-filter');
        filterBtns.forEach(b => b.classList.toggle('active', b === btn));
        applyFilters();
      });
    }
    if (resetFiltersBtn) {
      resetFiltersBtn.addEventListener('click', () => {
        searchInput.value = '';
        activeSpeaker = 'all';
        filterBtns.forEach(b => b.classList.toggle('active', b.getAttribute('data-filter') === 'all'));
        applyFilters();
      });
    }

    // Audio synchronization with Speaker Timeline & Transcript
    const totalDuration = ${Math.max(10, Number(effectiveDurationSec) || 10)};
    const audio = document.getElementById('callAudio');
    const playBtn = document.getElementById('playBtn');
    const playIcon = document.getElementById('playIcon');
    const playLabel = document.getElementById('playLabel');
    const scrubber = document.getElementById('audioScrubber');
    const audioTime = document.getElementById('audioTime');
    const speedBtn = document.getElementById('speedBtn');
    const followBtn = document.getElementById('followBtn');
    const localInput = document.getElementById('localAudioInput');
    const playheads = Array.from(document.querySelectorAll('[data-playhead]'));
    const seekTracks = Array.from(document.querySelectorAll('[data-seek-track]'));
    const speeds = [1, 1.25, 1.5, 2];
    let speedIdx = 0;
    let followAudio = true;
    let currentTimeSec = 0;

    function fmt(sec) {
      const s = Math.max(0, Math.floor(sec));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
      return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
    }

    function getDuration() {
      return (audio && Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : totalDuration;
    }

    function syncVisuals(sec) {
      currentTimeSec = sec;
      const dur = getDuration();
      const pct = Math.min(100, Math.max(0, (sec / dur) * 100));
      scrubber.max = dur;
      scrubber.value = sec;
      audioTime.textContent = fmt(sec) + ' / ' + fmt(dur);

      for (const ph of playheads) {
        ph.style.left = pct.toFixed(2) + '%';
        ph.classList.add('visible');
      }

      let activeLine = null;
      for (const line of lines) {
        const start = Number(line.getAttribute('data-start')) || 0;
        const end = Number(line.getAttribute('data-end')) || start;
        const isCurrent = sec >= start && sec <= end + 0.5;
        line.classList.toggle('playing', isCurrent);
        if (isCurrent) activeLine = line;
      }

      if (followAudio && activeLine && !activeLine.classList.contains('hidden')) {
        const box = document.getElementById('transcriptBox');
        if (box) {
          const lineTop = activeLine.offsetTop - box.offsetTop;
          const target = lineTop - box.clientHeight / 2 + activeLine.clientHeight / 2;
          box.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
        }
      }
    }

    function updatePlayState() {
      const playing = audio && !audio.paused;
      playLabel.textContent = playing ? 'Pause' : 'Play';
      playIcon.innerHTML = playing
        ? '<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>'
        : '<polygon points="6 4 20 12 6 20 6 4"></polygon>';
    }

    function seekTo(sec) {
      const clamped = Math.min(getDuration(), Math.max(0, sec));
      if (audio && audio.src) {
        try { audio.currentTime = clamped; } catch {}
      }
      syncVisuals(clamped);
    }

    playBtn.addEventListener('click', () => {
      if (!audio.src) {
        localInput.click();
        return;
      }
      if (audio.paused) {
        audio.play().catch(() => { localInput.click(); });
      } else {
        audio.pause();
      }
    });

    scrubber.addEventListener('input', () => seekTo(Number(scrubber.value)));

    speedBtn.addEventListener('click', () => {
      speedIdx = (speedIdx + 1) % speeds.length;
      const rate = speeds[speedIdx];
      speedBtn.textContent = rate + 'x';
      if (audio) audio.playbackRate = rate;
    });

    followBtn.addEventListener('click', () => {
      followAudio = !followAudio;
      followBtn.classList.toggle('active', followAudio);
    });

    localInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      audio.src = url;
      audio.playbackRate = speeds[speedIdx];
      audio.play().catch(() => {});
    });

    audio.addEventListener('timeupdate', () => syncVisuals(audio.currentTime));
    audio.addEventListener('play', updatePlayState);
    audio.addEventListener('pause', updatePlayState);
    audio.addEventListener('ended', updatePlayState);
    audio.addEventListener('loadedmetadata', () => syncVisuals(audio.currentTime || 0));

    for (const track of seekTracks) {
      const seekFromPointer = (e) => {
        const rect = track.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        seekTo(ratio * getDuration());
      };

      track.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        track.classList.add('dragging');
        if (track.setPointerCapture) track.setPointerCapture(e.pointerId);
        seekFromPointer(e);
      });

      track.addEventListener('pointermove', (e) => {
        if (!track.classList.contains('dragging')) return;
        seekFromPointer(e);
      });

      const endDrag = (e) => {
        if (!track.classList.contains('dragging')) return;
        track.classList.remove('dragging');
        if (track.hasPointerCapture && track.hasPointerCapture(e.pointerId)) {
          track.releasePointerCapture(e.pointerId);
        }
      };

      track.addEventListener('pointerup', endDrag);
      track.addEventListener('pointercancel', endDrag);
    }

    for (const line of lines) {
      line.addEventListener('click', () => {
        const start = Number(line.getAttribute('data-start')) || 0;
        seekTo(start);
      });
    }

    for (const markerEl of document.querySelectorAll('[data-seek]')) {
      markerEl.addEventListener('click', () => {
        seekTo(Number(markerEl.getAttribute('data-seek')) || 0);
      });
    }
  })();
</script>
</body>
</html>`;
}

module.exports = {
    generateHtmlReport,
    computeSpeakerMetrics,
    ASCII_FOOTER
};
