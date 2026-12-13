const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function collectJsFiles(dir, results = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) collectJsFiles(full, results);
        else if (entry.isFile() && entry.name.endsWith('.js')) results.push(full);
    }
    return results;
}

function flattenKeys(obj, prefix = '') {
    const keys = [];
    for (const [k, v] of Object.entries(obj)) {
        const next = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            keys.push(...flattenKeys(v, next));
        } else {
            keys.push(next);
        }
    }
    return keys.sort();
}

// 1. Syntax check every JS file
const jsFiles = collectJsFiles(ROOT);
for (const file of jsFiles) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
console.log(`Syntax check passed (${jsFiles.length} JS files).`);

// 2. Verify locale key parity across en, pt, es
const { SUPPORTED_LOCALES, locales, t } = require('../src/utils/i18n');
const baseKeys = flattenKeys(locales.en);
for (const code of SUPPORTED_LOCALES) {
    assert(locales[code], `Missing locale file: ${code}`);
    const keys = flattenKeys(locales[code]);
    const missing = baseKeys.filter(k => !keys.includes(k));
    const extra = keys.filter(k => !baseKeys.includes(k));
    assert.strictEqual(missing.length, 0, `Locale "${code}" missing keys: ${missing.join(', ')}`);
    assert.strictEqual(extra.length, 0, `Locale "${code}" has extra keys: ${extra.join(', ')}`);
}
assert.strictEqual(t('en', 'common.error'), 'Error');
assert.strictEqual(t('pt', 'common.error'), 'Erro');
assert.strictEqual(t('es', 'common.error'), 'Error');
console.log(`Locale parity check passed (${SUPPORTED_LOCALES.join(', ')}, ${baseKeys.length} keys each).`);

// 3. Verify speaker-aware segment merging
const { mergeSpeakerSegments, formatTimestamp } = require('../src/utils/transcriber');
assert.strictEqual(formatTimestamp(65), '01:05');
assert.strictEqual(formatTimestamp(3661), '1:01:01');
const merged = mergeSpeakerSegments([
    { speaker: 'Bob', start: 12, end: 15, text: 'Sounds good.' },
    { speaker: 'Alice', start: 2, end: 5, text: 'Hey everyone,' },
    { speaker: 'Alice', start: 6, end: 9, text: 'let us start.' }
]);
assert.strictEqual(merged, '[00:02] Alice: Hey everyone, let us start.\n[00:12] Bob: Sounds good.');
console.log('Speaker-aware transcript merge check passed.');

// 4. Verify AI provider resolution & mix-and-match
const { getTranscriptionConfig, getSummaryConfig } = require('../src/utils/aiProvider');
const savedEnv = { ...process.env };
try {
    for (const k of [
        'AI_PROVIDER', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY',
        'OPENROUTER_API_KEY', 'OLLAMA_BASE_URL', 'TRANSCRIPTION_PROVIDER',
        'SUMMARY_PROVIDER', 'AI_BASE_URL', 'AI_API_KEY'
    ]) {
        delete process.env[k];
    }

    assert.strictEqual(getTranscriptionConfig(), null);
    assert.strictEqual(getSummaryConfig(), null);

    process.env.GROQ_API_KEY = 'test-groq-key';
    assert.strictEqual(getTranscriptionConfig().provider, 'groq');
    assert.strictEqual(getSummaryConfig().provider, 'groq');

    process.env.TRANSCRIPTION_PROVIDER = 'groq';
    process.env.SUMMARY_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    assert.strictEqual(getTranscriptionConfig().provider, 'groq');
    assert.strictEqual(getSummaryConfig().provider, 'gemini');
    assert.strictEqual(getSummaryConfig().model, 'gemini-2.5-flash');

    process.env.SUMMARY_PROVIDER = 'ollama';
    process.env.OLLAMA_BASE_URL = 'http://localhost:11434';
    assert.strictEqual(getSummaryConfig().provider, 'ollama');
    assert.strictEqual(getSummaryConfig().baseUrl, 'http://localhost:11434/v1');
} finally {
    process.env = savedEnv;
}
console.log('AI provider routing check passed.');

// 5. Verify storage folder sanitization & S3 SigV4 URL generation
const { sanitizeFolderName } = require('../src/utils/recordingStorage');
assert.strictEqual(sanitizeFolderName('staff-meetings'), 'staff-meetings');
assert.strictEqual(sanitizeFolderName('../../../etc/passwd'), path.join('etc', 'passwd'));
assert.strictEqual(sanitizeFolderName('   '), null);

const { buildS3Target, createPresignedGetUrl, resolveDownloadUrl } = require('../src/utils/s3Upload');
const mockS3Cfg = {
    bucket: 'my-bucket',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'secret-example-key',
    region: 'auto',
    endpoint: 'https://account123.r2.cloudflarestorage.com',
    forcePathStyle: true,
    prefix: 'recordings',
    publicUrl: '',
    presignedExpirySec: 3600
};
const pathTarget = buildS3Target(mockS3Cfg, 'recordings/guild1/rec_1/recording.mp3');
assert.strictEqual(pathTarget.url, 'https://account123.r2.cloudflarestorage.com/my-bucket/recordings/guild1/rec_1/recording.mp3');
const vhTarget = buildS3Target({ ...mockS3Cfg, endpoint: 'https://s3.us-east-1.amazonaws.com', forcePathStyle: false }, 'recordings/test.mp3');
assert.strictEqual(vhTarget.url, 'https://my-bucket.s3.us-east-1.amazonaws.com/recordings/test.mp3');
const presigned = createPresignedGetUrl(mockS3Cfg, 'recordings/test.mp3', new Date('2026-01-01T00:00:00Z'));
assert(presigned.includes('X-Amz-Algorithm=AWS4-HMAC-SHA256') && presigned.includes('X-Amz-Signature='));
const cdnUrl = resolveDownloadUrl({ ...mockS3Cfg, publicUrl: 'https://cdn.example.com' }, 'recordings/test.mp3');
assert.strictEqual(cdnUrl, 'https://cdn.example.com/recordings/test.mp3');
console.log('Recording storage & S3 SigV4 checks passed.');

// 6. Verify structured AI JSON parser & HTML report generator sections
const { parseAnalysisJson } = require('../src/utils/summarizer');
const { generateHtmlReport } = require('../src/utils/reportGenerator');

