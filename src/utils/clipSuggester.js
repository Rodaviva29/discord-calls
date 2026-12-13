const { getSummaryConfig } = require('./aiProvider');

function parseTs(str) {
    const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return null;
    if (m[3] !== undefined) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    return Number(m[1]) * 60 + Number(m[2]);
}

function fmtSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function normalizeClips(rawClips, dur) {
    const maxDur = Math.max(10, Math.round(Number(dur) || 60));
    const minLen = Math.min(4, Math.max(2, Math.floor(maxDur * 0.1)));
    const cleaned = [];

    for (const item of rawClips || []) {
        let start = Math.max(0, Math.floor(Number(item?.startSec ?? item?.start) || 0));
        let end = Math.min(maxDur, Math.ceil(Number(item?.endSec ?? item?.end) || (start + minLen)));
        if (end <= start + 1) {
            end = Math.min(maxDur, start + Math.max(minLen, 6));
            start = Math.max(0, end - Math.max(minLen, 6));
        }
        if (end <= start) continue;

        // Skip heavy overlap with an already-accepted clip
        const overlaps = cleaned.some(existing => {
            const inter = Math.max(0, Math.min(existing.endSec, end) - Math.max(existing.startSec, start));
            const shortest = Math.max(1, Math.min(existing.endSec - existing.startSec, end - start));
            return inter / shortest > 0.65;
        });
        if (overlaps) continue;

        cleaned.push({
            startSec: start,
            endSec: end,
            label: String(item?.label || 'Highlight').trim().slice(0, 64),
            reason: String(item?.reason || '').trim().slice(0, 140)
        });
        if (cleaned.length >= 5) break;
    }

    cleaned.sort((a, b) => a.startSec - b.startSec);
    return cleaned;
}

function buildHeuristicClips(recording, dur) {
    const candidates = [];
    const analysis = recording.analysis || {};
    const segments = Array.isArray(recording.segments) ? recording.segments : [];
    const markers = Array.isArray(recording.markers) ? recording.markers : [];
    const pad = dur <= 90 ? 4 : 8;

    // 1. Decisions (highest value)
    for (const d of analysis.decisions || []) {
        if (!d?.decision) continue;
        const ts = parseTs(d.timestamp);
        if (ts !== null) {
            candidates.push({
                priority: 100,
                startSec: Math.max(0, ts - pad),
                endSec: Math.min(dur, ts + pad + 4),
                label: `Decision: ${String(d.decision).slice(0, 44)}`,
                reason: d.owner ? `Decision by ${d.owner}` : 'Key call decision'
            });
        }
    }

    // 2. Bookmarks (pinned first)
    for (const m of markers) {
        const ts = Math.max(0, Number(m.timestamp_sec) || 0);
        candidates.push({
            priority: m.pinned ? 92 : 82,
            startSec: Math.max(0, ts - pad),
            endSec: Math.min(dur, ts + pad + 3),
            label: String(m.label || 'Bookmarked moment').slice(0, 56),
            reason: m.note ? String(m.note).slice(0, 120) : `Marked at ${m.timestamp_str || fmtSec(ts)}`
        });
    }

    // 3. Key emotional moments
    for (const km of analysis.emotions?.keyMoments || []) {
        const ts = parseTs(km.timestamp);
        if (ts !== null) {
            candidates.push({
                priority: 76,
                startSec: Math.max(0, ts - pad),
                endSec: Math.min(dur, ts + pad + 3),
                label: `${km.emotion || 'Moment'}: ${String(km.description || '').slice(0, 42)}`,
                reason: String(km.description || '').slice(0, 120)
            });
        }
    }

    // 4. Topics with explicit timeRange
    for (const tp of analysis.topics || []) {
        const parts = String(tp.timeRange || '').split('-').map(p => parseTs(p));
        if (parts[0] !== null && parts[1] !== null && parts[1] > parts[0]) {
            candidates.push({
                priority: 64,
                startSec: parts[0],
                endSec: Math.min(dur, parts[1]),
                label: String(tp.name || 'Topic').slice(0, 56),
                reason: String(tp.summary || '').slice(0, 120)
            });
        }
    }

    // 5. Fallback: longest substantive transcript segments
    if (candidates.length < 3 && segments.length > 0) {
        const byLen = [...segments]
            .filter(s => String(s.text || '').trim().length > 20)
            .sort((a, b) => String(b.text || '').length - String(a.text || '').length);
        for (const seg of byLen.slice(0, 4)) {
            const st = Math.max(0, Math.floor(Number(seg.start) || 0));
            const en = Math.min(dur, Math.ceil(Number(seg.end) || (st + 8)));
            candidates.push({
                priority: 45,
                startSec: st,
                endSec: Math.max(st + 4, en),
                label: `${seg.speaker || 'Speaker'} (${fmtSec(st)})`,
                reason: String(seg.text || '').slice(0, 120)
            });
        }
    }

    candidates.sort((a, b) => b.priority - a.priority);
    const clips = normalizeClips(candidates, dur);
    if (clips.length > 0) return clips.slice(0, 4);

    return [{
        startSec: 0,
        endSec: Math.min(dur, Math.max(6, Math.round(dur * 0.35))),
        label: 'Opening highlight',
        reason: 'Opening segment of the call'
    }];
}

