const { statSync, readFileSync, mkdirSync, rmSync, readdirSync } = require('fs');
const { join, basename } = require('path');
const { spawn } = require('child_process');
const { getTranscriptionConfig } = require('./aiProvider');

const WHISPER_LIMIT_BYTES = 24 * 1024 * 1024; // 24 MB safety margin under 25 MB limit
const GEMINI_LIMIT_BYTES = 18 * 1024 * 1024;  // 18 MB safety margin for inline audio
const CHUNK_DURATION_SEC = 10 * 60;           // 10 minutes per chunk

/**
 * Format seconds into MM:SS or H:MM:SS
 */
function formatTimestamp(seconds) {
    const total = Math.max(0, Math.floor(seconds));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) {
        return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Split an MP3 into ~10-minute chunks using ffmpeg
 */
async function splitMp3(mp3Path, outDir) {
    const ffmpegPath = require('ffmpeg-static');
    return new Promise((resolve, reject) => {
        const pattern = join(outDir, 'chunk_%03d.mp3');
        const args = [
            '-i', mp3Path,
            '-f', 'segment',
            '-segment_time', String(CHUNK_DURATION_SEC),
            '-c', 'copy',
            '-y',
            pattern
        ];

        const ff = spawn(ffmpegPath, args);
        ff.stderr.on('data', () => {});
        ff.on('close', (code) => {
            if (code !== 0) return reject(new Error(`ffmpeg split exited with code ${code}`));
            const chunks = readdirSync(outDir)
                .filter(f => f.startsWith('chunk_') && f.endsWith('.mp3'))
                .sort()
                .map(f => join(outDir, f));
            resolve(chunks);
        });
        ff.on('error', reject);
    });
}

async function transcribeWithWhisper(cfg, filePath, wantTimestamps = false) {
    const fileBuffer = readFileSync(filePath);
    const blob = new Blob([fileBuffer], { type: 'audio/mpeg' });

    const buildForm = (responseFormat) => {
        const form = new FormData();
        form.append('file', blob, basename(filePath));
        form.append('model', cfg.model);
        form.append('response_format', responseFormat);

        const lang = process.env.TRANSCRIPTION_LANGUAGE?.trim();
        if (lang) form.append('language', lang);

        return form;
    };

    const headers = {};
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

    const desiredFormat = wantTimestamps ? 'verbose_json' : 'json';
    let response = await fetch(`${cfg.baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers,
        body: buildForm(desiredFormat)
    });

    if (!response.ok && wantTimestamps && response.status === 400) {
        response = await fetch(`${cfg.baseUrl}/audio/transcriptions`, {
            method: 'POST',
            headers,
            body: buildForm('json')
        });
    }

    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`${cfg.displayName} transcription failed (${response.status}): ${body.slice(0, 200)}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
        const text = (await response.text()).trim();
        return { text, segments: [] };
    }

    const data = await response.json();
    const rawSegments = Array.isArray(data.segments) ? data.segments : [];
    const segments = rawSegments
        .filter(seg => {
            const cleaned = (seg.text || '').trim();
            if (!cleaned) return false;
            if (typeof seg.no_speech_prob === 'number' && seg.no_speech_prob > 0.85) return false;
            return true;
        })
        .map(seg => ({
            start: Number(seg.start) || 0,
            end: Math.max(Number(seg.end) || 0, (Number(seg.start) || 0) + 0.5),
            text: seg.text.trim()
        }));

    return {
        text: (data.text || '').trim(),
        segments
    };
}

async function transcribeWithGemini(cfg, filePath, wantTimestamps = false) {
    const fileBase64 = readFileSync(filePath).toString('base64');
    const langHint = process.env.TRANSCRIPTION_LANGUAGE?.trim();

    const prompt = wantTimestamps
        ? `Transcribe all speech in this audio verbatim${langHint ? ` (language: ${langHint})` : ''}. Return ONLY a JSON array of objects with keys "start" (number, seconds), "end" (number, seconds), and "text" (string). Omit silent sections. If there is no speech, return [].`
        : `Transcribe all speech in this audio verbatim${langHint ? ` (language: ${langHint})` : ''}. Return only the spoken transcript text with no commentary. If there is no speech, return an empty string.`;

    const url = `${cfg.nativeBaseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{
                parts: [
                    { text: prompt },
                    { inline_data: { mime_type: 'audio/mp3', data: fileBase64 } }
                ]
            }],
            generationConfig: {
                temperature: 0,
                ...(wantTimestamps ? { responseMimeType: 'application/json' } : {})
            }
        })
    });

    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`Gemini transcription failed (${response.status}): ${body.slice(0, 200)}`);
    }

    const data = await response.json();
    const output = data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('').trim() || '';

    if (wantTimestamps && output) {
        try {
            const parsed = JSON.parse(output);
            if (Array.isArray(parsed)) {
                const segments = parsed
                    .filter(s => s && typeof s.text === 'string' && s.text.trim())
                    .map(s => {
                        const start = Number(s.start) || 0;
                        const end = Math.max(Number(s.end) || start + 2, start + 0.5);
                        return { start, end, text: s.text.trim() };
                    });
                return { text: segments.map(s => s.text).join(' '), segments };
            }
        } catch {}
    }

    return { text: output, segments: [] };
}

async function transcribeSingleFile(cfg, mp3Path, wantTimestamps = false) {
    const limit = cfg.mode === 'gemini' ? GEMINI_LIMIT_BYTES : WHISPER_LIMIT_BYTES;
    const fileSize = statSync(mp3Path).size;

    const invoke = (p) => (
        cfg.mode === 'gemini'
            ? transcribeWithGemini(cfg, p, wantTimestamps)
            : transcribeWithWhisper(cfg, p, wantTimestamps)
    );

    if (fileSize <= limit) {
        return await invoke(mp3Path);
    }

    const chunkDir = mp3Path.replace(/\.mp3$/i, '_chunks');
    mkdirSync(chunkDir, { recursive: true });

    try {
        const chunks = await splitMp3(mp3Path, chunkDir);
        const allText = [];
        const allSegments = [];

        for (let i = 0; i < chunks.length; i++) {
            const offsetSec = i * CHUNK_DURATION_SEC;
            const res = await invoke(chunks[i]);
            if (res.text) allText.push(res.text);
            for (const seg of res.segments) {
                allSegments.push({
                    start: seg.start + offsetSec,
                    end: seg.end + offsetSec,
                    text: seg.text
                });
            }
        }

        return { text: allText.join('\n\n'), segments: allSegments };
    } finally {
        try { rmSync(chunkDir, { recursive: true, force: true }); } catch {}
    }
}

/**
 * Merge timestamped speaker entries into a clean sorted array of speaker turns.
 * @param {Array<{ speaker: string, start: number, end: number, text: string }>} entries
 * @returns {Array<{ speaker: string, start: number, end: number, text: string }>}
 */
function mergeSpeakerSegmentsRaw(entries) {
    const sorted = [...entries]
        .filter(e => e.text && e.text.trim())
        .sort((a, b) => a.start - b.start);

    const merged = [];
    for (const item of sorted) {
        const prev = merged[merged.length - 1];
        if (prev && prev.speaker === item.speaker && (item.start - prev.end) <= 3) {
            prev.text = `${prev.text} ${item.text.trim()}`;
            prev.end = Math.max(prev.end, item.end || item.start);
        } else {
            merged.push({
                speaker: item.speaker,
                start: item.start,
                end: Math.max(item.end || item.start, item.start + 0.5),
                text: item.text.trim()
            });
        }
    }
    return merged;
}

/**
 * Format merged speaker segments into chronological readable dialogue lines.
 */
function mergeSpeakerSegments(entries) {
    return mergeSpeakerSegmentsRaw(entries)
        .map(line => `[${formatTimestamp(line.start)}] ${line.speaker}: ${line.text}`)
        .join('\n');
}

/**
 * Transcribe a recording, producing both formatted text and structured speaker segments.
 */
async function transcribeRecording({ mixedMp3Path, speakerTracks = [] }) {
    const cfg = getTranscriptionConfig();
    if (!cfg) {
        throw new Error('No AI transcription provider configured.');
    }

    if (speakerTracks.length > 0) {
        const allEntries = [];
        const fallbackBlocks = [];

        for (const track of speakerTracks) {
            try {
                const res = await transcribeSingleFile(cfg, track.mp3Path, true);
                if (res.segments.length > 0) {
                    for (const seg of res.segments) {
                        allEntries.push({
                            speaker: track.displayName,
                            start: seg.start,
                            end: seg.end,
                            text: seg.text
                        });
                    }
                } else if (res.text) {
                    fallbackBlocks.push({
                        speaker: track.displayName,
                        start: 0,
                        end: 1,
                        text: res.text
                    });
                }
            } catch (err) {
                console.error(`[AI] Error transcribing track for ${track.displayName}:`, err.message);
            }
        }

        if (allEntries.length > 0) {
            const segments = mergeSpeakerSegmentsRaw(allEntries);
            const text = segments
                .map(line => `[${formatTimestamp(line.start)}] ${line.speaker}: ${line.text}`)
                .join('\n');
            return { text, segments, speakerAware: true, providerName: cfg.displayName };
        }

        if (fallbackBlocks.length > 0) {
            const text = fallbackBlocks.map(b => `${b.speaker}: ${b.text}`).join('\n\n');
            return { text, segments: fallbackBlocks, speakerAware: true, providerName: cfg.displayName };
        }
    }

    // Fallback: transcribe mixed MP3 directly (requesting timestamps when possible)
    const res = await transcribeSingleFile(cfg, mixedMp3Path, true);
    const segments = res.segments.map(s => ({
        speaker: 'Call Audio',
        start: s.start,
        end: s.end,
        text: s.text
    }));
    const text = res.text || segments.map(s => `[${formatTimestamp(s.start)}] ${s.text}`).join('\n');

    return {
        text,
        segments,
        speakerAware: false,
        providerName: cfg.displayName
    };
}

module.exports = {
    transcribeRecording,
    mergeSpeakerSegments,
    mergeSpeakerSegmentsRaw,
    formatTimestamp
};
