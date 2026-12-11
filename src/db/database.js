const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const config = require('../config/bot');

const DEFAULT_DB_PATH = path.join(__dirname, '..', '..', 'data', 'discord-calls.db');
const LEGACY_GUILDS_DIR = path.join(__dirname, '..', 'config', 'guilds');

let dbInstance = null;

function resolveDbPath() {
    const custom = process.env.DATABASE_PATH?.trim();
    if (custom === ':memory:') return ':memory:';
    const target = custom ? path.resolve(custom) : DEFAULT_DB_PATH;
    const dir = path.dirname(target);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return target;
}

function getDb() {
    if (dbInstance) return dbInstance;

    const dbPath = resolveDbPath();
    const db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
        db.exec('PRAGMA journal_mode = WAL;');
    }
    db.exec('PRAGMA foreign_keys = ON;');

    initSchema(db);
    dbInstance = db;

    // One-time import of legacy per-guild JSON configs if present
    if (dbPath !== ':memory:') {
        migrateLegacyJsonFiles(db);
    }

    return db;
}

function resetDbForTests() {
    if (dbInstance) {
        try { dbInstance.close(); } catch {}
        dbInstance = null;
    }
}

function initSchema(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS guilds (
            guild_id TEXT PRIMARY KEY,
            name TEXT,
            icon_url TEXT,
            language TEXT,
            recording_voice_channel_id TEXT,
            recording_log_channel_id TEXT,
            recording_thread_id TEXT,
            storage_mode TEXT NOT NULL DEFAULT 'catbox',
            storage_folder TEXT,
            office_name_format TEXT,
            office_user_limit INTEGER,
            office_delete_delay_ms INTEGER,
            skeleton_min_available INTEGER,
            skeleton_max_per_template INTEGER,
            skeleton_delete_delay_ms INTEGER,
            rate_max_per_min INTEGER,
            rate_user_cooldown_ms INTEGER,
            rate_global_cooldown_ms INTEGER,
            antiabuse_blacklist_ms INTEGER,
            updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
        );

        CREATE TABLE IF NOT EXISTS office_triggers (
            guild_id TEXT NOT NULL,
            channel_id TEXT NOT NULL,
            name_format TEXT,
            created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
            PRIMARY KEY (guild_id, channel_id),
            FOREIGN KEY (guild_id) REFERENCES guilds(guild_id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS skeleton_templates (
            guild_id TEXT NOT NULL,
            template_id TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
            PRIMARY KEY (guild_id, template_id),
            FOREIGN KEY (guild_id) REFERENCES guilds(guild_id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS pending_uploads (
            retry_id TEXT PRIMARY KEY,
            guild_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
            FOREIGN KEY (guild_id) REFERENCES guilds(guild_id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS recordings (
            id TEXT PRIMARY KEY,
            guild_id TEXT NOT NULL,
            channel_id TEXT,
            channel_name TEXT,
            title TEXT NOT NULL,
            overview TEXT,
            mode TEXT DEFAULT 'auto',
            recorded_at INTEGER NOT NULL,
            duration_sec INTEGER NOT NULL DEFAULT 0,
            duration_str TEXT NOT NULL DEFAULT '0h 00m 00s',
            size_bytes INTEGER NOT NULL DEFAULT 0,
            pause_count INTEGER NOT NULL DEFAULT 0,
            storage_mode TEXT DEFAULT 'catbox',
            audio_url TEXT,
            local_mp3_path TEXT,
            ai_provider TEXT,
            overall_tone TEXT DEFAULT 'Neutral',
            sentiment_score INTEGER DEFAULT 50,
            sentiment_positive INTEGER DEFAULT 34,
            sentiment_neutral INTEGER DEFAULT 56,
            sentiment_concerned INTEGER DEFAULT 10,
            participant_count INTEGER DEFAULT 0,
            word_count INTEGER DEFAULT 0,
            analysis_json TEXT,
            segments_json TEXT,
            transcript_text TEXT,
            created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
            FOREIGN KEY (guild_id) REFERENCES guilds(guild_id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_recordings_guild_date
            ON recordings(guild_id, recorded_at DESC);

        CREATE TABLE IF NOT EXISTS recording_participants (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            recording_id TEXT NOT NULL,
            user_id TEXT,
            display_name TEXT NOT NULL,
            talk_sec REAL NOT NULL DEFAULT 0,
            share_pct INTEGER NOT NULL DEFAULT 0,
            turns INTEGER NOT NULL DEFAULT 0,
            words INTEGER NOT NULL DEFAULT 0,
            wpm INTEGER NOT NULL DEFAULT 0,
            role TEXT,
            tone TEXT,
            summary TEXT,
            FOREIGN KEY (recording_id) REFERENCES recordings(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_rec_participants_rec
            ON recording_participants(recording_id);

        CREATE TABLE IF NOT EXISTS recording_markers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            recording_id TEXT NOT NULL,
            timestamp_sec INTEGER NOT NULL DEFAULT 0,
            timestamp_str TEXT NOT NULL DEFAULT '00:00',
            label TEXT NOT NULL,
            marked_by TEXT,
            marked_by_id TEXT,
            created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
            FOREIGN KEY (recording_id) REFERENCES recordings(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_rec_markers_rec
            ON recording_markers(recording_id);

        CREATE TABLE IF NOT EXISTS voice_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            guild_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            user_id TEXT,
            channel_id TEXT,
            meta_json TEXT,
            created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
        );

        CREATE INDEX IF NOT EXISTS idx_voice_events_guild_time
            ON voice_events(guild_id, created_at DESC);
    `);
}

function ensureGuildRow(guildId, meta = {}) {
    const db = getDb();
    db.prepare(`
        INSERT INTO guilds (guild_id, name, icon_url, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(guild_id) DO UPDATE SET
            name = COALESCE(excluded.name, guilds.name),
            icon_url = COALESCE(excluded.icon_url, guilds.icon_url),
            updated_at = excluded.updated_at
    `).run(guildId, meta.name || null, meta.iconUrl || null, Date.now());
}

function migrateLegacyJsonFiles(db) {
    if (!fs.existsSync(LEGACY_GUILDS_DIR)) return;
    let files = [];
    try {
        files = fs.readdirSync(LEGACY_GUILDS_DIR).filter(f => f.endsWith('.json'));
    } catch {
        return;
    }

    const existsStmt = db.prepare('SELECT 1 FROM guilds WHERE guild_id = ?');

    for (const file of files) {
        const guildId = file.replace(/\.json$/, '');
        if (existsStmt.get(guildId)) continue;

        try {
            const raw = JSON.parse(fs.readFileSync(path.join(LEGACY_GUILDS_DIR, file), 'utf8'));
            saveGuildConfig(guildId, raw);
            console.log(`[DB] Migrated legacy JSON config for guild ${guildId}`);
        } catch (err) {
            console.error(`[DB] Failed migrating ${file}:`, err.message);
        }
    }
}

function getGuildRow(guildId) {
    const db = getDb();
    return db.prepare('SELECT * FROM guilds WHERE guild_id = ?').get(guildId) || null;
}

/**
 * Load full guild settings (compatible with legacy DataStore schema + extended panel settings).
 */
function loadGuildConfig(guildId) {
    const db = getDb();
    const row = getGuildRow(guildId);

    const triggers = db.prepare(
        'SELECT channel_id, name_format FROM office_triggers WHERE guild_id = ? ORDER BY created_at ASC'
    ).all(guildId).map(r => ({
        channelId: r.channel_id,
        nameFormat: r.name_format || null
    }));

    const skeletons = db.prepare(
        'SELECT template_id FROM skeleton_templates WHERE guild_id = ? ORDER BY created_at ASC'
    ).all(guildId).map(r => ({
        templateId: r.template_id
    }));

    const pendingRows = db.prepare(
        'SELECT retry_id, payload_json FROM pending_uploads WHERE guild_id = ?'
    ).all(guildId);
    const pendingUploads = {};
    for (const p of pendingRows) {
        try { pendingUploads[p.retry_id] = JSON.parse(p.payload_json); } catch {}
    }

    const recording = row?.recording_voice_channel_id
        ? {
            voiceChannelId: row.recording_voice_channel_id,
            channelId: row.recording_log_channel_id || null,
            threadId: row.recording_thread_id || null
        }
        : null;

    return {
        language: row?.language || null,
        offices: { triggers },
        skeletons,
        recording,
        recordingStorage: {
            mode: row?.storage_mode || 'catbox',
            folder: row?.storage_folder || null
        },
        settings: {
            officeNameFormat: row?.office_name_format || config.offices.channelNameFormat,
            officeUserLimit: row?.office_user_limit ?? config.offices.userLimit,
            officeDeleteDelayMs: row?.office_delete_delay_ms ?? config.offices.deleteDelayMs,
            skeletonMinAvailable: row?.skeleton_min_available ?? config.skeleton.minAvailableChannels,
            skeletonMaxPerTemplate: row?.skeleton_max_per_template ?? config.skeleton.maxChannelsPerTemplate,
            skeletonDeleteDelayMs: row?.skeleton_delete_delay_ms ?? config.skeleton.deleteDelayMs,
            rateMaxPerMin: row?.rate_max_per_min ?? config.rateLimit.maxChannelCreationsPerMinute,
            rateUserCooldownMs: row?.rate_user_cooldown_ms ?? config.rateLimit.userCooldownMs,
            rateGlobalCooldownMs: row?.rate_global_cooldown_ms ?? config.rateLimit.globalCooldownMs,
            antiAbuseBlacklistMs: row?.antiabuse_blacklist_ms ?? config.antiAbuse.blacklistDurationMs
        },
        pendingUploads
    };
}

/**
 * Save full guild configuration atomically to SQLite.
 */
function saveGuildConfig(guildId, data) {
    const db = getDb();
    ensureGuildRow(guildId);

    const rec = data.recording || null;
    const storage = data.recordingStorage || { mode: 'catbox', folder: null };
    const s = data.settings || {};

    // Normalize legacy single triggerChannelId
    let triggers = Array.isArray(data.offices?.triggers) ? data.offices.triggers : [];
    if (triggers.length === 0 && data.offices?.triggerChannelId) {
        triggers = [{ channelId: data.offices.triggerChannelId, nameFormat: null }];
    }

    const skeletons = Array.isArray(data.skeletons) ? data.skeletons : [];
    const pendingUploads = data.pendingUploads && typeof data.pendingUploads === 'object'
        ? data.pendingUploads
        : {};

    db.exec('BEGIN');
    try {
        db.prepare(`
            UPDATE guilds SET
                language = ?,
                recording_voice_channel_id = ?,
                recording_log_channel_id = ?,
                recording_thread_id = ?,
                storage_mode = ?,
                storage_folder = ?,
                office_name_format = COALESCE(?, office_name_format),
                office_user_limit = COALESCE(?, office_user_limit),
                office_delete_delay_ms = COALESCE(?, office_delete_delay_ms),
                skeleton_min_available = COALESCE(?, skeleton_min_available),
                skeleton_max_per_template = COALESCE(?, skeleton_max_per_template),
                skeleton_delete_delay_ms = COALESCE(?, skeleton_delete_delay_ms),
                rate_max_per_min = COALESCE(?, rate_max_per_min),
                rate_user_cooldown_ms = COALESCE(?, rate_user_cooldown_ms),
                rate_global_cooldown_ms = COALESCE(?, rate_global_cooldown_ms),
                antiabuse_blacklist_ms = COALESCE(?, antiabuse_blacklist_ms),
                updated_at = ?
            WHERE guild_id = ?
        `).run(
            data.language || null,
            rec?.voiceChannelId || null,
            rec?.channelId || null,
            rec?.threadId || null,
            storage.mode || 'catbox',
            storage.folder || null,
            s.officeNameFormat ?? null,
            s.officeUserLimit ?? null,
            s.officeDeleteDelayMs ?? null,
            s.skeletonMinAvailable ?? null,
            s.skeletonMaxPerTemplate ?? null,
            s.skeletonDeleteDelayMs ?? null,
            s.rateMaxPerMin ?? null,
            s.rateUserCooldownMs ?? null,
            s.rateGlobalCooldownMs ?? null,
            s.antiAbuseBlacklistMs ?? null,
            Date.now(),
            guildId
        );

        db.prepare('DELETE FROM office_triggers WHERE guild_id = ?').run(guildId);
        const insTrigger = db.prepare(
            'INSERT OR REPLACE INTO office_triggers (guild_id, channel_id, name_format) VALUES (?, ?, ?)'
        );
        for (const tr of triggers) {
            if (tr?.channelId) insTrigger.run(guildId, tr.channelId, tr.nameFormat || null);
        }

        db.prepare('DELETE FROM skeleton_templates WHERE guild_id = ?').run(guildId);
        const insSkel = db.prepare(
            'INSERT OR REPLACE INTO skeleton_templates (guild_id, template_id) VALUES (?, ?)'
        );
        for (const sk of skeletons) {
            if (sk?.templateId) insSkel.run(guildId, sk.templateId);
        }

        db.prepare('DELETE FROM pending_uploads WHERE guild_id = ?').run(guildId);
        const insPending = db.prepare(
            'INSERT OR REPLACE INTO pending_uploads (retry_id, guild_id, payload_json) VALUES (?, ?, ?)'
        );
        for (const [retryId, entry] of Object.entries(pendingUploads)) {
            insPending.run(retryId, guildId, JSON.stringify(entry));
        }

        db.exec('COMMIT');
        return true;
    } catch (error) {
        db.exec('ROLLBACK');
        console.error(`[DB] Error saving config for guild ${guildId}:`, error);
        return false;
    }
}

function listGuildIds() {
    const db = getDb();
    return db.prepare('SELECT guild_id FROM guilds ORDER BY guild_id ASC').all().map(r => r.guild_id);
}

// ==================== RECORDINGS & ANALYTICS ====================

function saveRecording({
    id,
    guildId,
    channelId = null,
    channelName = 'Voice Channel',
    title = 'Voice Call Report',
    overview = '',
    mode = 'auto',
    recordedAt = Date.now(),
    durationSec = 0,
    durationStr = '0h 00m 00s',
    sizeBytes = 0,
    pauseCount = 0,
    storageMode = 'catbox',
    audioUrl = null,
    localMp3Path = null,
    aiProvider = null,
    analysis = null,
    segments = [],
    transcript = '',
    speakerMetrics = [],
    markers = []
}) {
    const db = getDb();
    ensureGuildRow(guildId);

    const emotions = analysis?.emotions || {};
    const breakdown = emotions.breakdown || { positive: 34, neutral: 56, concerned: 10 };
    const totalWords = speakerMetrics.reduce((acc, s) => acc + (s.words || 0), 0)
        || (transcript ? transcript.trim().split(/\s+/).filter(Boolean).length : 0);

    const insightMap = new Map();
    for (const item of analysis?.speakerInsights || []) {
        if (item?.speaker) insightMap.set(item.speaker.toLowerCase(), item);
    }
    const toneMap = new Map();
    for (const item of emotions.speakerTones || []) {
        if (item?.speaker) toneMap.set(item.speaker.toLowerCase(), item);
    }

    db.exec('BEGIN');
    try {
        db.prepare(`
            INSERT OR REPLACE INTO recordings (
                id, guild_id, channel_id, channel_name, title, overview, mode,
                recorded_at, duration_sec, duration_str, size_bytes, pause_count,
                storage_mode, audio_url, local_mp3_path, ai_provider,
                overall_tone, sentiment_score, sentiment_positive, sentiment_neutral, sentiment_concerned,
                participant_count, word_count, analysis_json, segments_json, transcript_text, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            id,
            guildId,
            channelId,
            channelName,
            title,
            overview,
            mode,
            recordedAt instanceof Date ? recordedAt.getTime() : Number(recordedAt) || Date.now(),
            Math.max(0, Math.round(durationSec)),
            durationStr,
            Math.max(0, Number(sizeBytes) || 0),
            Math.max(0, Number(pauseCount) || 0),
            storageMode,
            audioUrl,
            localMp3Path,
            aiProvider,
            emotions.overallTone || 'Neutral',
            Math.round(Number(emotions.sentimentScore) || 50),
            Math.round(Number(breakdown.positive) || 34),
            Math.round(Number(breakdown.neutral) || 56),
            Math.round(Number(breakdown.concerned) || 10),
            speakerMetrics.length,
            totalWords,
            JSON.stringify(analysis || {}),
            JSON.stringify(segments || []),
            transcript || '',
            Date.now()
        );

        db.prepare('DELETE FROM recording_participants WHERE recording_id = ?').run(id);
        const insSpeaker = db.prepare(`
            INSERT INTO recording_participants (
                recording_id, user_id, display_name, talk_sec, share_pct, turns, words, wpm, role, tone, summary
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const sp of speakerMetrics) {
            const ai = insightMap.get((sp.speaker || '').toLowerCase());
            const tn = toneMap.get((sp.speaker || '').toLowerCase());
            insSpeaker.run(
                id,
                sp.userId || null,
                sp.speaker || 'Unknown',
                Number(sp.talkSec) || 0,
                Number(sp.sharePct) || 0,
                Number(sp.turns) || 0,
                Number(sp.words) || 0,
                Number(sp.wpm) || 0,
                ai?.role || null,
                tn?.tone || null,
                ai?.summary || null
            );
        }

        db.prepare('DELETE FROM recording_markers WHERE recording_id = ?').run(id);
        const insMarker = db.prepare(`
            INSERT INTO recording_markers (
                recording_id, timestamp_sec, timestamp_str, label, marked_by, marked_by_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const m of markers) {
            insMarker.run(
                id,
                Number(m.timestampSec) || 0,
                m.timestampStr || '00:00',
                m.label || 'Important moment',
                m.markedBy || null,
                m.markedById || null,
                Number(m.createdAt) || Date.now()
            );
        }

        db.exec('COMMIT');
        return id;
    } catch (error) {
        db.exec('ROLLBACK');
        console.error('[DB] Error saving recording:', error);
        return null;
    }
}

function listRecordings({ guildId = null, search = '', limit = 50, offset = 0 } = {}) {
    const db = getDb();
    const where = [];
    const params = [];

    if (guildId) {
        where.push('r.guild_id = ?');
        params.push(guildId);
    }
    if (search && search.trim()) {
        const q = `%${search.trim()}%`;
        where.push('(r.title LIKE ? OR r.overview LIKE ? OR r.transcript_text LIKE ? OR r.channel_name LIKE ?)');
        params.push(q, q, q, q);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = db.prepare(`
        SELECT
            r.id, r.guild_id, r.channel_id, r.channel_name, r.title, r.overview, r.mode,
            r.recorded_at, r.duration_sec, r.duration_str, r.size_bytes, r.pause_count,
            r.storage_mode, r.audio_url, r.local_mp3_path, r.ai_provider,
            r.overall_tone, r.sentiment_score, r.sentiment_positive, r.sentiment_neutral, r.sentiment_concerned,
            r.participant_count, r.word_count,
            (SELECT COUNT(*) FROM recording_markers m WHERE m.recording_id = r.id) AS marker_count
        FROM recordings r
        ${whereSql}
        ORDER BY r.recorded_at DESC
        LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    const total = db.prepare(`SELECT COUNT(*) AS cnt FROM recordings r ${whereSql}`).get(...params)?.cnt || 0;
    return { items: rows, total };
}

function getRecordingById(id) {
    const db = getDb();
    const row = db.prepare('SELECT * FROM recordings WHERE id = ?').get(id);
    if (!row) return null;

    const participants = db.prepare(
        'SELECT * FROM recording_participants WHERE recording_id = ? ORDER BY talk_sec DESC'
    ).all(id);

    const markers = db.prepare(
        'SELECT * FROM recording_markers WHERE recording_id = ? ORDER BY timestamp_sec ASC'
    ).all(id);

    let analysis = {};
    let segments = [];
    try { analysis = JSON.parse(row.analysis_json || '{}'); } catch {}
    try { segments = JSON.parse(row.segments_json || '[]'); } catch {}

    return {
        ...row,
        analysis,
        segments,
        participants,
        markers
    };
}

function addRecordingMarker(recordingId, { timestampSec, timestampStr, label, markedBy = 'Web Panel', markedById = null }) {
    const db = getDb();
    const rec = db.prepare('SELECT id FROM recordings WHERE id = ?').get(recordingId);
    if (!rec) return null;

    const now = Date.now();
    const info = db.prepare(`
        INSERT INTO recording_markers (recording_id, timestamp_sec, timestamp_str, label, marked_by, marked_by_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(recordingId, Math.max(0, Math.round(timestampSec)), timestampStr, label.trim().slice(0, 200), markedBy, markedById, now);

    return {
        id: Number(info.lastInsertRowid),
        recording_id: recordingId,
        timestamp_sec: Math.max(0, Math.round(timestampSec)),
        timestamp_str: timestampStr,
        label: label.trim().slice(0, 200),
        marked_by: markedBy,
        created_at: now
    };
}

function deleteRecordingMarker(recordingId, markerId) {
    const db = getDb();
    const res = db.prepare('DELETE FROM recording_markers WHERE id = ? AND recording_id = ?').run(markerId, recordingId);
    return res.changes > 0;
}

function deleteRecording(id) {
    const db = getDb();
    const row = db.prepare('SELECT local_mp3_path FROM recordings WHERE id = ?').get(id);
    if (!row) return false;
    db.prepare('DELETE FROM recordings WHERE id = ?').run(id);
    return { deleted: true, localMp3Path: row.local_mp3_path || null };
}

function logVoiceEvent(guildId, eventType, { userId = null, channelId = null, meta = null } = {}) {
    try {
        const db = getDb();
        db.prepare(`
            INSERT INTO voice_events (guild_id, event_type, user_id, channel_id, meta_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(guildId, eventType, userId, channelId, meta ? JSON.stringify(meta) : null, Date.now());
    } catch {}
}

/**
 * Compute rich server/global analytics for the Web Panel dashboard.
 */
function getAnalytics({ guildId = null, days = 30 } = {}) {
    const db = getDb();
    const sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;
    const whereGuild = guildId ? 'WHERE guild_id = ?' : '';
    const guildParams = guildId ? [guildId] : [];

    const summary = db.prepare(`
        SELECT
            COUNT(*) AS total_recordings,
            COALESCE(SUM(duration_sec), 0) AS total_duration_sec,
            COALESCE(SUM(word_count), 0) AS total_words,
            COALESCE(AVG(sentiment_score), 0) AS avg_sentiment,
            COALESCE(SUM(size_bytes), 0) AS total_size_bytes
        FROM recordings
        ${whereGuild}
    `).get(...guildParams);

    const recentRecordings = db.prepare(`
        SELECT id, title, recorded_at, duration_sec, sentiment_score, overall_tone, participant_count
        FROM recordings
        ${guildId ? 'WHERE guild_id = ? AND recorded_at >= ?' : 'WHERE recorded_at >= ?'}
        ORDER BY recorded_at ASC
    `).all(...(guildId ? [guildId, sinceMs] : [sinceMs]));

    // Daily buckets for recordings & channel activity
    const dailyMap = new Map();
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000);
        const key = d.toISOString().slice(0, 10);
        dailyMap.set(key, { date: key, recordings: 0, durationMin: 0, offices: 0, skeletons: 0 });
    }

    for (const r of recentRecordings) {
        const key = new Date(r.recorded_at).toISOString().slice(0, 10);
        const bucket = dailyMap.get(key);
        if (bucket) {
            bucket.recordings += 1;
            bucket.durationMin += Math.round((r.duration_sec || 0) / 60);
        }
    }

    const recentEvents = db.prepare(`
        SELECT event_type, created_at
        FROM voice_events
        ${guildId ? 'WHERE guild_id = ? AND created_at >= ?' : 'WHERE created_at >= ?'}
    `).all(...(guildId ? [guildId, sinceMs] : [sinceMs]));

    let officesCreated = 0;
    let skeletonsCreated = 0;
    for (const ev of recentEvents) {
        const key = new Date(ev.created_at).toISOString().slice(0, 10);
        const bucket = dailyMap.get(key);
        if (ev.event_type === 'office_created') {
            officesCreated += 1;
            if (bucket) bucket.offices += 1;
        } else if (ev.event_type === 'skeleton_created') {
            skeletonsCreated += 1;
            if (bucket) bucket.skeletons += 1;
        }
    }

    // Speaker leaderboard across calls
    const topSpeakers = db.prepare(`
        SELECT
            p.display_name,
            COUNT(DISTINCT p.recording_id) AS calls,
            ROUND(SUM(p.talk_sec)) AS total_talk_sec,
            SUM(p.words) AS total_words,
            ROUND(AVG(CASE WHEN p.wpm > 0 THEN p.wpm END)) AS avg_wpm
        FROM recording_participants p
        INNER JOIN recordings r ON r.id = p.recording_id
        ${guildId ? 'WHERE r.guild_id = ?' : ''}
        GROUP BY LOWER(p.display_name)
        ORDER BY total_talk_sec DESC
        LIMIT 10
    `).all(...guildParams);

    const sentimentTrend = recentRecordings.slice(-20).map(r => ({
        id: r.id,
        title: r.title,
        date: new Date(r.recorded_at).toISOString().slice(0, 10),
        score: r.sentiment_score,
        tone: r.overall_tone
    }));

    return {
        summary: {
            totalRecordings: summary?.total_recordings || 0,
            totalDurationSec: summary?.total_duration_sec || 0,
            totalWords: summary?.total_words || 0,
            avgSentiment: Math.round(summary?.avg_sentiment || 0),
            totalSizeBytes: summary?.total_size_bytes || 0,
            officesCreated,
            skeletonsCreated
        },
        daily: [...dailyMap.values()],
        sentimentTrend,
        topSpeakers
    };
}

module.exports = {
    getDb,
    resetDbForTests,
    ensureGuildRow,
    loadGuildConfig,
    saveGuildConfig,
    listGuildIds,
    saveRecording,
    listRecordings,
    getRecordingById,
    addRecordingMarker,
    deleteRecordingMarker,
    deleteRecording,
    logVoiceEvent,
    getAnalytics
};