const parsedAnalysis = parseAnalysisJson(JSON.stringify({
    title: 'Weekly Product Sync',
    overview: 'Aligned on the v2.1 launch milestones.',
    topics: [{ name: 'Launch Plan', timeRange: '00:00 - 01:30', summary: 'Reviewed release checklist.', tag: 'Planning' }],
    decisions: [{ decision: 'Ship on Friday', owner: 'Alice', context: 'All checks green', timestamp: '01:10' }],
    actionItems: [{ task: 'Publish Docker image', owner: 'Bob', priority: 'High' }],
    openQuestions: [],
    speakerInsights: [{ speaker: 'Alice', role: 'Facilitator', summary: 'Led agenda and release scope.' }],
    emotions: {
        overallTone: 'Collaborative',
        sentimentScore: 84,
        breakdown: { positive: 70, neutral: 25, concerned: 5 },
        speakerTones: [{ speaker: 'Alice', tone: 'Enthusiastic', note: 'Upbeat about launch' }],
        keyMoments: [{ timestamp: '01:10', emotion: 'Agreement', description: 'Team aligned on Friday launch' }]
    }
}));
assert(parsedAnalysis && parsedAnalysis.title === 'Weekly Product Sync');

const html = generateHtmlReport({
    analysis: parsedAnalysis,
    segments: [
        { speaker: 'Alice', start: 2, end: 25, text: 'Let us review the launch plan.' },
        { speaker: 'Bob', start: 26, end: 52, text: 'Everything is passing in CI.' }
    ],
    transcript: '[00:02] Alice: Let us review the launch plan.\n[00:26] Bob: Everything is passing in CI.',
    participantNames: ['Alice', 'Bob'],
    durationStr: '0h 01m 30s',
    durationSec: 90,
    channelName: 'General',
    guildName: 'Test Guild',
    markers: [{ timestampSec: 70, timestampStr: '01:10', label: 'Launch date locked', markedBy: 'Alice' }],
    pauseCount: 1,
    providerName: 'Groq'
});

for (const expectedSection of [
    'Graph — Speaking activity',
    'Speaker timeline',
    'Speaker insights',
    'Topics',
    'Decisions',
    'Emotions &amp; tone',
    'Bookmarked timestamps',
    'Launch date locked',
    'Weekly Product Sync',
    'ascii-footer',
    'audioScrubber',
    'trEmpty',
    'data-playhead'
]) {
    assert(html.includes(expectedSection), `HTML report missing section: ${expectedSection}`);
}
console.log('HTML call intelligence report check passed.');

// 7. Verify all slash & context menu commands load cleanly with zero key collisions
const { getCommandKey } = require('../src/handlers/commandHandler');
const commandsDir = path.join(ROOT, 'src', 'commands');
const cmdFiles = fs.readdirSync(commandsDir).filter(f => f.endsWith('.js'));
const cmdKeys = new Set();
for (const f of cmdFiles) {
    const cmd = require(path.join(commandsDir, f));
    assert(cmd.data && typeof cmd.execute === 'function', `Invalid command module: ${f}`);
    const json = cmd.data.toJSON();
    assert(json.name, `Command missing name: ${f}`);
    const key = getCommandKey(json.type, json.name);
    assert(!cmdKeys.has(key), `Duplicate command key: ${key}`);
    cmdKeys.add(key);
}
console.log(`All command & context-menu modules loaded cleanly (${cmdKeys.size} total).`);

