const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const config = require('../config/bot');

const LEGACY_GUILDS_DIR = path.join(__dirname, '..', 'config', 'guilds');

let poolInstance = null;
let schemaInitialized = false;

function getPool() {
    if (poolInstance) return poolInstance;

    const connectionString = process.env.DATABASE_URL?.trim();
    if (!connectionString) {
        throw new Error('DATABASE_URL is not set. Configure a PostgreSQL connection string in .env.');
    }

    const useSsl = (process.env.DATABASE_SSL || '').toLowerCase() === 'true'
        || connectionString.includes('sslmode=require');

    poolInstance = new Pool({
        connectionString,
        ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
        max: Number.parseInt(process.env.PG_POOL_MAX || '10', 10) || 10
    });

    poolInstance.on('error', (err) => {
        console.error('[DB] Unexpected PostgreSQL pool error:', err.message);
    });

    return poolInstance;
}

function setPoolForTests(customPool) {
    poolInstance = customPool;
    schemaInitialized = true;
}

async function closePool() {
    if (poolInstance) {
        const p = poolInstance;
        poolInstance = null;
        schemaInitialized = false;
        if (typeof p.end === 'function') {
            await p.end().catch(() => {});
        }
    }
}

async function initDatabase() {
    const pool = getPool();
    if (schemaInitialized) return pool;

    await pool.query(`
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
            skeleton_name_format TEXT,
            rate_max_per_min INTEGER,
            rate_user_cooldown_ms INTEGER,
            rate_global_cooldown_ms INTEGER,
            antiabuse_blacklist_ms INTEGER,
            updated_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        ALTER TABLE guilds ADD COLUMN IF NOT EXISTS skeleton_name_format TEXT;

        CREATE TABLE IF NOT EXISTS office_triggers (
            guild_id TEXT NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
            channel_id TEXT NOT NULL,
            name_format TEXT,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
            PRIMARY KEY (guild_id, channel_id)
        );

        CREATE TABLE IF NOT EXISTS skeleton_templates (
            guild_id TEXT NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
            template_id TEXT NOT NULL,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
            PRIMARY KEY (guild_id, template_id)
        );

        CREATE TABLE IF NOT EXISTS pending_uploads (
            retry_id TEXT PRIMARY KEY,
            guild_id TEXT NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
            payload_json JSONB NOT NULL,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        CREATE TABLE IF NOT EXISTS recordings (
            id TEXT PRIMARY KEY,
            guild_id TEXT NOT NULL REFERENCES guilds(guild_id) ON DELETE CASCADE,
            channel_id TEXT,
            channel_name TEXT,
            title TEXT NOT NULL,
            overview TEXT,
            mode TEXT DEFAULT 'auto',
            recorded_at BIGINT NOT NULL,
            duration_sec INTEGER NOT NULL DEFAULT 0,
            duration_str TEXT NOT NULL DEFAULT '0h 00m 00s',
            size_bytes BIGINT NOT NULL DEFAULT 0,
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
            analysis_json JSONB,
            segments_json JSONB,
            transcript_text TEXT,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        CREATE INDEX IF NOT EXISTS idx_recordings_guild_date
            ON recordings(guild_id, recorded_at DESC);

        CREATE TABLE IF NOT EXISTS recording_participants (
            id SERIAL PRIMARY KEY,
            recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
            user_id TEXT,
            display_name TEXT NOT NULL,
            talk_sec DOUBLE PRECISION NOT NULL DEFAULT 0,
            share_pct INTEGER NOT NULL DEFAULT 0,
            turns INTEGER NOT NULL DEFAULT 0,
            words INTEGER NOT NULL DEFAULT 0,
            wpm INTEGER NOT NULL DEFAULT 0,
            role TEXT,
            tone TEXT,
            summary TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_rec_participants_rec
            ON recording_participants(recording_id);

        CREATE TABLE IF NOT EXISTS recording_markers (
            id SERIAL PRIMARY KEY,
            recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
            timestamp_sec INTEGER NOT NULL DEFAULT 0,
            timestamp_str TEXT NOT NULL DEFAULT '00:00',
            label TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            pinned BOOLEAN NOT NULL DEFAULT FALSE,
            marked_by TEXT,
            marked_by_id TEXT,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        ALTER TABLE recording_markers ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT '';
        ALTER TABLE recording_markers ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE;

        CREATE INDEX IF NOT EXISTS idx_rec_markers_rec
            ON recording_markers(recording_id);

        CREATE TABLE IF NOT EXISTS voice_events (
            id SERIAL PRIMARY KEY,
            guild_id TEXT NOT NULL,
            event_type TEXT NOT NULL,
            user_id TEXT,
            channel_id TEXT,
            meta_json JSONB,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        CREATE INDEX IF NOT EXISTS idx_voice_events_guild_time
            ON voice_events(guild_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS chat_sessions (
            id TEXT PRIMARY KEY,
            guild_id TEXT,
            recording_id TEXT,
            title TEXT NOT NULL,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
            updated_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        CREATE INDEX IF NOT EXISTS idx_chat_sessions_updated
            ON chat_sessions(updated_at DESC);

        CREATE TABLE IF NOT EXISTS chat_messages (
            id SERIAL PRIMARY KEY,
            session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            refusal BOOLEAN NOT NULL DEFAULT FALSE,
            citations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            recordings_searched INTEGER NOT NULL DEFAULT 0,
            provider TEXT,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        CREATE INDEX IF NOT EXISTS idx_chat_messages_session
            ON chat_messages(session_id, id ASC);

        CREATE TABLE IF NOT EXISTS worker_bots (
            id TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            bot_user_id TEXT,
            bot_tag TEXT,
            avatar_url TEXT,
            token_enc TEXT NOT NULL,
            auto_start BOOLEAN NOT NULL DEFAULT TRUE,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        CREATE TABLE IF NOT EXISTS api_keys (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            key_hash TEXT NOT NULL UNIQUE,
            key_prefix TEXT NOT NULL,
            guild_id TEXT,
            scopes TEXT NOT NULL DEFAULT 'read',
            last_used_at BIGINT,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT
        );

        CREATE TABLE IF NOT EXISTS recording_embeddings (
            chunk_key TEXT NOT NULL,
            recording_id TEXT NOT NULL REFERENCES recordings(id) ON DELETE CASCADE,
            model TEXT NOT NULL,
            vector_json JSONB NOT NULL,
            created_at BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT,
            PRIMARY KEY (chunk_key, model)
        );

        CREATE INDEX IF NOT EXISTS idx_rec_embeddings_rec_model
            ON recording_embeddings(recording_id, model);
    `);

    schemaInitialized = true;
    await migrateLegacyJsonFiles(pool);
    return pool;
}

async function ensureGuildRow(guildId, meta = {}) {
    const pool = getPool();
    await pool.query(
        `INSERT INTO guilds (guild_id, name, icon_url, updated_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (guild_id) DO UPDATE SET
            name = COALESCE(EXCLUDED.name, guilds.name),
            icon_url = COALESCE(EXCLUDED.icon_url, guilds.icon_url),
            updated_at = EXCLUDED.updated_at`,
        [guildId, meta.name || null, meta.iconUrl || null, Date.now()]
    );
}