/**
 * Suggest high-value clip ranges for the Recording Editor.
 * Uses the configured LLM when available, falling back cleanly to smart structured highlights offline.
 */
async function suggestRecordingClips(recording) {
    const segments = Array.isArray(recording?.segments) ? recording.segments : [];
    const markers = Array.isArray(recording?.markers) ? recording.markers : [];
    const analysis = recording?.analysis || {};
    const dur = Math.max(
        10,
        Number(recording?.duration_sec) || segments.reduce((m, s) => Math.max(m, Number(s.end) || 0), 0)
    );

    const aiCfg = getSummaryConfig();
    if (aiCfg && segments.length > 0) {
        try {
            const transcriptLines = segments
                .slice(0, 120)
                .map(s => `[${fmtSec(s.start)}-${fmtSec(s.end || (Number(s.start) + 4))}] ${s.speaker || 'Speaker'}: ${s.text}`)
                .join('\n')
                .slice(0, 24000);

            const decisionLines = (analysis.decisions || [])
                .map(d => `- [${d.timestamp || '?'}] ${d.decision} (${d.owner || 'Team'})`)
                .join('\n');

            const markerLines = markers
                .map(m => `- [${m.timestamp_str || fmtSec(m.timestamp_sec)}] ${m.label}${m.note ? ` — ${m.note}` : ''}`)
                .join('\n');

            const systemPrompt = `You are a video/audio highlight editor for recorded Discord team calls.
Identify 2 to 4 of the most shareable, high-value highlight clips (key decisions, major insights, turning points, or bookmarked moments) from the call below.
Total recording duration is ${Math.round(dur)} seconds.
Return ONLY valid JSON (no markdown fences):
{"clips": [{"startSec": 12, "endSec": 28, "label": "Short clip title (max 6 words)", "reason": "Why this moment is worth sharing"}]}
Rules:
- startSec and endSec must be integers within [0, ${Math.round(dur)}] with endSec > startSec.
- Prefer non-overlapping ranges grounded strictly in the transcript timestamps provided.`;

            const userPrompt = `Call: ${recording.title || 'Voice Call'} (${Math.round(dur)}s)
${decisionLines ? `\nDecisions:\n${decisionLines}` : ''}
${markerLines ? `\nBookmarks:\n${markerLines}` : ''}

Transcript:
${transcriptLines}`;

            const headers = { 'Content-Type': 'application/json' };
            if (aiCfg.apiKey) headers.Authorization = `Bearer ${aiCfg.apiKey}`;
            if (aiCfg.provider === 'openrouter') {
                headers['HTTP-Referer'] = 'https://github.com/Rodaviva29/discord-calls';
                headers['X-Title'] = 'Discord Calls Bot';
            }

            const res = await fetch(`${aiCfg.baseUrl}/chat/completions`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model: aiCfg.model,
                    temperature: 0.2,
                    max_tokens: 700,
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userPrompt }
                    ]
                }),
                signal: AbortSignal.timeout(20000)
            });

            if (res.ok) {
                const payload = await res.json();
                const raw = (payload?.choices?.[0]?.message?.content || '').trim();
                const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
                const first = cleaned.indexOf('{');
                const last = cleaned.lastIndexOf('}');
                if (first !== -1 && last > first) {
                    const parsed = JSON.parse(cleaned.slice(first, last + 1));
                    const clips = normalizeClips(parsed?.clips, dur);
                    if (clips.length > 0) {
                        return {
                            clips,
                            mode: 'ai',
                            provider: `${aiCfg.displayName} (${aiCfg.model})`
                        };
                    }
                }
            }
        } catch (err) {
            console.warn('[ClipSuggester] AI clip suggestion failed, using smart heuristic fallback:', err.message);
        }
    }

    return {
        clips: buildHeuristicClips(recording, dur),
        mode: 'heuristic',
        provider: 'Smart highlights (decisions, bookmarks & key moments)'
    };
}

module.exports = {
    suggestRecordingClips,
    buildHeuristicClips
};