// 8. Verify PostgreSQL DB layer + Better Auth (Discord OAuth2) + Web Panel REST API
function createMockPgPool() {
    const state = {
        guilds: new Map(),
        office_triggers: new Map(), // guild_id -> Map(channel_id -> row)
        skeleton_templates: new Map(), // guild_id -> Set(template_id)
        pending_uploads: new Map(), // retry_id -> { guild_id, payload_json }
        recordings: new Map(), // id -> row
        recording_participants: [],
        recording_markers: [],
        voice_events: [],
        chat_sessions: new Map(),
        chat_messages: [],
        worker_bots: new Map(),
        api_keys: new Map(),
        nextMarkerId: 1,
        nextChatMsgId: 1
    };

    async function query(sql, params = []) {
        const s = sql.replace(/\s+/g, ' ').trim();
        if (s === 'BEGIN' || s === 'COMMIT' || s === 'ROLLBACK') {
            return { rows: [], rowCount: 0 };
        }
        if (s.startsWith('CREATE TABLE') || s.startsWith('CREATE INDEX')) {
            return { rows: [], rowCount: 0 };
        }
        if (s.startsWith('INSERT INTO guilds')) {
            const guildId = params[0];
            if (!state.guilds.has(guildId)) {
                state.guilds.set(guildId, {
                    guild_id: guildId,
                    name: null,
                    icon_url: null,
                    language: null,
                    recording_voice_channel_id: null,
                    recording_log_channel_id: null,
                    recording_thread_id: null,
                    storage_mode: 'catbox',
                    storage_folder: null,
                    office_name_format: null,
                    office_user_limit: null,
                    office_delete_delay_ms: null,
                    skeleton_min_available: null,
                    skeleton_max_per_template: null,
                    skeleton_delete_delay_ms: null,
                    rate_max_per_min: null,
                    rate_user_cooldown_ms: null,
                    rate_global_cooldown_ms: null,
                    antiabuse_blacklist_ms: null,
                    updated_at: Date.now()
                });
            }
            return { rows: [], rowCount: 1 };
        }
        if (s.startsWith('UPDATE guilds SET')) {
            const guildId = params[17];
            const g = state.guilds.get(guildId) || { guild_id: guildId };
            g.language = params[0];
            g.recording_voice_channel_id = params[1];
            g.recording_log_channel_id = params[2];
            g.recording_thread_id = params[3];
            g.storage_mode = params[4];
            g.storage_folder = params[5];
            if (params[6] != null) g.office_name_format = params[6];
            if (params[7] != null) g.office_user_limit = params[7];
            if (params[8] != null) g.office_delete_delay_ms = params[8];
            if (params[9] != null) g.skeleton_min_available = params[9];
            if (params[10] != null) g.skeleton_max_per_template = params[10];
            if (params[11] != null) g.skeleton_delete_delay_ms = params[11];
            if (params[12] != null) g.rate_max_per_min = params[12];
            if (params[13] != null) g.rate_user_cooldown_ms = params[13];
            if (params[14] != null) g.rate_global_cooldown_ms = params[14];
            if (params[15] != null) g.antiabuse_blacklist_ms = params[15];
            g.updated_at = params[16];
            if (params[18] != null) g.skeleton_name_format = params[18];
            state.guilds.set(guildId, g);
            return { rows: [], rowCount: 1 };
        }
        if (s === 'SELECT * FROM guilds WHERE guild_id = $1') {
            const g = state.guilds.get(params[0]);
            return { rows: g ? [g] : [], rowCount: g ? 1 : 0 };
        }
        if (s === 'SELECT guild_id FROM guilds ORDER BY guild_id ASC') {
            const rows = [...state.guilds.keys()].sort().map(guild_id => ({ guild_id }));
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('DELETE FROM office_triggers')) {
            state.office_triggers.delete(params[0]);
            return { rows: [], rowCount: 0 };
        }
        if (s.startsWith('INSERT INTO office_triggers')) {
            const [guildId, channelId, nameFormat] = params;
            if (!state.office_triggers.has(guildId)) state.office_triggers.set(guildId, new Map());
            state.office_triggers.get(guildId).set(channelId, { channel_id: channelId, name_format: nameFormat });
            return { rows: [], rowCount: 1 };
        }
        if (s.startsWith('SELECT channel_id, name_format FROM office_triggers')) {
            const m = state.office_triggers.get(params[0]);
            const rows = m ? [...m.values()] : [];
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('DELETE FROM skeleton_templates')) {
            state.skeleton_templates.delete(params[0]);
            return { rows: [], rowCount: 0 };
        }
        if (s.startsWith('INSERT INTO skeleton_templates')) {
            const [guildId, templateId] = params;
            if (!state.skeleton_templates.has(guildId)) state.skeleton_templates.set(guildId, new Set());
            state.skeleton_templates.get(guildId).add(templateId);
            return { rows: [], rowCount: 1 };
        }
        if (s.startsWith('SELECT template_id FROM skeleton_templates')) {
            const set = state.skeleton_templates.get(params[0]);
            const rows = set ? [...set].map(template_id => ({ template_id })) : [];
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('DELETE FROM pending_uploads')) {
            for (const [k, v] of state.pending_uploads) {
                if (v.guild_id === params[0]) state.pending_uploads.delete(k);
            }
            return { rows: [], rowCount: 0 };
        }
        if (s.startsWith('INSERT INTO pending_uploads')) {
            state.pending_uploads.set(params[0], { retry_id: params[0], guild_id: params[1], payload_json: JSON.parse(params[2]) });
            return { rows: [], rowCount: 1 };
        }
        if (s.startsWith('SELECT retry_id, payload_json FROM pending_uploads')) {
            const rows = [...state.pending_uploads.values()].filter(v => v.guild_id === params[0]);
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('INSERT INTO recordings')) {
            const row = {
                id: params[0], guild_id: params[1], channel_id: params[2], channel_name: params[3],
                title: params[4], overview: params[5], mode: params[6], recorded_at: params[7],
                duration_sec: params[8], duration_str: params[9], size_bytes: params[10], pause_count: params[11],
                storage_mode: params[12], audio_url: params[13], local_mp3_path: params[14], ai_provider: params[15],
                overall_tone: params[16], sentiment_score: params[17], sentiment_positive: params[18],
                sentiment_neutral: params[19], sentiment_concerned: params[20], participant_count: params[21],
                word_count: params[22], analysis_json: JSON.parse(params[23]), segments_json: JSON.parse(params[24]),
                transcript_text: params[25], created_at: params[26]
            };
            state.recordings.set(row.id, row);
            return { rows: [], rowCount: 1 };
        }
        if (s.startsWith('DELETE FROM recording_participants')) {
            state.recording_participants = state.recording_participants.filter(p => p.recording_id !== params[0]);
            return { rows: [], rowCount: 0 };
        }
        if (s.startsWith('INSERT INTO recording_participants')) {
            state.recording_participants.push({
                recording_id: params[0], user_id: params[1], display_name: params[2], talk_sec: params[3],
                share_pct: params[4], turns: params[5], words: params[6], wpm: params[7],
                role: params[8], tone: params[9], summary: params[10]
            });
            return { rows: [], rowCount: 1 };
        }
        if (s.startsWith('DELETE FROM recording_markers WHERE recording_id = $1')) {
            state.recording_markers = state.recording_markers.filter(m => m.recording_id !== params[0]);
            return { rows: [], rowCount: 0 };
        }
        if (s.startsWith('INSERT INTO recording_markers')) {
            const m = {
                id: state.nextMarkerId++, recording_id: params[0], timestamp_sec: params[1],
                timestamp_str: params[2], label: params[3], note: params[4] || '',
                pinned: Boolean(params[5]), marked_by: params[6],
                marked_by_id: params[7], created_at: params[8]
            };
            state.recording_markers.push(m);
            return { rows: [m], rowCount: 1 };
        }
        if (s.startsWith('UPDATE recording_markers SET')) {
            const recId = params[params.length - 1];
            const mId = Number(params[params.length - 2]);
            const m = state.recording_markers.find(x => x.id === mId && x.recording_id === recId);
            if (!m) return { rows: [], rowCount: 0 };
            const setClause = s.slice('UPDATE recording_markers SET '.length, s.indexOf(' WHERE '));
            for (const part of setClause.split(',')) {
                const [col, ph] = part.trim().split('=').map(x => x.trim());
                const idx = Number(ph.slice(1)) - 1;
                m[col] = params[idx];
            }
            return { rows: [m], rowCount: 1 };
        }
        if (s.startsWith('SELECT m.id, m.recording_id') && s.includes('r.title AS recording_title')) {
            let rows = state.recording_markers.map(m => {
                const rec = state.recordings.get(m.recording_id);
                return {
                    ...m,
                    guild_id: rec?.guild_id,
                    recording_title: rec?.title || 'Call',
                    channel_name: rec?.channel_name || 'Voice',
                    recorded_at: rec?.recorded_at || Date.now()
                };
            });
            if (s.includes('m.pinned = TRUE')) rows = rows.filter(r => r.pinned);
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('SELECT r.id, r.guild_id, r.title, r.channel_name, r.recorded_at')) {
            return { rows: [...state.recordings.values()], rowCount: state.recordings.size };
        }
        if (s.startsWith('SELECT p.recording_id, p.display_name, p.talk_sec')) {
            return { rows: state.recording_participants, rowCount: state.recording_participants.length };
        }
        if (s.startsWith('SELECT m.id, m.recording_id, m.timestamp_sec')) {
            return { rows: state.recording_markers, rowCount: state.recording_markers.length };
        }
        if (s.startsWith('SELECT * FROM recordings WHERE id = $1')) {
            const rec = state.recordings.get(params[0]);
            return { rows: rec ? [rec] : [], rowCount: rec ? 1 : 0 };
        }
        if (s.startsWith('SELECT id FROM recordings WHERE id = $1')) {
            const rec = state.recordings.get(params[0]);
            return { rows: rec ? [{ id: rec.id }] : [], rowCount: rec ? 1 : 0 };
        }
        if (s.startsWith('SELECT * FROM recording_participants')) {
            const rows = state.recording_participants.filter(p => p.recording_id === params[0]);
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('SELECT * FROM recording_markers')) {
            const rows = state.recording_markers.filter(m => m.recording_id === params[0]);
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('SELECT r.id, r.guild_id')) {
            const rows = [...state.recordings.values()].filter(r => !params[0] || typeof params[0] !== 'string' || r.guild_id === params[0]);
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('SELECT COUNT(*)::INTEGER AS cnt FROM recordings')) {
            const rows = [...state.recordings.values()].filter(r => !params[0] || typeof params[0] !== 'string' || r.guild_id === params[0]);
            return { rows: [{ cnt: rows.length }], rowCount: 1 };
        }
        if (s.startsWith('INSERT INTO voice_events')) {
            state.voice_events.push({
                id: state.voice_events.length + 1,
                guild_id: params[0],
                event_type: params[1],
                user_id: params[2],
                channel_id: params[3],
                meta_json: params[4] ? JSON.parse(params[4]) : null,
                created_at: params[5]
            });
            return { rows: [], rowCount: 1 };
        }
        if (s.startsWith('SELECT id, guild_id, event_type, user_id, channel_id, meta_json')) {
            const rows = [...state.voice_events].reverse();
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('SELECT COUNT(*)::INTEGER AS cnt FROM voice_events')) {
            return { rows: [{ cnt: state.voice_events.length }], rowCount: 1 };
        }
        if (s.includes('total_recordings')) {
            const recs = [...state.recordings.values()];
            return {
                rows: [{
                    total_recordings: recs.length,
                    total_duration_sec: recs.reduce((a, r) => a + r.duration_sec, 0),
                    total_words: recs.reduce((a, r) => a + r.word_count, 0),
                    avg_sentiment: recs.length ? recs.reduce((a, r) => a + r.sentiment_score, 0) / recs.length : 0,
                    total_size_bytes: recs.reduce((a, r) => a + r.size_bytes, 0)
                }],
                rowCount: 1
            };
        }
        if (s.startsWith('SELECT id, title, recorded_at')) {
            return { rows: [...state.recordings.values()], rowCount: state.recordings.size };
        }
        if (s.startsWith('SELECT event_type, created_at')) {
            return { rows: state.voice_events, rowCount: state.voice_events.length };
        }
        if (s.includes('FROM recording_participants p')) {
            const rows = state.recording_participants.map(p => ({
                display_name: p.display_name, calls: 1, total_talk_sec: p.talk_sec, total_words: p.words, avg_wpm: p.wpm
            }));
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('INSERT INTO chat_sessions')) {
            const row = {
                id: params[0],
                guild_id: params[1],
                recording_id: params[2],
                title: params[3],
                created_at: params[4],
                updated_at: params[4]
            };
            state.chat_sessions.set(row.id, row);
            return { rows: [row], rowCount: 1 };
        }
        if (s.startsWith('SELECT s.id, s.guild_id, s.recording_id, s.title')) {
            let rows = [...state.chat_sessions.values()];
            if (s.includes('s.guild_id = $1')) rows = rows.filter(r => r.guild_id === params[0]);
            rows.sort((a, b) => b.updated_at - a.updated_at);
            return {
                rows: rows.map(r => ({
                    ...r,
                    message_count: state.chat_messages.filter(m => m.session_id === r.id).length
                })),
                rowCount: rows.length
            };
        }
        if (s.startsWith('SELECT id, guild_id, recording_id, title, created_at, updated_at FROM chat_sessions')) {
            const row = state.chat_sessions.get(params[0]);
            return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        if (s.startsWith('UPDATE chat_sessions SET updated_at = $1 WHERE id = $2')) {
            const row = state.chat_sessions.get(params[1]);
            if (row) row.updated_at = params[0];
            return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        if (s.startsWith('UPDATE chat_sessions SET')) {
            const id = params[params.length - 1];
            const row = state.chat_sessions.get(id);
            if (row) {
                let idx = 0;
                if (s.includes('title = $')) row.title = params[idx++];
                if (s.includes('recording_id = $')) row.recording_id = params[idx++];
                row.updated_at = params[idx++];
            }
            return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
        }
        if (s.startsWith('DELETE FROM chat_sessions WHERE id = $1')) {
            const ok = state.chat_sessions.delete(params[0]);
            state.chat_messages = state.chat_messages.filter(m => m.session_id !== params[0]);
            return { rows: [], rowCount: ok ? 1 : 0 };
        }
        if (s.startsWith('INSERT INTO chat_messages')) {
            const row = {
                id: state.nextChatMsgId++,
                session_id: params[0],
                role: params[1],
                content: params[2],
                refusal: Boolean(params[3]),
                citations_json: JSON.parse(params[4] || '[]'),
                recordings_searched: Number(params[5]) || 0,
                provider: params[6] || '',
                created_at: params[7]
            };
            state.chat_messages.push(row);
            return { rows: [row], rowCount: 1 };
        }
        if (s.startsWith('SELECT id, session_id, role, content, refusal')) {
            const rows = state.chat_messages.filter(m => m.session_id === params[0]).sort((a, b) => a.id - b.id);
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('INSERT INTO worker_bots')) {
            const row = {
                id: params[0],
                label: params[1],
                bot_user_id: params[2],
                bot_tag: params[3],
                avatar_url: params[4],
                token_enc: params[5],
                auto_start: Boolean(params[6]),
                created_at: params[7]
            };
            state.worker_bots.set(row.id, row);
            return { rows: [row], rowCount: 1 };
        }
        if (s.startsWith('SELECT id, label, bot_user_id, bot_tag')) {
            const rows = [...state.worker_bots.values()].sort((a, b) => a.created_at - b.created_at);
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('UPDATE worker_bots SET')) {
            const row = state.worker_bots.get(params[3]);
            if (row) {
                if (params[0]) row.bot_user_id = params[0];
                if (params[1]) row.bot_tag = params[1];
                if (params[2]) row.avatar_url = params[2];
            }
            return { rows: [], rowCount: row ? 1 : 0 };
        }
        if (s.startsWith('DELETE FROM worker_bots WHERE id = $1')) {
            const ok = state.worker_bots.delete(params[0]);
            return { rows: [], rowCount: ok ? 1 : 0 };
        }
        if (s.startsWith('INSERT INTO api_keys')) {
            const row = {
                id: params[0], name: params[1], key_hash: params[2], key_prefix: params[3],
                guild_id: params[4], scopes: params[5], last_used_at: null, created_at: params[6]
            };
            state.api_keys.set(row.id, row);
            return { rows: [row], rowCount: 1 };
        }
        if (s.startsWith('SELECT id, name, key_prefix, guild_id, scopes, last_used_at, created_at FROM api_keys')) {
            const rows = [...state.api_keys.values()].sort((a, b) => b.created_at - a.created_at);
            return { rows, rowCount: rows.length };
        }
        if (s.startsWith('SELECT id, name, key_prefix, guild_id, scopes FROM api_keys WHERE key_hash = $1')) {
            const found = [...state.api_keys.values()].find(k => k.key_hash === params[0]);
            return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
        }
        if (s.startsWith('UPDATE api_keys SET last_used_at = $1 WHERE id = $2')) {
            const k = state.api_keys.get(params[1]);
            if (k) k.last_used_at = params[0];
            return { rows: [], rowCount: k ? 1 : 0 };
        }
        if (s.startsWith('DELETE FROM api_keys WHERE id = $1')) {
            const ok = state.api_keys.delete(params[0]);
            return { rows: [], rowCount: ok ? 1 : 0 };
        }
        if (s.startsWith('SELECT "accountId" FROM "account"')) {
            return { rows: [], rowCount: 0 };
        }
        if (s.includes('current_schemas')) {
            return { rows: [{ schemas: ['public'] }], rowCount: 1 };
        }
        if (s.includes('pg_catalog.pg_attribute')) {
            const schemaCols = {
                user: ['id', 'name', 'email', 'emailVerified', 'image', 'createdAt', 'updatedAt'],
                session: ['id', 'expiresAt', 'token', 'createdAt', 'updatedAt', 'ipAddress', 'userAgent', 'userId'],
                account: ['id', 'accountId', 'providerId', 'userId', 'accessToken', 'refreshToken', 'idToken', 'accessTokenExpiresAt', 'refreshTokenExpiresAt', 'scope', 'password', 'createdAt', 'updatedAt'],
                verification: ['id', 'identifier', 'value', 'expiresAt', 'createdAt', 'updatedAt']
            };
            const rows = [];
            for (const [table, cols] of Object.entries(schemaCols)) {
                for (const column of cols) {
                    rows.push({
                        schema: 'public',
                        table,
                        isView: false,
                        isForeign: false,
                        column,
                        dataType: 'text',
                        isNullable: true,
                        hasDefaultValue: false,
                        isAutoIncrementing: false
                    });
                }
            }
            return { rows, rowCount: rows.length };
        }
        // Better Auth internal verification inserts during OAuth state creation
        if (s.toLowerCase().includes('verification')) {
            return { rows: [{ id: 'ver_1', identifier: params[0], value: params[1], expiresAt: new Date(Date.now() + 600000) }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
    }

    return {
        query,
        async connect() {
            return { query, release() {} };
        },
        async end() {}
    };
}

async function runDbAndWebTests() {
    process.env.WEB_PANEL_API_KEY = 'ci-test-api-key';
    process.env.WEB_PANEL_AUTH = '';
    process.env.BETTER_AUTH_SECRET = 'ci-test-better-auth-secret-32-chars-minimum!';
    process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';
    process.env.DISCORD_CLIENT_ID = '123456789012345678';
    process.env.DISCORD_CLIENT_SECRET = 'discord-client-secret-for-ci';
    process.env.WEB_PANEL_ADMIN_IDS = '999999999999999999';

    const db = require('../src/db/database');
    const auth = require('../src/web/auth');
    db.setPoolForTests(createMockPgPool());

    // Test async PostgreSQL guild config save/load (including legacy triggerChannelId migration)
    await db.saveGuildConfig('guild_1', {
        language: 'pt',
        offices: { triggerChannelId: 'ch_trigger_1' },
        skeletons: [{ templateId: 'ch_skel_1' }],
        recordingStorage: { mode: 'local', folder: 'team-calls' },
        settings: { officeUserLimit: 8, rateMaxPerMin: 15 }
    });
    const loadedCfg = await db.loadGuildConfig('guild_1');
    assert.strictEqual(loadedCfg.language, 'pt');
    assert.strictEqual(loadedCfg.offices.triggers[0].channelId, 'ch_trigger_1');
    assert.strictEqual(loadedCfg.settings.officeUserLimit, 8);

    // Test async PostgreSQL recording + speaker metrics + markers + telemetry + analytics
    await db.saveRecording({
        id: 'rec_ci_1',
        guildId: 'guild_1',
        channelId: 'vc_1',
        channelName: 'Staff Sync',
        title: 'CI Launch Sync',
        overview: 'Verified PostgreSQL database and Better Auth web panel.',
        durationSec: 120,
        durationStr: '0h 02m 00s',
        sizeBytes: 102400,
        pauseCount: 1,
        storageMode: 'local',
        aiProvider: 'Groq',
        analysis: parsedAnalysis,
        segments: [
            { speaker: 'Alice', start: 2, end: 25, text: 'Let us review the launch plan.' },
            { speaker: 'Bob', start: 26, end: 52, text: 'Everything is passing in CI.' }
        ],
        transcript: '[00:02] Alice: Let us review the launch plan.',
        speakerMetrics: [
            { speaker: 'Alice', talkSec: 23, sharePct: 47, turns: 1, words: 6, wpm: 16 },
            { speaker: 'Bob', talkSec: 26, sharePct: 53, turns: 1, words: 5, wpm: 12 }
        ],
        markers: [{ timestampSec: 70, timestampStr: '01:10', label: 'Launch date locked', markedBy: 'Alice' }]
    });
    db.logVoiceEvent('guild_1', 'office_created', { userId: 'u1', channelId: 'c1' });

    const analytics = await db.getAnalytics({ guildId: 'guild_1', days: 14 });
    assert.strictEqual(analytics.summary.totalRecordings, 1);
    assert.strictEqual(analytics.summary.officesCreated, 1);
    assert.strictEqual(analytics.topSpeakers.length, 2);

    // Test Better Auth RBAC guild filtering
    const { PermissionFlagsBits } = require('discord.js');
    const mockGuildCache = new Map([
        ['guild_1', {
            id: 'guild_1',
            ownerId: 'owner_1',
            members: {
                cache: new Map([
                    ['admin_user', { permissions: { has: (p) => p === PermissionFlagsBits.Administrator } }],
                    ['regular_user', { permissions: { has: () => false } }]
                ]),
                fetch: async () => null
            }
        }]
    ]);
    const mockClientForRbac = { guilds: { cache: mockGuildCache } };
    assert.deepStrictEqual(
        await auth.getAccessibleGuildIds(mockClientForRbac, { authenticated: true, discordUserId: 'admin_user', isSuperAdmin: false }),
        ['guild_1']
    );
    assert.deepStrictEqual(
        await auth.getAccessibleGuildIds(mockClientForRbac, { authenticated: true, discordUserId: 'regular_user', isSuperAdmin: false }),
        []
    );
    assert.strictEqual(
        await auth.getAccessibleGuildIds(mockClientForRbac, { authenticated: true, discordUserId: '999999999999999999', isSuperAdmin: true }),
        null
    );

    // Boot Web Panel HTTP server with Better Auth + Multi-Bot Orchestrator initialized
    const MultiBotOrchestrator = require('../src/managers/MultiBotOrchestrator');
    const mockWebClient = {
        user: { id: 'bot_0', tag: 'PrimaryBot#0001', displayAvatarURL: () => null },
        guilds: {
            cache: new Map([[
                'guild_1',
                {
                    id: 'guild_1',
                    name: 'CI Guild',
                    channels: {
                        cache: new Map([
                            ['vc_1', { id: 'vc_1', name: 'Room A', members: { size: 2 } }],
                            ['vc_2', { id: 'vc_2', name: 'Room B', members: { size: 3 } }]
                        ])
                    }
                }
            ]])
        },
        guildState: new Map(),
        getGuildState: () => ({ settings: {} })
    };
    mockWebClient.orchestrator = new MultiBotOrchestrator(mockWebClient, { simulationMode: true });

    const { startWebServer } = require('../src/web/server');
    const server = await startWebServer(mockWebClient, { port: 0, host: '127.0.0.1', skipAuthMigrations: true });
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    process.env.BETTER_AUTH_URL = base;
    await auth.initAuth({ skipMigrations: true, forceReinit: true });

    try {
        // Static SPA serves 200 and includes Better Auth Discord button
        const homeRes = await fetch(`${base}/`);
        assert.strictEqual(homeRes.status, 200);
        const homeHtml = await homeRes.text();
        assert(homeHtml.includes('Continue with Discord'));

        // Public /api/auth/me reports unauthenticated + discordConfigured
        const meUnauth = await fetch(`${base}/api/auth/me`).then(r => r.json());
        assert.strictEqual(meUnauth.authenticated, false);
        assert.strictEqual(meUnauth.discordConfigured, true);

        // Better Auth Discord OAuth2 sign-in endpoint generates real Discord authorization URL
        const socialRes = await fetch(`${base}/api/auth/sign-in/social`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: base },
            body: JSON.stringify({ provider: 'discord', callbackURL: `${base}/` })
        });
        assert.strictEqual(socialRes.status, 200);
        const socialJson = await socialRes.json();
        assert(socialJson.url && socialJson.url.startsWith('https://discord.com/api/oauth2/authorize'), `Unexpected OAuth URL: ${socialJson.url}`);

        // Protected endpoint rejects without auth
        const unauthRes = await fetch(`${base}/api/recordings`);
        assert.strictEqual(unauthRes.status, 401);

        // Authenticated requests via Bearer API key work cleanly
        const authHeaders = { Authorization: 'Bearer ci-test-api-key' };

        const meAuth = await fetch(`${base}/api/auth/me`, { headers: authHeaders }).then(r => r.json());
        assert.strictEqual(meAuth.authenticated, true);
        assert.strictEqual(meAuth.isSuperAdmin, true);

        const recsRes = await fetch(`${base}/api/recordings?guildId=guild_1`, { headers: authHeaders });
        assert.strictEqual(recsRes.status, 200);
        const recsJson = await recsRes.json();
        assert.strictEqual(recsJson.total, 1);
        assert.strictEqual(recsJson.items[0].id, 'rec_ci_1');

        const detailRes = await fetch(`${base}/api/recordings/rec_ci_1`, { headers: authHeaders });
        assert.strictEqual(detailRes.status, 200);
        const detailJson = await detailRes.json();
        assert.strictEqual(detailJson.markers.length, 1);

        // Add marker with note + pin to Dashboard via Web API
        const addMRes = await fetch(`${base}/api/recordings/rec_ci_1/markers`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ timestampSec: 95, label: 'Web Panel bookmark', note: 'Follow up with infra team', pinned: true })
        });
        assert.strictEqual(addMRes.status, 201);
        const createdMarker = await addMRes.json();
        assert.strictEqual(createdMarker.note, 'Follow up with infra team');
        assert.strictEqual(createdMarker.pinned, true);

        // Update marker note via PATCH
        const patchMRes = await fetch(`${base}/api/recordings/rec_ci_1/markers/${createdMarker.id}`, {
            method: 'PATCH',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ note: 'Updated bookmark note' })
        });
        assert.strictEqual(patchMRes.status, 200);
        const patchedMarker = await patchMRes.json();
        assert.strictEqual(patchedMarker.note, 'Updated bookmark note');

        // Saved bookmarks endpoint returns pinned bookmark
        const bmRes = await fetch(`${base}/api/bookmarks?pinned=true`, { headers: authHeaders });
        assert.strictEqual(bmRes.status, 200);
        const bmJson = await bmRes.json();
        assert(bmJson.items.some(b => b.id === createdMarker.id && b.note === 'Updated bookmark note'));

        // Call Knowledge Graph endpoint returns connected entities
        const kgRes = await fetch(`${base}/api/knowledge-graph`, { headers: authHeaders });
        assert.strictEqual(kgRes.status, 200);
        const kgJson = await kgRes.json();
        assert(kgJson.nodes.length >= 4 && kgJson.edges.length >= 3);

        // Recording Editor excerpt clip export (Markdown + JSON)
        const clipMdRes = await fetch(`${base}/api/recordings/rec_ci_1/clip`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ranges: [{ start: 0, end: 40 }], format: 'md', includeTranscript: true, includeBookmarks: true })
        });
        assert.strictEqual(clipMdRes.status, 200);
        assert((await clipMdRes.text()).includes('Let us review the launch plan.'));

        // Verify local Jiggicons vendor bundle and logo serve 200
        const jiggRes = await fetch(`${base}/vendor/jiggicons/auto.js`);
        assert.strictEqual(jiggRes.status, 200);
        assert((await jiggRes.text()).includes('register'));
        const logoRes = await fetch(`${base}/logo.png`);
        assert.strictEqual(logoRes.status, 200);
        assert((await logoRes.arrayBuffer()).byteLength > 100);

        // Export HTML via Web API
        const exportRes = await fetch(`${base}/api/recordings/rec_ci_1/export?format=html`, { headers: authHeaders });
        assert.strictEqual(exportRes.status, 200);
        assert((await exportRes.text()).includes('Web Panel bookmark'));

        // Update guild config via Web API (including skeleton numbering format)
        const putCfgRes = await fetch(`${base}/api/guilds/guild_1/config`, {
            method: 'PUT',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ language: 'es', settings: { skeletonMaxPerTemplate: 12, skeletonNameFormat: '{baseName} {roman}' } })
        });
        assert.strictEqual(putCfgRes.status, 200);
        await putCfgRes.json();
        const updatedCfg = await db.loadGuildConfig('guild_1');
        assert.strictEqual(updatedCfg.language, 'es');
        assert.strictEqual(updatedCfg.settings.skeletonMaxPerTemplate, 12);
        assert.strictEqual(updatedCfg.settings.skeletonNameFormat, '{baseName} {roman}');

        // Audit logs & rate limits endpoint returns logged events
        const logsRes = await fetch(`${base}/api/logs?guildId=guild_1`, { headers: authHeaders });
        assert.strictEqual(logsRes.status, 200);
        const logsJson = await logsRes.json();
        assert(logsJson.items.length >= 1, 'Expected audit log entries');
        assert(logsJson.items.some(e => e.event_type === 'config_updated'));

        // Verify grounded Call-Audio Chat Q&A endpoint (answers from recordings, strictly refuses off-topic)
        const qaOkRes = await fetch(`${base}/api/chat/ask`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ guildId: 'guild_1', question: 'What did Sofia say about the launch plan?' })
        });
        const qaOkText = await qaOkRes.text();
        assert.strictEqual(qaOkRes.status, 200, `Expected 200 from /api/chat/ask, got ${qaOkRes.status}: ${qaOkText}`);
        const qaOkJson = JSON.parse(qaOkText);
        assert.strictEqual(qaOkJson.answered, true);
        assert.strictEqual(qaOkJson.groundedOnlyRefusal, false);
        assert(qaOkJson.sessionId, 'Expected auto-created chat sessionId');
        assert(qaOkJson.citations.length >= 1, 'Expected citations from recorded call');
        assert(qaOkJson.answer.toLowerCase().includes('launch'));

        // Verify multi-session chat history endpoints
        const sessListRes = await fetch(`${base}/api/chat/sessions?guildId=guild_1`, { headers: authHeaders });
        assert.strictEqual(sessListRes.status, 200);
        const sessListJson = await sessListRes.json();
        assert(sessListJson.items.some(s => s.id === qaOkJson.sessionId && s.message_count >= 2));

        const sessDetailRes = await fetch(`${base}/api/chat/sessions/${encodeURIComponent(qaOkJson.sessionId)}`, { headers: authHeaders });
        assert.strictEqual(sessDetailRes.status, 200);
        const sessDetail = await sessDetailRes.json();
        assert.strictEqual(sessDetail.messages.length, 2);

        const qaRefuseRes = await fetch(`${base}/api/chat/ask`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ guildId: 'guild_1', sessionId: qaOkJson.sessionId, question: 'What is the capital of France?' })
        });
        assert.strictEqual(qaRefuseRes.status, 200);
        const qaRefuseJson = await qaRefuseRes.json();
        assert.strictEqual(qaRefuseJson.answered, false);
        assert.strictEqual(qaRefuseJson.groundedOnlyRefusal, true);
        assert.strictEqual(qaRefuseJson.citations.length, 0);

        // Verify Multi-Bot Orchestration fleet (spawn 2 workers + record 2 rooms simultaneously in same guild)
        const w1Res = await fetch(`${base}/api/fleet/workers`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ label: 'Worker Alpha' })
        });
        assert.strictEqual(w1Res.status, 201);
        const w1 = await w1Res.json();
        const w2Res = await fetch(`${base}/api/fleet/workers`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ label: 'Worker Beta' })
        });
        assert.strictEqual(w2Res.status, 201);
        const w2 = await w2Res.json();

        const recA = await fetch(`${base}/api/fleet/record/start`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ guildId: 'guild_1', channelId: 'vc_1', workerId: w1.id })
        });
        assert.strictEqual(recA.status, 200);
        await recA.json();
        const recB = await fetch(`${base}/api/fleet/record/start`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ guildId: 'guild_1', channelId: 'vc_2', workerId: w2.id })
        });
        assert.strictEqual(recB.status, 200);
        await recB.json();

        const fleetRes = await fetch(`${base}/api/fleet?guildId=guild_1`, { headers: authHeaders });
        assert.strictEqual(fleetRes.status, 200);
        const fleetJson = await fleetRes.json();
        assert.strictEqual(fleetJson.summary.activeRecordings, 2, 'Expected 2 simultaneous recordings in same guild');

        const stopA = await fetch(`${base}/api/fleet/record/control`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ guildId: 'guild_1', workerId: w1.id, action: 'stop' })
        });
        assert.strictEqual(stopA.status, 200);
        await stopA.json();

        // Verify External Developer REST API (/api/v1/* + OpenAPI + DB API Keys)
        const openapiRes = await fetch(`${base}/api/v1/openapi.json`);
        assert.strictEqual(openapiRes.status, 200);
        const openapiJson = await openapiRes.json();
        assert.strictEqual(openapiJson.openapi, '3.1.0');

        const genKeyRes = await fetch(`${base}/api/keys`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'CI External Reader', guildId: 'guild_1' })
        });
        assert.strictEqual(genKeyRes.status, 201);
        const genKey = await genKeyRes.json();
        assert(genKey.rawKey.startsWith('dc_live_'));

        const v1RecsRes = await fetch(`${base}/api/v1/recordings?limit=10`, {
            headers: { 'x-api-key': genKey.rawKey }
        });
        assert.strictEqual(v1RecsRes.status, 200);
        const v1Recs = await v1RecsRes.json();
        assert(v1Recs.items.length >= 1, 'Expected /api/v1/recordings to work with DB API key');

        const v1AskRes = await fetch(`${base}/api/v1/ask`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${genKey.rawKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ question: 'What did Sofia say about the launch plan?' })
        });
        assert.strictEqual(v1AskRes.status, 200);
        const v1Ask = await v1AskRes.json();
        assert.strictEqual(v1Ask.answered, true);

        // Verify AI Agent answers sentiment/emotion queries & Knowledge Graph filters by recordingIds
        const emoAskRes = await fetch(`${base}/api/chat/ask`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: JSON.stringify({ guildId: 'guild_1', question: 'What was the sentiment and tone of the call?' })
        });
        assert.strictEqual(emoAskRes.status, 200);
        const emoAsk = await emoAskRes.json();
        assert.strictEqual(emoAsk.answered, true);
        assert(emoAsk.answer.toLowerCase().includes('sentiment') || emoAsk.answer.toLowerCase().includes('tone') || emoAsk.answer.includes('/100'));

        const kgFilteredRes = await fetch(`${base}/api/knowledge-graph?guildId=guild_1&recordingIds=rec_ci_1`, { headers: authHeaders });
        assert.strictEqual(kgFilteredRes.status, 200);
        const kgFiltered = await kgFilteredRes.json();
        assert.strictEqual(kgFiltered.stats.calls, 1);

        // Verify skeleton numbering format helpers (digits, zero-padded, roman)
        const ChannelManager = require('../src/managers/ChannelManager');
        const cm = new ChannelManager({ getGuildState: () => ({ settings: { skeletonNameFormat: '{baseName} {roman}' } }) });
        assert.strictEqual(cm.formatSkeletonName('g1', 'Lobby', 4), 'Lobby IV');
        const cm2 = new ChannelManager({ getGuildState: () => ({ settings: { skeletonNameFormat: '{baseName} {number:02}' } }) });
        assert.strictEqual(cm2.formatSkeletonName('g1', 'Lobby', 3), 'Lobby 03');

        // Verify Audit Log recordings category includes audio transcription & Ask calls events
        assert(db.AUDIT_CATEGORIES.recordings.includes('audio_transcribed'));
        assert(db.AUDIT_CATEGORIES.recordings.includes('audio_transcribe_failed'));
        assert(db.AUDIT_CATEGORIES.recordings.includes('call_qa_asked'));

        // Verify Voyage AI embedding + rerank provider routing & cosine similarity + history-aware follow-up query
        const aiProvider = require('../src/utils/aiProvider');
        const embeddings = require('../src/utils/embeddings');
        const callQa = require('../src/utils/callQa');
        const prevVoyage = process.env.VOYAGE_API_KEY;
        const prevEmbProv = process.env.EMBEDDING_PROVIDER;
        try {
            process.env.VOYAGE_API_KEY = 'pa-test-voyage-key';
            delete process.env.EMBEDDING_PROVIDER;
            const embCfg = aiProvider.getEmbeddingConfig();
            const rrCfg = aiProvider.getRerankConfig();
            assert.strictEqual(embCfg.provider, 'voyage');
            assert.strictEqual(embCfg.model, 'voyage-3.5-lite');
            assert.strictEqual(embCfg.supportsInputType, true);
            assert.strictEqual(rrCfg.provider, 'voyage');
            assert.strictEqual(rrCfg.model, 'rerank-2-lite');
        } finally {
            if (prevVoyage === undefined) delete process.env.VOYAGE_API_KEY;
            else process.env.VOYAGE_API_KEY = prevVoyage;
            if (prevEmbProv === undefined) delete process.env.EMBEDDING_PROVIDER;
            else process.env.EMBEDDING_PROVIDER = prevEmbProv;
        }
        assert(Math.abs(embeddings.cosineSimilarity([1, 0, 0], [1, 0, 0]) - 1) < 1e-6);
        assert(Math.abs(embeddings.cosineSimilarity([1, 0, 0], [0, 1, 0])) < 1e-6);
        const followUpQ = callQa.buildRetrievalQuery('E o que ela respondeu a isso?', [
            { role: 'user', content: 'What did Sofia decide about Cloudflare R2?' },
            { role: 'assistant', content: 'Sofia approved Cloudflare R2.' }
        ]);
        assert(followUpQ.includes('Cloudflare R2'), 'Expected follow-up query to inherit recent topic context');

        // Verify open rerank/embedding providers (Cohere, Jina, Custom) beyond Voyage AI
        const prevCohere = process.env.COHERE_API_KEY;
        const prevRerankProv = process.env.RERANK_PROVIDER;
        try {
            delete process.env.VOYAGE_API_KEY;
            delete process.env.EMBEDDING_PROVIDER;
            delete process.env.RERANK_PROVIDER;
            process.env.COHERE_API_KEY = 'cohere-test-key';
            const cohereEmb = aiProvider.getEmbeddingConfig();
            const cohereRr = aiProvider.getRerankConfig();
            assert.strictEqual(cohereEmb.provider, 'cohere');
            assert.strictEqual(cohereRr.provider, 'cohere');
            assert.strictEqual(cohereRr.model, 'rerank-v3.5');
        } finally {
            if (prevCohere === undefined) delete process.env.COHERE_API_KEY;
            else process.env.COHERE_API_KEY = prevCohere;
            if (prevRerankProv === undefined) delete process.env.RERANK_PROVIDER;
            else process.env.RERANK_PROVIDER = prevRerankProv;
        }

        // Verify Recording Editor auto-clip suggestion endpoint & Knowledge Graph topic clustering
        const clipSugRes = await fetch(`${base}/api/recordings/rec_ci_1/suggest-clips`, {
            method: 'POST',
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            body: '{}'
        });
        assert.strictEqual(clipSugRes.status, 200);
        const clipSug = await clipSugRes.json();
        assert(Array.isArray(clipSug.clips) && clipSug.clips.length >= 1, 'Expected at least 1 suggested clip');

        const { clusterKnowledgeGraph } = require('../src/utils/knowledgeCluster');
        const clustered = await clusterKnowledgeGraph({
            nodes: [
                { id: 'call:1', type: 'call', label: 'Call 1', calls: [{ id: '1' }] },
                { id: 'call:2', type: 'call', label: 'Call 2', calls: [{ id: '2' }] },
                { id: 'topic:postgres schema', type: 'topic', label: 'Postgres Schema', weight: 2, calls: [{ id: '1' }] },
                { id: 'topic:postgresql schema design', type: 'topic', label: 'PostgreSQL Schema Design', weight: 2, calls: [{ id: '2' }] }
            ],
            edges: [
                { source: 'call:1', target: 'topic:postgres schema', relation: 'discussed' },
                { source: 'call:2', target: 'topic:postgresql schema design', relation: 'discussed' }
            ],
            stats: { calls: 2, topics: 2 }
        });
        assert.strictEqual(clustered.stats.topics, 1, 'Expected near-duplicate topics to merge cleanly');
        assert.strictEqual(clustered.stats.mergedTopics, 1);
    } finally {
        server.closeAllConnections?.();
        await new Promise(resolve => server.close(resolve));
        auth.resetAuthForTests();
        await db.closePool();
    }

    console.log('PostgreSQL, Better Auth (Discord OAuth2), RBAC & Web Panel API checks passed.');
    console.log('\nALL CHECKS PASSED!');
}

runDbAndWebTests().catch(err => {
    console.error('Integration test failed:', err);
    process.exit(1);
});