async function migrateLegacyJsonFiles(pool) {
    if (!fs.existsSync(LEGACY_GUILDS_DIR)) return;
    let files = [];
    try {
        files = fs.readdirSync(LEGACY_GUILDS_DIR).filter(f => f.endsWith('.json'));
    } catch {
        return;
    }

    for (const file of files) {
        const guildId = file.replace(/\.json$/, '');
        try {
            const exists = await pool.query('SELECT 1 FROM guilds WHERE guild_id = $1', [guildId]);
            if (exists.rowCount > 0) continue;
            const raw = JSON.parse(fs.readFileSync(path.join(LEGACY_GUILDS_DIR, file), 'utf8'));
            await saveGuildConfig(guildId, raw);
            console.log(`[DB] Migrated legacy JSON config for guild ${guildId}`);
        } catch (err) {
            console.error(`[DB] Failed migrating ${file}:`, err.message);
        }
    }
}

async function loadGuildConfig(guildId) {
    const pool = getPool();
    const [guildRes, trigRes, skelRes, pendRes] = await Promise.all([
        pool.query('SELECT * FROM guilds WHERE guild_id = $1', [guildId]),
        pool.query('SELECT channel_id, name_format FROM office_triggers WHERE guild_id = $1 ORDER BY created_at ASC', [guildId]),
        pool.query('SELECT template_id FROM skeleton_templates WHERE guild_id = $1 ORDER BY created_at ASC', [guildId]),
        pool.query('SELECT retry_id, payload_json FROM pending_uploads WHERE guild_id = $1', [guildId])
    ]);

    const row = guildRes.rows[0] || null;
    const triggers = trigRes.rows.map(r => ({
        channelId: r.channel_id,
        nameFormat: r.name_format || null
    }));
    const skeletons = skelRes.rows.map(r => ({ templateId: r.template_id }));

    const pendingUploads = {};
    for (const p of pendRes.rows) {
        pendingUploads[p.retry_id] = typeof p.payload_json === 'string'
            ? JSON.parse(p.payload_json)
            : p.payload_json;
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
            skeletonNameFormat: row?.skeleton_name_format || config.skeleton.channelNameFormat,
            rateMaxPerMin: row?.rate_max_per_min ?? config.rateLimit.maxChannelCreationsPerMinute,
            rateUserCooldownMs: row?.rate_user_cooldown_ms ?? config.rateLimit.userCooldownMs,
            rateGlobalCooldownMs: row?.rate_global_cooldown_ms ?? config.rateLimit.globalCooldownMs,
            antiAbuseBlacklistMs: row?.antiabuse_blacklist_ms ?? config.antiAbuse.blacklistDurationMs
        },
        pendingUploads
    };
}

async function saveGuildConfig(guildId, data) {
    const pool = getPool();
    const client = await pool.connect();

    const rec = data.recording || null;
    const storage = data.recordingStorage || { mode: 'catbox', folder: null };
    const s = data.settings || {};

    let triggers = Array.isArray(data.offices?.triggers) ? data.offices.triggers : [];
    if (triggers.length === 0 && data.offices?.triggerChannelId) {
        triggers = [{ channelId: data.offices.triggerChannelId, nameFormat: null }];
    }

    const skeletons = Array.isArray(data.skeletons) ? data.skeletons : [];
    const pendingUploads = data.pendingUploads && typeof data.pendingUploads === 'object'
        ? data.pendingUploads
        : {};

    try {
        await client.query('BEGIN');

        await client.query(
            `INSERT INTO guilds (guild_id, updated_at) VALUES ($1, $2)
             ON CONFLICT (guild_id) DO NOTHING`,
            [guildId, Date.now()]
        );

        await client.query(
            `UPDATE guilds SET
                language = $1,
                recording_voice_channel_id = $2,
                recording_log_channel_id = $3,
                recording_thread_id = $4,
                storage_mode = $5,
                storage_folder = $6,
                office_name_format = COALESCE($7, office_name_format),
                office_user_limit = COALESCE($8, office_user_limit),
                office_delete_delay_ms = COALESCE($9, office_delete_delay_ms),
                skeleton_min_available = COALESCE($10, skeleton_min_available),
                skeleton_max_per_template = COALESCE($11, skeleton_max_per_template),
                skeleton_delete_delay_ms = COALESCE($12, skeleton_delete_delay_ms),
                rate_max_per_min = COALESCE($13, rate_max_per_min),
                rate_user_cooldown_ms = COALESCE($14, rate_user_cooldown_ms),
                rate_global_cooldown_ms = COALESCE($15, rate_global_cooldown_ms),
                antiabuse_blacklist_ms = COALESCE($16, antiabuse_blacklist_ms),
                updated_at = $17,
                skeleton_name_format = COALESCE($19, skeleton_name_format)
             WHERE guild_id = $18`,
            [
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
                guildId,
                s.skeletonNameFormat ?? null
            ]
        );

        await client.query('DELETE FROM office_triggers WHERE guild_id = $1', [guildId]);
        for (const tr of triggers) {
            if (tr?.channelId) {
                await client.query(
                    `INSERT INTO office_triggers (guild_id, channel_id, name_format, created_at)
                     VALUES ($1, $2, $3, $4)
                     ON CONFLICT (guild_id, channel_id) DO UPDATE SET name_format = EXCLUDED.name_format`,
                    [guildId, tr.channelId, tr.nameFormat || null, Date.now()]
                );
            }
        }

        await client.query('DELETE FROM skeleton_templates WHERE guild_id = $1', [guildId]);
        for (const sk of skeletons) {
            if (sk?.templateId) {
                await client.query(
                    `INSERT INTO skeleton_templates (guild_id, template_id, created_at)
                     VALUES ($1, $2, $3)
                     ON CONFLICT (guild_id, template_id) DO NOTHING`,
                    [guildId, sk.templateId, Date.now()]
                );
            }
        }

        await client.query('DELETE FROM pending_uploads WHERE guild_id = $1', [guildId]);
        for (const [retryId, entry] of Object.entries(pendingUploads)) {
            await client.query(
                `INSERT INTO pending_uploads (retry_id, guild_id, payload_json, created_at)
                 VALUES ($1, $2, $3::jsonb, $4)
                 ON CONFLICT (retry_id) DO UPDATE SET payload_json = EXCLUDED.payload_json`,
                [retryId, guildId, JSON.stringify(entry), Date.now()]
            );
        }

        await client.query('COMMIT');
        return true;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error(`[DB] Error saving config for guild ${guildId}:`, error);
        return false;
    } finally {
        client.release();
    }
}

async function listGuildIds() {
    const pool = getPool();
    const res = await pool.query('SELECT guild_id FROM guilds ORDER BY guild_id ASC');
    return res.rows.map(r => r.guild_id);
}

// ==================== BETTER AUTH DISCORD ACCOUNT LOOKUP ====================

/**
 * Resolve the Discord Snowflake ID for a Better Auth user from Better Auth's "account" table.
 */
async function getDiscordAccountIdByUserId(userId) {
    if (!userId) return null;
    try {
        const pool = getPool();
        const res = await pool.query(
            `SELECT "accountId" FROM "account" WHERE "userId" = $1 AND "providerId" = 'discord' LIMIT 1`,
            [userId]
        );
        return res.rows[0]?.accountId || null;
    } catch {
        return null;
    }
}

// ==================== RECORDINGS & ANALYTICS ====================

async function saveRecording({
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
    const pool = getPool();
    const client = await pool.connect();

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

    try {
        await client.query('BEGIN');
        await client.query(
            `INSERT INTO guilds (guild_id, updated_at) VALUES ($1, $2) ON CONFLICT (guild_id) DO NOTHING`,
            [guildId, Date.now()]
        );

        await client.query(
            `INSERT INTO recordings (
                id, guild_id, channel_id, channel_name, title, overview, mode,
                recorded_at, duration_sec, duration_str, size_bytes, pause_count,
                storage_mode, audio_url, local_mp3_path, ai_provider,
                overall_tone, sentiment_score, sentiment_positive, sentiment_neutral, sentiment_concerned,
                participant_count, word_count, analysis_json, segments_json, transcript_text, created_at
            ) VALUES (
                $1, $2, $3, $4, $5, $6, $7,
                $8, $9, $10, $11, $12,
                $13, $14, $15, $16,
                $17, $18, $19, $20, $21,
                $22, $23, $24::jsonb, $25::jsonb, $26, $27
            )
            ON CONFLICT (id) DO UPDATE SET
                title = EXCLUDED.title,
                overview = EXCLUDED.overview,
                duration_sec = EXCLUDED.duration_sec,
                duration_str = EXCLUDED.duration_str,
                size_bytes = EXCLUDED.size_bytes,
                audio_url = EXCLUDED.audio_url,
                local_mp3_path = EXCLUDED.local_mp3_path,
                overall_tone = EXCLUDED.overall_tone,
                sentiment_score = EXCLUDED.sentiment_score,
                analysis_json = EXCLUDED.analysis_json,
                segments_json = EXCLUDED.segments_json,
                transcript_text = EXCLUDED.transcript_text`,
            [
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
            ]
        );

        await client.query('DELETE FROM recording_participants WHERE recording_id = $1', [id]);
        for (const sp of speakerMetrics) {
            const ai = insightMap.get((sp.speaker || '').toLowerCase());
            const tn = toneMap.get((sp.speaker || '').toLowerCase());
            await client.query(
                `INSERT INTO recording_participants (
                    recording_id, user_id, display_name, talk_sec, share_pct, turns, words, wpm, role, tone, summary
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [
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
                ]
            );
        }

        await client.query('DELETE FROM recording_markers WHERE recording_id = $1', [id]);
        for (const m of markers) {
            await client.query(
                `INSERT INTO recording_markers (
                    recording_id, timestamp_sec, timestamp_str, label, note, pinned, marked_by, marked_by_id, created_at
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
                [
                    id,
                    Number(m.timestampSec) || 0,
                    m.timestampStr || '00:00',
                    m.label || 'Important moment',
                    String(m.note || '').slice(0, 1000),
                    Boolean(m.pinned),
                    m.markedBy || null,
                    m.markedById || null,
                    Number(m.createdAt) || Date.now()
                ]
            );
        }

        await client.query('COMMIT');
        return id;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('[DB] Error saving recording:', error);
        return null;
    } finally {
        client.release();
    }
}

async function listRecordings({
    guildIds = null,
    guildId = null,
    search = '',
    speaker = '',
    mode = '',
    tone = '',
    from = null,
    to = null,
    limit = 50,
    offset = 0
} = {}) {
    const pool = getPool();
    const where = [];
    const params = [];

    if (guildId) {
        params.push(guildId);
        where.push(`r.guild_id = $${params.length}`);
    } else if (Array.isArray(guildIds)) {
        if (guildIds.length === 0) return { items: [], total: 0 };
        params.push(guildIds);
        where.push(`r.guild_id = ANY($${params.length}::text[])`);
    }

    if (search && search.trim()) {
        params.push(`%${search.trim()}%`);
        const p = `$${params.length}`;
        where.push(`(r.title ILIKE ${p} OR r.overview ILIKE ${p} OR r.transcript_text ILIKE ${p} OR r.channel_name ILIKE ${p})`);
    }

    const toList = (val) => (Array.isArray(val) ? val : String(val || '').split(','))
        .map(s => String(s || '').trim())
        .filter(Boolean);

    const speakers = toList(speaker);
    if (speakers.length > 0) {
        const patterns = speakers.map(sp => `%${sp}%`);
        params.push(patterns);
        const p = `$${params.length}::text[]`;
        where.push(`(EXISTS (SELECT 1 FROM recording_participants p2 WHERE p2.recording_id = r.id AND p2.display_name ILIKE ANY(${p})) OR r.transcript_text ILIKE ANY(${p}))`);
    }

    const modes = toList(mode).map(m => m.toLowerCase());
    if (modes.length > 0) {
        params.push(modes);
        where.push(`LOWER(r.mode) = ANY($${params.length}::text[])`);
    }

    const tones = toList(tone).map(t => `%${t}%`);
    if (tones.length > 0) {
        params.push(tones);
        where.push(`r.overall_tone ILIKE ANY($${params.length}::text[])`);
    }

    if (from && Number.isFinite(Number(from))) {
        params.push(Number(from));
        where.push(`r.recorded_at >= $${params.length}`);
    }

    if (to && Number.isFinite(Number(to))) {
        params.push(Number(to));
        where.push(`r.recorded_at <= $${params.length}`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;

    const queryTerm = (search || '').trim();
    const queryLower = queryTerm.toLowerCase();

    const [itemsRes, countRes] = await Promise.all([
        pool.query(
            `SELECT
                r.id, r.guild_id, r.channel_id, r.channel_name, r.title, r.overview, r.mode,
                r.recorded_at::BIGINT AS recorded_at, r.duration_sec, r.duration_str,
                r.size_bytes::BIGINT AS size_bytes, r.pause_count,
                r.storage_mode, r.audio_url, r.local_mp3_path, r.ai_provider,
                r.overall_tone, r.sentiment_score, r.sentiment_positive, r.sentiment_neutral, r.sentiment_concerned,
                r.participant_count, r.word_count,
                ${queryTerm ? 'r.segments_json, r.transcript_text,' : ''}
                (SELECT COUNT(*)::INTEGER FROM recording_markers m WHERE m.recording_id = r.id) AS marker_count
             FROM recordings r
             ${whereSql}
             ORDER BY r.recorded_at DESC
             LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
            [...params, limit, offset]
        ),
        pool.query(`SELECT COUNT(*)::INTEGER AS cnt FROM recordings r ${whereSql}`, params)
    ]);

    const items = itemsRes.rows.map(r => {
        const matchedSnippets = [];
        if (queryLower) {
            const segs = typeof r.segments_json === 'string'
                ? JSON.parse(r.segments_json || '[]')
                : (Array.isArray(r.segments_json) ? r.segments_json : []);
            for (const seg of segs) {
                const txt = String(seg.text || '');
                if (txt.toLowerCase().includes(queryLower) || String(seg.speaker || '').toLowerCase().includes(queryLower)) {
                    matchedSnippets.push({
                        start: Math.max(0, Math.floor(Number(seg.start) || 0)),
                        speaker: seg.speaker || 'Speaker',
                        text: txt.slice(0, 180)
                    });
                    if (matchedSnippets.length >= 3) break;
                }
            }
            if (matchedSnippets.length === 0 && r.transcript_text) {
                for (const line of String(r.transcript_text).split('\n')) {
                    if (line.toLowerCase().includes(queryLower)) {
                        matchedSnippets.push({ start: 0, speaker: '', text: line.trim().slice(0, 180) });
                        if (matchedSnippets.length >= 3) break;
                    }
                }
            }
        }
        const { segments_json: _s, transcript_text: _t, ...rest } = r;
        return {
            ...rest,
            recorded_at: Number(r.recorded_at),
            size_bytes: Number(r.size_bytes),
            matchedSnippets
        };
    });

    return { items, total: countRes.rows[0]?.cnt || 0 };
}

async function getRecordingById(id) {
    const pool = getPool();
    const recRes = await pool.query('SELECT * FROM recordings WHERE id = $1', [id]);
    const row = recRes.rows[0];
    if (!row) return null;

    const [partRes, markRes] = await Promise.all([
        pool.query('SELECT * FROM recording_participants WHERE recording_id = $1 ORDER BY talk_sec DESC', [id]),
        pool.query('SELECT * FROM recording_markers WHERE recording_id = $1 ORDER BY timestamp_sec ASC', [id])
    ]);

    const analysis = typeof row.analysis_json === 'string'
        ? JSON.parse(row.analysis_json || '{}')
        : (row.analysis_json || {});
    const segments = typeof row.segments_json === 'string'
        ? JSON.parse(row.segments_json || '[]')
        : (row.segments_json || []);

    return {
        ...row,
        recorded_at: Number(row.recorded_at),
        size_bytes: Number(row.size_bytes),
        created_at: Number(row.created_at),
        analysis,
        segments,
        participants: partRes.rows,
        markers: markRes.rows.map(m => ({ ...m, created_at: Number(m.created_at) }))
    };
}

async function addRecordingMarker(recordingId, { timestampSec, timestampStr, label, note = '', pinned = false, markedBy = 'Web Panel', markedById = null }) {
    const pool = getPool();
    const exists = await pool.query('SELECT id FROM recordings WHERE id = $1', [recordingId]);
    if (exists.rowCount === 0) return null;

    const now = Date.now();
    const res = await pool.query(
        `INSERT INTO recording_markers (recording_id, timestamp_sec, timestamp_str, label, note, pinned, marked_by, marked_by_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING *`,
        [
            recordingId,
            Math.max(0, Math.round(timestampSec)),
            timestampStr,
            label.trim().slice(0, 200),
            String(note || '').trim().slice(0, 1000),
            Boolean(pinned),
            markedBy,
            markedById,
            now
        ]
    );

    const row = res.rows[0];
    return row ? { ...row, note: row.note || '', pinned: Boolean(row.pinned), created_at: Number(row.created_at) } : null;
}

async function updateRecordingMarker(recordingId, markerId, patch = {}) {
    const pool = getPool();
    const sets = [];
    const params = [];

    if (patch.label !== undefined) {
        params.push(String(patch.label).trim().slice(0, 200) || 'Important moment');
        sets.push(`label = $${params.length}`);
    }
    if (patch.note !== undefined) {
        params.push(String(patch.note || '').trim().slice(0, 1000));
        sets.push(`note = $${params.length}`);
    }
    if (patch.pinned !== undefined) {
        params.push(Boolean(patch.pinned));
        sets.push(`pinned = $${params.length}`);
    }
    if (patch.timestampSec !== undefined && patch.timestampStr !== undefined) {
        params.push(Math.max(0, Math.round(Number(patch.timestampSec) || 0)));
        sets.push(`timestamp_sec = $${params.length}`);
        params.push(String(patch.timestampStr));
        sets.push(`timestamp_str = $${params.length}`);
    }

    if (sets.length === 0) return null;

    params.push(markerId, recordingId);
    const res = await pool.query(
        `UPDATE recording_markers SET ${sets.join(', ')}
         WHERE id = $${params.length - 1} AND recording_id = $${params.length}
         RETURNING *`,
        params
    );
    const row = res.rows[0];
    return row ? { ...row, note: row.note || '', pinned: Boolean(row.pinned), created_at: Number(row.created_at) } : null;
}

async function deleteRecordingMarker(recordingId, markerId) {
    const pool = getPool();
    const res = await pool.query(
        'DELETE FROM recording_markers WHERE id = $1 AND recording_id = $2',
        [markerId, recordingId]
    );
    return res.rowCount > 0;
}

async function listBookmarks({ guildIds = null, guildId = null, recordingId = null, pinnedOnly = false, search = '', limit = 100 } = {}) {
    const pool = getPool();
    const where = [];
    const params = [];

    if (guildId) {
        params.push(guildId);
        where.push(`r.guild_id = $${params.length}`);
    } else if (Array.isArray(guildIds)) {
        if (guildIds.length === 0) return { items: [] };
        params.push(guildIds);
        where.push(`r.guild_id = ANY($${params.length}::text[])`);
    }

    if (recordingId && String(recordingId).trim()) {
        params.push(String(recordingId).trim());
        where.push(`m.recording_id = $${params.length}`);
    }

    if (pinnedOnly) {
        where.push('m.pinned = TRUE');
    }

    if (search && search.trim()) {
        params.push(`%${search.trim()}%`);
        const p = `$${params.length}`;
        where.push(`(m.label ILIKE ${p} OR m.note ILIKE ${p} OR r.title ILIKE ${p})`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    params.push(limit);

    const res = await pool.query(
        `SELECT
            m.id, m.recording_id, m.timestamp_sec, m.timestamp_str, m.label,
            COALESCE(m.note, '') AS note, COALESCE(m.pinned, FALSE) AS pinned,
            m.marked_by, m.marked_by_id, m.created_at::BIGINT AS created_at,
            r.guild_id, r.title AS recording_title, r.channel_name, r.recorded_at::BIGINT AS recorded_at
         FROM recording_markers m
         INNER JOIN recordings r ON r.id = m.recording_id
         ${whereSql}
         ORDER BY m.pinned DESC, m.created_at DESC
         LIMIT $${params.length}`,
        params
    );

    return {
        items: res.rows.map(row => ({
            ...row,
            pinned: Boolean(row.pinned),
            created_at: Number(row.created_at),
            recorded_at: Number(row.recorded_at)
        }))
    };
}

async function getKnowledgeGraph({ guildIds = null, guildId = null, recordingIds = null } = {}) {
    const pool = getPool();
    const params = [];
    const where = [];

    if (guildId) {
        params.push(guildId);
        where.push(`r.guild_id = $${params.length}`);
    } else if (Array.isArray(guildIds)) {
        if (guildIds.length === 0) {
            return { nodes: [], edges: [], stats: { calls: 0, speakers: 0, topics: 0, decisions: 0, bookmarks: 0 } };
        }
        params.push(guildIds);
        where.push(`r.guild_id = ANY($${params.length}::text[])`);
    }

    const cleanRecIds = Array.isArray(recordingIds)
        ? recordingIds.map(s => String(s || '').trim()).filter(Boolean)
        : [];
    if (cleanRecIds.length > 0) {
        params.push(cleanRecIds);
        where.push(`r.id = ANY($${params.length}::text[])`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const [recsRes, partsRes, marksRes] = await Promise.all([
        pool.query(
            `SELECT r.id, r.guild_id, r.title, r.channel_name, r.recorded_at::BIGINT AS recorded_at,
                    r.duration_str, r.overall_tone, r.sentiment_score, r.analysis_json
             FROM recordings r
             ${whereSql}
             ORDER BY r.recorded_at DESC
             LIMIT 40`,
            params
        ),
        pool.query(
            `SELECT p.recording_id, p.display_name, p.talk_sec, p.role, p.tone
             FROM recording_participants p
             INNER JOIN recordings r ON r.id = p.recording_id
             ${whereSql}`,
            params
        ),
        pool.query(
            `SELECT m.id, m.recording_id, m.timestamp_sec, m.timestamp_str, m.label,
                    COALESCE(m.note, '') AS note, COALESCE(m.pinned, FALSE) AS pinned, m.marked_by
             FROM recording_markers m
             INNER JOIN recordings r ON r.id = m.recording_id
             ${whereSql}`,
            params
        )
    ]);

    const nodesMap = new Map();
    const edges = [];
    const edgeSeen = new Set();

    function addNode(node) {
        if (!nodesMap.has(node.id)) {
            nodesMap.set(node.id, { ...node, weight: node.weight || 1, calls: node.calls || [] });
        } else {
            const existing = nodesMap.get(node.id);
            existing.weight += (node.weight || 1);
            if (node.calls) {
                for (const c of node.calls) {
                    if (!existing.calls.some(x => x.id === c.id)) existing.calls.push(c);
                }
            }
        }
    }

    function addEdge(source, target, relation) {
        const key = `${source}->${target}:${relation}`;
        if (edgeSeen.has(key) || source === target) return;
        edgeSeen.add(key);
        edges.push({ source, target, relation });
    }

    const recMap = new Map();
    for (const r of recsRes.rows) {
        const callNodeId = `call:${r.id}`;
        const callRef = { id: r.id, title: r.title, date: Number(r.recorded_at) };
        recMap.set(r.id, callRef);

        const analysis = typeof r.analysis_json === 'string'
            ? JSON.parse(r.analysis_json || '{}')
            : (r.analysis_json || {});

        addNode({
            id: callNodeId,
            type: 'call',
            label: r.title,
            meta: `#${r.channel_name || 'voice'} · ${r.duration_str} · ${r.sentiment_score}/100`,
            recordingId: r.id,
            weight: 3,
            calls: [callRef]
        });

        for (const t of analysis.topics || []) {
            if (!t?.name) continue;
            const norm = t.name.trim().toLowerCase();
            const topicId = `topic:${norm}`;
            addNode({
                id: topicId,
                type: 'topic',
                label: t.name.trim(),
                meta: t.tag || t.timeRange || 'Topic',
                summary: t.summary || '',
                weight: 2,
                calls: [callRef]
            });
            addEdge(callNodeId, topicId, 'discussed');
        }

        for (let i = 0; i < (analysis.decisions || []).length; i++) {
            const d = analysis.decisions[i];
            if (!d?.decision) continue;
            const decId = `decision:${r.id}:${i}`;
            addNode({
                id: decId,
                type: 'decision',
                label: d.decision.trim().slice(0, 72),
                meta: `${d.owner || 'Team'}${d.timestamp ? ` · ${d.timestamp}` : ''}`,
                summary: d.context || d.decision,
                recordingId: r.id,
                weight: 1.5,
                calls: [callRef]
            });
            addEdge(callNodeId, decId, 'decided');
            if (d.owner && d.owner.toLowerCase() !== 'team') {
                const spId = `speaker:${d.owner.trim().toLowerCase()}`;
                addNode({ id: spId, type: 'speaker', label: d.owner.trim(), meta: 'Decision owner', weight: 1, calls: [callRef] });
                addEdge(spId, decId, 'owns');
            }
        }
    }

    for (const p of partsRes.rows) {
        const callRef = recMap.get(p.recording_id);
        if (!callRef || !p.display_name) continue;
        const spId = `speaker:${p.display_name.trim().toLowerCase()}`;
        addNode({
            id: spId,
            type: 'speaker',
            label: p.display_name.trim(),
            meta: p.role || p.tone || 'Participant',
            weight: Math.max(1, Math.round((Number(p.talk_sec) || 60) / 180)),
            calls: [callRef]
        });
        addEdge(spId, `call:${p.recording_id}`, 'spoke_in');
    }

    for (const m of marksRes.rows) {
        const callRef = recMap.get(m.recording_id);
        if (!callRef) continue;
        const bmId = `bookmark:${m.id}`;
        addNode({
            id: bmId,
            type: 'bookmark',
            label: m.label,
            meta: `${m.timestamp_str}${m.pinned ? ' · Saved' : ''}`,
            summary: m.note || '',
            recordingId: m.recording_id,
            timestampSec: m.timestamp_sec,
            pinned: Boolean(m.pinned),
            weight: m.pinned ? 2 : 1,
            calls: [callRef]
        });
        addEdge(`call:${m.recording_id}`, bmId, 'bookmarked');
        if (m.marked_by) {
            const spId = `speaker:${m.marked_by.trim().toLowerCase()}`;
            if (nodesMap.has(spId)) addEdge(spId, bmId, 'marked');
        }
    }

    const nodes = [...nodesMap.values()];
    const countType = (type) => nodes.filter(n => n.type === type).length;

    return {
        nodes,
        edges,
        stats: {
            calls: countType('call'),
            speakers: countType('speaker'),
            topics: countType('topic'),
            decisions: countType('decision'),
            bookmarks: countType('bookmark')
        }
    };
}

async function deleteRecording(id) {
    const pool = getPool();
    const res = await pool.query('DELETE FROM recordings WHERE id = $1 RETURNING local_mp3_path', [id]);
    if (res.rowCount === 0) return false;
    return { deleted: true, localMp3Path: res.rows[0]?.local_mp3_path || null };
}

function logVoiceEvent(guildId, eventType, { userId = null, channelId = null, meta = null } = {}) {
    try {
        const pool = getPool();
        pool.query(
            `INSERT INTO voice_events (guild_id, event_type, user_id, channel_id, meta_json, created_at)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
            [guildId, eventType, userId, channelId, meta ? JSON.stringify(meta) : null, Date.now()]
        ).catch(() => {});
    } catch {}
}

const AUDIT_CATEGORIES = {
    ratelimit: ['rate_limit_hit', 'user_blacklisted', 'user_unbanned'],
    channels: ['office_created', 'office_deleted', 'office_action', 'skeleton_created'],
    recordings: [
        'recording_started',
        'recording_stopped',
        'recording_deleted',
        'marker_added',
        'marker_updated',
        'marker_deleted',
        'audio_transcribed',
        'audio_transcribe_failed',
        'call_qa_asked'
    ],
    settings: ['config_updated', 'trigger_added', 'trigger_removed', 'template_added', 'template_removed']
};

async function listAuditLogs({ guildIds = null, guildId = null, category = '', search = '', limit = 80, offset = 0 } = {}) {
    const pool = getPool();
    const where = [];
    const params = [];

    if (guildId) {
        params.push(guildId);
        where.push(`guild_id = $${params.length}`);
    } else if (Array.isArray(guildIds)) {
        if (guildIds.length === 0) {
            return { items: [], total: 0, stats: { totalEvents: 0, rateLimits24h: 0, blacklists24h: 0, configChanges24h: 0, channelActions24h: 0 } };
        }
        params.push(guildIds);
        where.push(`guild_id = ANY($${params.length}::text[])`);
    }

    const scopeWhere = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const scopeParams = [...params];

    if (category && AUDIT_CATEGORIES[category]) {
        params.push(AUDIT_CATEGORIES[category]);
        where.push(`event_type = ANY($${params.length}::text[])`);
    }

    if (search && search.trim()) {
        params.push(`%${search.trim()}%`);
        const p = `$${params.length}`;
        where.push(`(event_type ILIKE ${p} OR COALESCE(user_id, '') ILIKE ${p} OR COALESCE(channel_id, '') ILIKE ${p} OR COALESCE(meta_json::text, '') ILIKE ${p})`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const since24h = Date.now() - 24 * 60 * 60 * 1000;

    const [itemsRes, countRes, statsRes] = await Promise.all([
        pool.query(
            `SELECT id, guild_id, event_type, user_id, channel_id, meta_json, created_at::BIGINT AS created_at
             FROM voice_events
             ${whereSql}
             ORDER BY created_at DESC, id DESC
             LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
            [...params, limit, offset]
        ),
        pool.query(`SELECT COUNT(*)::INTEGER AS cnt FROM voice_events ${whereSql}`, params),
        pool.query(
            `SELECT event_type, created_at::BIGINT AS created_at
             FROM voice_events ${scopeWhere}
             ORDER BY created_at DESC
             LIMIT 1000`,
            scopeParams
        )
    ]);

    let rateLimits24h = 0;
    let blacklists24h = 0;
    let configChanges24h = 0;
    let channelActions24h = 0;
    for (const r of statsRes.rows) {
        const ts = Number(r.created_at) || 0;
        if (ts < since24h) continue;
        if (r.event_type === 'rate_limit_hit') rateLimits24h++;
        else if (r.event_type === 'user_blacklisted') blacklists24h++;
        else if (AUDIT_CATEGORIES.settings.includes(r.event_type)) configChanges24h++;
        else if (AUDIT_CATEGORIES.channels.includes(r.event_type)) channelActions24h++;
    }

    const items = itemsRes.rows.map(r => ({
        id: r.id,
        guild_id: r.guild_id,
        event_type: r.event_type,
        user_id: r.user_id || null,
        channel_id: r.channel_id || null,
        meta: typeof r.meta_json === 'string' ? JSON.parse(r.meta_json || 'null') : (r.meta_json || null),
        created_at: Number(r.created_at)
    }));

    return {
        items,
        total: countRes.rows[0]?.cnt || 0,
        stats: {
            totalEvents: statsRes.rows.length,
            rateLimits24h,
            blacklists24h,
            configChanges24h,
            channelActions24h
        }
    };
}

async function getAnalytics({ guildIds = null, guildId = null, days = 30 } = {}) {
    const pool = getPool();
    const sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;

    const scopeParams = [];
    let guildFilter = '';
    if (guildId) {
        scopeParams.push(guildId);
        guildFilter = 'guild_id = $1';
    } else if (Array.isArray(guildIds)) {
        if (guildIds.length === 0) {
            return {
                summary: { totalRecordings: 0, totalDurationSec: 0, totalWords: 0, avgSentiment: 0, totalSizeBytes: 0, officesCreated: 0, skeletonsCreated: 0 },
                daily: [],
                sentimentTrend: [],
                topSpeakers: []
            };
        }
        scopeParams.push(guildIds);
        guildFilter = 'guild_id = ANY($1::text[])';
    }

    const whereAll = guildFilter ? `WHERE ${guildFilter}` : '';
    const sinceIdx = scopeParams.length + 1;
    const whereRecent = guildFilter
        ? `WHERE ${guildFilter} AND recorded_at >= $${sinceIdx}`
        : `WHERE recorded_at >= $1`;
    const whereEvents = guildFilter
        ? `WHERE ${guildFilter} AND created_at >= $${sinceIdx}`
        : `WHERE created_at >= $1`;
    const whereSpeakers = guildFilter
        ? `WHERE r.${guildFilter}`
        : '';

    const [summaryRes, recentRes, eventsRes, speakersRes] = await Promise.all([
        pool.query(
            `SELECT
                COUNT(*)::INTEGER AS total_recordings,
                COALESCE(SUM(duration_sec), 0)::INTEGER AS total_duration_sec,
                COALESCE(SUM(word_count), 0)::INTEGER AS total_words,
                COALESCE(AVG(sentiment_score), 0)::DOUBLE PRECISION AS avg_sentiment,
                COALESCE(SUM(size_bytes), 0)::BIGINT AS total_size_bytes
             FROM recordings ${whereAll}`,
            scopeParams
        ),
        pool.query(
            `SELECT id, title, recorded_at::BIGINT AS recorded_at, duration_sec, sentiment_score, overall_tone, participant_count
             FROM recordings ${whereRecent}
             ORDER BY recorded_at ASC`,
            [...scopeParams, sinceMs]
        ),
        pool.query(
            `SELECT event_type, created_at::BIGINT AS created_at
             FROM voice_events ${whereEvents}`,
            [...scopeParams, sinceMs]
        ),
        pool.query(
            `SELECT
                MIN(p.display_name) AS display_name,
                COUNT(DISTINCT p.recording_id)::INTEGER AS calls,
                ROUND(SUM(p.talk_sec))::INTEGER AS total_talk_sec,
                SUM(p.words)::INTEGER AS total_words,
                COALESCE(ROUND(AVG(NULLIF(p.wpm, 0)))::INTEGER, 0) AS avg_wpm
             FROM recording_participants p
             INNER JOIN recordings r ON r.id = p.recording_id
             ${whereSpeakers}
             GROUP BY LOWER(p.display_name)
             ORDER BY total_talk_sec DESC
             LIMIT 10`,
            scopeParams
        )
    ]);

    const summary = summaryRes.rows[0] || {};
    const dailyMap = new Map();
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000);
        const key = d.toISOString().slice(0, 10);
        dailyMap.set(key, { date: key, recordings: 0, durationMin: 0, offices: 0, skeletons: 0 });
    }

    for (const r of recentRes.rows) {
        const key = new Date(Number(r.recorded_at)).toISOString().slice(0, 10);
        const bucket = dailyMap.get(key);
        if (bucket) {
            bucket.recordings += 1;
            bucket.durationMin += Math.round((r.duration_sec || 0) / 60);
        }
    }

    let officesCreated = 0;
    let skeletonsCreated = 0;
    for (const ev of eventsRes.rows) {
        const key = new Date(Number(ev.created_at)).toISOString().slice(0, 10);
        const bucket = dailyMap.get(key);
        if (ev.event_type === 'office_created') {
            officesCreated += 1;
            if (bucket) bucket.offices += 1;
        } else if (ev.event_type === 'skeleton_created') {
            skeletonsCreated += 1;
            if (bucket) bucket.skeletons += 1;
        }
    }

    const sentimentTrend = recentRes.rows.slice(-20).map(r => ({
        id: r.id,
        title: r.title,
        date: new Date(Number(r.recorded_at)).toISOString().slice(0, 10),
        score: r.sentiment_score,
        tone: r.overall_tone
    }));

    return {
        summary: {
            totalRecordings: summary.total_recordings || 0,
            totalDurationSec: summary.total_duration_sec || 0,
            totalWords: summary.total_words || 0,
            avgSentiment: Math.round(summary.avg_sentiment || 0),
            totalSizeBytes: Number(summary.total_size_bytes || 0),
            officesCreated,
            skeletonsCreated
        },
        daily: [...dailyMap.values()],
        sentimentTrend,
        topSpeakers: speakersRes.rows
    };
}

// ==================== CHAT SESSIONS & MESSAGES ====================

async function listChatSessions({ guildIds = null, guildId = null, limit = 40 } = {}) {
    const pool = getPool();
    const where = [];
    const params = [];

    if (guildId) {
        params.push(guildId);
        where.push(`s.guild_id = $${params.length}`);
    } else if (Array.isArray(guildIds)) {
        params.push(guildIds);
        where.push(`(s.guild_id IS NULL OR s.guild_id = ANY($${params.length}::text[]))`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    params.push(limit);

    const res = await pool.query(
        `SELECT s.id, s.guild_id, s.recording_id, s.title, s.created_at, s.updated_at,
                (SELECT COUNT(*)::int FROM chat_messages m WHERE m.session_id = s.id) AS message_count
         FROM chat_sessions s
         ${whereSql}
         ORDER BY s.updated_at DESC
         LIMIT $${params.length}`,
        params
    );
    return res.rows.map(r => ({
        ...r,
        created_at: Number(r.created_at) || 0,
        updated_at: Number(r.updated_at) || 0,
        message_count: Number(r.message_count) || 0
    }));
}

async function createChatSession({ id, guildId = null, recordingId = null, title = 'New chat' } = {}) {
    const pool = getPool();
    const now = Date.now();
    const sessionId = id || `chat_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const cleanTitle = String(title || 'New chat').trim().slice(0, 120) || 'New chat';
    const res = await pool.query(
        `INSERT INTO chat_sessions (id, guild_id, recording_id, title, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $5)
         RETURNING id, guild_id, recording_id, title, created_at, updated_at`,
        [sessionId, guildId || null, recordingId || null, cleanTitle, now]
    );
    const row = res.rows[0];
    return row ? { ...row, created_at: Number(row.created_at), updated_at: Number(row.updated_at), message_count: 0, messages: [] } : null;
}

async function getChatSession(sessionId) {
    const pool = getPool();
    const [sRes, mRes] = await Promise.all([
        pool.query('SELECT id, guild_id, recording_id, title, created_at, updated_at FROM chat_sessions WHERE id = $1', [sessionId]),
        pool.query(
            `SELECT id, session_id, role, content, refusal, citations_json, recordings_searched, provider, created_at
             FROM chat_messages WHERE session_id = $1 ORDER BY id ASC`,
            [sessionId]
        )
    ]);
    const session = sRes.rows[0];
    if (!session) return null;
    return {
        ...session,
        created_at: Number(session.created_at) || 0,
        updated_at: Number(session.updated_at) || 0,
        messages: mRes.rows.map(m => ({
            id: m.id,
            role: m.role,
            content: m.content,
            refusal: Boolean(m.refusal),
            citations: Array.isArray(m.citations_json) ? m.citations_json : [],
            recordingsSearched: Number(m.recordings_searched) || 0,
            provider: m.provider || '',
            createdAt: Number(m.created_at) || 0
        }))
    };
}

async function updateChatSession(sessionId, { title, recordingId } = {}) {
    const pool = getPool();
    const fields = [];
    const params = [];
    if (title !== undefined) {
        params.push(String(title || 'New chat').trim().slice(0, 120) || 'New chat');
        fields.push(`title = $${params.length}`);
    }
    if (recordingId !== undefined) {
        params.push(recordingId || null);
        fields.push(`recording_id = $${params.length}`);
    }
    params.push(Date.now());
    fields.push(`updated_at = $${params.length}`);
    params.push(sessionId);
    const res = await pool.query(
        `UPDATE chat_sessions SET ${fields.join(', ')} WHERE id = $${params.length}
         RETURNING id, guild_id, recording_id, title, created_at, updated_at`,
        params
    );
    return res.rows[0] || null;
}

async function appendChatMessage(sessionId, {
    role,
    content,
    refusal = false,
    citations = [],
    recordingsSearched = 0,
    provider = ''
}) {
    const pool = getPool();
    const now = Date.now();
    const res = await pool.query(
        `INSERT INTO chat_messages (session_id, role, content, refusal, citations_json, recordings_searched, provider, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
         RETURNING id, session_id, role, content, refusal, citations_json, recordings_searched, provider, created_at`,
        [sessionId, role, String(content || ''), Boolean(refusal), JSON.stringify(citations || []), Number(recordingsSearched) || 0, provider || '', now]
    );
    await pool.query('UPDATE chat_sessions SET updated_at = $1 WHERE id = $2', [now, sessionId]);
    return res.rows[0] || null;
}

async function deleteChatSession(sessionId) {
    const pool = getPool();
    const res = await pool.query('DELETE FROM chat_sessions WHERE id = $1', [sessionId]);
    return res.rowCount > 0;
}

// ==================== MULTI-BOT WORKER FLEET ====================

async function listWorkerBots() {
    const pool = getPool();
    const res = await pool.query(
        `SELECT id, label, bot_user_id, bot_tag, avatar_url, token_enc, auto_start, created_at
         FROM worker_bots ORDER BY created_at ASC`
    );
    return res.rows.map(r => ({
        ...r,
        auto_start: Boolean(r.auto_start),
        created_at: Number(r.created_at) || 0
    }));
}

async function saveWorkerBot({ id, label, tokenEnc, botUserId = null, botTag = null, avatarUrl = null, autoStart = true }) {
    const pool = getPool();
    const now = Date.now();
    const workerId = id || `bot_${now}_${Math.random().toString(36).slice(2, 7)}`;
    const res = await pool.query(
        `INSERT INTO worker_bots (id, label, bot_user_id, bot_tag, avatar_url, token_enc, auto_start, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
            label = EXCLUDED.label,
            bot_user_id = COALESCE(EXCLUDED.bot_user_id, worker_bots.bot_user_id),
            bot_tag = COALESCE(EXCLUDED.bot_tag, worker_bots.bot_tag),
            avatar_url = COALESCE(EXCLUDED.avatar_url, worker_bots.avatar_url),
            auto_start = EXCLUDED.auto_start
         RETURNING id, label, bot_user_id, bot_tag, avatar_url, auto_start, created_at`,
        [workerId, String(label || 'Worker Bot').slice(0, 64), botUserId, botTag, avatarUrl, tokenEnc, Boolean(autoStart), now]
    );
    return res.rows[0] || null;
}

async function updateWorkerBotMeta(id, { botUserId, botTag, avatarUrl } = {}) {
    const pool = getPool();
    await pool.query(
        `UPDATE worker_bots SET bot_user_id = COALESCE($1, bot_user_id), bot_tag = COALESCE($2, bot_tag), avatar_url = COALESCE($3, avatar_url)
         WHERE id = $4`,
        [botUserId || null, botTag || null, avatarUrl || null, id]
    );
}

async function deleteWorkerBot(id) {
    const pool = getPool();
    const res = await pool.query('DELETE FROM worker_bots WHERE id = $1', [id]);
    return res.rowCount > 0;
}

// ==================== EXTERNAL DEVELOPER API KEYS ====================

const crypto = require('crypto');

function hashApiKey(rawKey) {
    return crypto.createHash('sha256').update(String(rawKey || '')).digest('hex');
}

async function listApiKeys() {
    const pool = getPool();
    const res = await pool.query(
        `SELECT id, name, key_prefix, guild_id, scopes, last_used_at, created_at
         FROM api_keys ORDER BY created_at DESC`
    );
    return res.rows.map(r => ({
        ...r,
        last_used_at: r.last_used_at ? Number(r.last_used_at) : null,
        created_at: Number(r.created_at) || 0
    }));
}

async function createApiKey({ name = 'API Key', guildId = null, scopes = 'read' } = {}) {
    const pool = getPool();
    const now = Date.now();
    const id = `key_${now}_${crypto.randomBytes(3).toString('hex')}`;
    const rawKey = `dc_live_${crypto.randomBytes(24).toString('hex')}`;
    const keyHash = hashApiKey(rawKey);
    const keyPrefix = `${rawKey.slice(0, 14)}…`;
    const cleanName = String(name || 'API Key').trim().slice(0, 64) || 'API Key';
    const cleanScopes = String(scopes || 'read').slice(0, 64);

    const res = await pool.query(
        `INSERT INTO api_keys (id, name, key_hash, key_prefix, guild_id, scopes, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, name, key_prefix, guild_id, scopes, last_used_at, created_at`,
        [id, cleanName, keyHash, keyPrefix, guildId || null, cleanScopes, now]
    );
    const row = res.rows[0];
    return row ? { ...row, created_at: Number(row.created_at), rawKey } : null;
}

async function verifyApiKey(rawKey) {
    if (!rawKey || !String(rawKey).startsWith('dc_live_')) return null;
    try {
        const pool = getPool();
        const keyHash = hashApiKey(rawKey);
        const res = await pool.query(
            `SELECT id, name, key_prefix, guild_id, scopes FROM api_keys WHERE key_hash = $1 LIMIT 1`,
            [keyHash]
        );
        const row = res.rows[0];
        if (!row) return null;
        await pool.query('UPDATE api_keys SET last_used_at = $1 WHERE id = $2', [Date.now(), row.id]).catch(() => {});
        return row;
    } catch {
        return null;
    }
}

async function deleteApiKey(id) {
    const pool = getPool();
    const res = await pool.query('DELETE FROM api_keys WHERE id = $1', [id]);
    return res.rowCount > 0;
}

async function getRecordingEmbeddings(recordingIds, model) {
    const map = new Map();
    if (!Array.isArray(recordingIds) || recordingIds.length === 0 || !model) return map;
    try {
        const pool = getPool();
        const res = await pool.query(
            `SELECT chunk_key, vector_json
             FROM recording_embeddings
             WHERE recording_id = ANY($1::text[]) AND model = $2`,
            [recordingIds, model]
        );
        for (const row of res.rows || []) {
            if (Array.isArray(row.vector_json) && row.vector_json.length > 0) {
                map.set(row.chunk_key, row.vector_json);
            }
        }
    } catch {}
    return map;
}

async function saveRecordingEmbeddings(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return 0;
    const pool = getPool();
    const now = Date.now();
    let saved = 0;
    for (const item of entries) {
        if (!item?.chunkKey || !item?.recordingId || !item?.model || !Array.isArray(item.vector)) continue;
        try {
            await pool.query(
                `INSERT INTO recording_embeddings (chunk_key, recording_id, model, vector_json, created_at)
                 VALUES ($1, $2, $3, $4::jsonb, $5)
                 ON CONFLICT (chunk_key, model) DO UPDATE SET
                    vector_json = EXCLUDED.vector_json,
                    created_at = EXCLUDED.created_at`,
                [item.chunkKey, item.recordingId, item.model, JSON.stringify(item.vector), now]
            );
            saved += 1;
        } catch {}
    }
    return saved;
}

module.exports = {
    getPool,
    setPoolForTests,
    closePool,
    initDatabase,
    ensureGuildRow,
    loadGuildConfig,
    saveGuildConfig,
    listGuildIds,
    getDiscordAccountIdByUserId,
    saveRecording,
    listRecordings,
    getRecordingById,
    addRecordingMarker,
    updateRecordingMarker,
    deleteRecordingMarker,
    listBookmarks,
    getKnowledgeGraph,
    deleteRecording,
    logVoiceEvent,
    AUDIT_CATEGORIES,
    listAuditLogs,
    getAnalytics,
    listChatSessions,
    createChatSession,
    getChatSession,
    updateChatSession,
    appendChatMessage,
    deleteChatSession,
    listWorkerBots,
    saveWorkerBot,
    updateWorkerBotMeta,
    deleteWorkerBot,
    listApiKeys,
    createApiKey,
    verifyApiKey,
    deleteApiKey,
    getRecordingEmbeddings,
    saveRecordingEmbeddings
};
