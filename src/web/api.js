const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { ChannelType } = require('discord.js');
const db = require('../db/database');
const { getBaseRecordingsDir, sanitizeFolderName } = require('../utils/recordingStorage');
const { getTranscriptionConfig, getSummaryConfig, getEmbeddingConfig, getRerankConfig } = require('../utils/aiProvider');
const { isS3Configured } = require('../utils/s3Upload');
const { formatTimestamp } = require('../utils/transcriber');
const { formatAnalysisAsMarkdown } = require('../utils/summarizer');
const { generateHtmlReport } = require('../utils/reportGenerator');
const { getOfficeLockState, toggleOfficeLock, renameOffice, setOfficeLimit } = require('../utils/officeHelpers');
const { SUPPORTED_LOCALES } = require('../utils/i18n');
const { answerFromRecordings } = require('../utils/callQa');
const { suggestRecordingClips } = require('../utils/clipSuggester');
const { clusterKnowledgeGraph } = require('../utils/knowledgeCluster');
const auth = require('./auth');

function trimAudioWithFfmpeg(inputPath, outputPath, ranges) {
    const ffmpegPath = require('ffmpeg-static');
    return new Promise((resolve, reject) => {
        let args;
        if (ranges.length === 1) {
            const { start, end } = ranges[0];
            args = [
                '-y',
                '-ss', String(start),
                '-to', String(end),
                '-i', inputPath,
                '-c:a', 'libmp3lame',
                '-q:a', '3',
                outputPath
            ];
        } else {
            const filters = ranges.map((r, i) =>
                `[0:a]atrim=start=${r.start}:end=${r.end},asetpts=PTS-STARTPTS[a${i}]`
            );
            const concatInputs = ranges.map((_, i) => `[a${i}]`).join('');
            const filterComplex = `${filters.join(';')};${concatInputs}concat=n=${ranges.length}:v=0:a=1[out]`;
            args = [
                '-y',
                '-i', inputPath,
                '-filter_complex', filterComplex,
                '-map', '[out]',
                '-c:a', 'libmp3lame',
                '-q:a', '3',
                outputPath
            ];
        }

        const ff = spawn(ffmpegPath, args);
        let stderr = '';
        ff.stderr.on('data', d => { stderr += d.toString(); });
        ff.on('error', reject);
        ff.on('close', (code) => {
            if (code === 0 && fs.existsSync(outputPath)) return resolve(outputPath);
            reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-240)}`));
        });
    });
}

function normalizeClipRanges(rawRanges, maxDurSec) {
    const cap = Math.max(1, Number(maxDurSec) || 3600);
    const list = Array.isArray(rawRanges) ? rawRanges : [];
    const cleaned = [];
    for (const r of list) {
        const start = Math.max(0, Math.min(cap - 0.5, Number(r?.start) || 0));
        const end = Math.max(start + 1, Math.min(cap, Number(r?.end) || cap));
        if (end > start) cleaned.push({ start: Number(start.toFixed(2)), end: Number(end.toFixed(2)) });
    }
    cleaned.sort((a, b) => a.start - b.start);
    return cleaned.slice(0, 12);
}

function inRanges(sec, ranges) {
    return ranges.some(r => sec >= r.start && sec <= r.end);
}

function segmentOverlapsRanges(seg, ranges) {
    const s = Number(seg.start) || 0;
    const e = Math.max(s + 0.5, Number(seg.end) || s + 0.5);
    return ranges.some(r => e >= r.start && s <= r.end);
}

function sendJson(res, status, data, extraHeaders = {}) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders
    });
    res.end(body);
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > maxBytes) {
                reject(new Error('Request body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (chunks.length === 0) return resolve({});
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch {
                reject(new Error('Invalid JSON body'));
            }
        });
        req.on('error', reject);
    });
}

function streamAudioFile(req, res, filePath) {
    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = req.headers.range;

    if (range) {
        const match = range.match(/bytes=(\d*)-(\d*)/);
        const start = match && match[1] ? Number.parseInt(match[1], 10) : 0;
        const end = match && match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
        if (start >= total || start > end) {
            res.writeHead(416, { 'Content-Range': `bytes */${total}` });
            return res.end();
        }
        res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': 'audio/mpeg'
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
        res.writeHead(200, {
            'Content-Length': total,
            'Accept-Ranges': 'bytes',
            'Content-Type': 'audio/mpeg'
        });
        fs.createReadStream(filePath).pipe(res);
    }
}

async function handleApiRequest(req, res, urlObj, client) {
    const rawPathname = urlObj.pathname;
    const method = req.method.toUpperCase();

    // ---- OpenAPI 3.1 Specification for External REST API (/api/v1/openapi.json) ----
    if ((rawPathname === '/api/v1/openapi.json' || rawPathname === '/api/openapi.json') && method === 'GET') {
        const origin = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host || 'localhost:3000'}`;
        return sendJson(res, 200, {
            openapi: '3.1.0',
            info: {
                title: 'Discord Calls REST API',
                version: '1.0.0',
                description: 'Query voice recordings, speaker-aware transcripts, bookmarks, analytics, knowledge graphs, audit logs, and grounded Call Q&A via Bearer or x-api-key authentication.'
            },
            servers: [{ url: `${origin}/api/v1` }],
            components: {
                securitySchemes: {
                    bearerAuth: { type: 'http', scheme: 'bearer' },
                    apiKeyHeader: { type: 'apiKey', in: 'header', name: 'x-api-key' }
                }
            },
            security: [{ bearerAuth: [] }, { apiKeyHeader: [] }],
            paths: {
                '/status': { get: { summary: 'Bot & multi-bot fleet status' } },
                '/guilds': { get: { summary: 'List accessible Discord servers' } },
                '/recordings': { get: { summary: 'Query recordings with search, speaker, mode, tone, and date filters' } },
                '/recordings/{id}': { get: { summary: 'Fetch full recording detail, segments, participants, and bookmarks' } },
                '/bookmarks': { get: { summary: 'List bookmarks with optional guildId, recordingId, pinned, and search filters' } },
                '/knowledge-graph': { get: { summary: 'Cross-call knowledge graph (calls, speakers, topics, decisions, bookmarks)' } },
                '/analytics': { get: { summary: 'Voice activity, top speakers, and sentiment trends' } },
                '/logs': { get: { summary: 'Audit trail, rate limits, and active temporary blacklist' } },
                '/fleet': { get: { summary: 'Multi-bot orchestration fleet snapshot and active simultaneous recordings' } },
                '/ask': { post: { summary: 'Ask a question strictly grounded in recorded calls (refuses off-topic)' } }
            }
        });
    }

    // Support versioned external API prefix: /api/v1/* -> /api/* (and /api/v1/ask -> /api/chat/ask)
    const pathname = rawPathname === '/api/v1/ask'
        ? '/api/chat/ask'
        : rawPathname.startsWith('/api/v1/')
            ? `/api/${rawPathname.slice('/api/v1/'.length)}`
            : rawPathname;

    // ---- Auth metadata endpoint (public) ----
    if (pathname === '/api/auth/me' && method === 'GET') {
        const session = await auth.getRequestSession(req);
        return sendJson(res, 200, {
            authenticated: session.authenticated,
            authRequired: !auth.isAuthDisabled(),
            discordConfigured: auth.isDiscordOAuthConfigured(),
            user: session.user,
            discordUserId: session.discordUserId,
            isSuperAdmin: session.isSuperAdmin
        });
    }

    // ---- Auth guard for all remaining /api/* endpoints ----
    const session = await auth.getRequestSession(req);
    if (!session.authenticated) {
        return sendJson(res, 401, { error: 'Unauthorized' });
    }

    // Compute per-guild RBAC scope (null = global super-admin)
    const allowedGuildIds = await auth.getAccessibleGuildIds(client, session);

    // ---- Bot Status ----
    if (pathname === '/api/status' && method === 'GET') {
        let activeOffices = 0;
        let activeSkeletons = 0;
        const activeRecordings = [];

        if (client?.orchestrator) {
            const fleetSessions = client.orchestrator.getAllActiveSessions(allowedGuildIds, null);
            for (const s of fleetSessions) activeRecordings.push(s);
        } else if (client?.guildState) {
            for (const [gid, st] of client.guildState) {
                if (!auth.canAccessGuild(allowedGuildIds, gid)) continue;
                if (st.voiceRecorder?.isRecording()) {
                    const g = client.guilds?.cache?.get(gid);
                    activeRecordings.push({
                        sessionKey: `primary:${gid}`,
                        workerId: 'primary',
                        workerLabel: 'Primary Bot',
                        guildId: gid,
                        guildName: g?.name || gid,
                        channelId: st.voiceRecorder.getActiveChannelId(),
                        channelName: st.voiceRecorder.activeVoiceChannelName,
                        paused: st.voiceRecorder.isPaused(),
                        durationStr: st.voiceRecorder.getRecordingDuration(),
                        elapsedSec: Math.floor(st.voiceRecorder.getEffectiveElapsedMs() / 1000),
                        participants: st.voiceRecorder.getParticipants().length,
                        markers: st.voiceRecorder.getMarkers().length
                    });
                }
            }
        }
        if (client?.guildState) {
            for (const [gid, st] of client.guildState) {
                if (!auth.canAccessGuild(allowedGuildIds, gid)) continue;
                activeOffices += st.offices?.size || 0;
                activeSkeletons += st.skeletons?.size || 0;
            }
        }

        const transCfg = getTranscriptionConfig();
        const sumCfg = getSummaryConfig();
        const embCfg = getEmbeddingConfig();
        const rerankCfg = getRerankConfig();
        const dbGuildIds = await db.listGuildIds();
        const visibleGuildCount = allowedGuildIds === null
            ? (client?.guilds?.cache?.size || dbGuildIds.length)
            : allowedGuildIds.length;

        return sendJson(res, 200, {
            botTag: client?.user?.tag || 'Offline',
            uptimeMs: client?.uptime || 0,
            pingMs: client?.ws?.ping ?? -1,
            guildCount: visibleGuildCount,
            activeOffices,
            activeSkeletons,
            activeRecordings,
            providers: {
                transcription: transCfg ? `${transCfg.displayName} (${transCfg.model})` : null,
                summary: sumCfg ? `${sumCfg.displayName} (${sumCfg.model})` : null,
                embeddings: embCfg ? `${embCfg.displayName} (${embCfg.model})` : null,
                rerank: rerankCfg ? `${rerankCfg.displayName} (${rerankCfg.model})` : null,
                s3: isS3Configured()
            }
        });
    }

    // ---- Guilds List ----
    if (pathname === '/api/guilds' && method === 'GET') {
        const guildMap = new Map();

        if (client?.guilds?.cache) {
            for (const [id, g] of client.guilds.cache) {
                if (!auth.canAccessGuild(allowedGuildIds, id)) continue;
                const st = client.getGuildState(id);
                guildMap.set(id, {
                    id,
                    name: g.name,
                    iconUrl: g.iconURL({ size: 64 }) || null,
                    memberCount: g.memberCount || 0,
                    activeOffices: st.offices.size,
                    activeSkeletons: st.skeletons.size,
                    isRecording: st.voiceRecorder?.isRecording() || false,
                    isPaused: st.voiceRecorder?.isPaused() || false,
                    language: st.language || 'en'
                });
            }
        }

        // Also include guilds stored in PostgreSQL that this user can access
        const dbGuildIds = await db.listGuildIds();
        for (const id of dbGuildIds) {
            if (!auth.canAccessGuild(allowedGuildIds, id)) continue;
            if (!guildMap.has(id)) {
                const cfg = await db.loadGuildConfig(id);
                guildMap.set(id, {
                    id,
                    name: `Server ${id}`,
                    iconUrl: null,
                    memberCount: 0,
                    activeOffices: 0,
                    activeSkeletons: 0,
                    isRecording: false,
                    isPaused: false,
                    language: cfg.language || 'en'
                });
            }
        }

        return sendJson(res, 200, { guilds: [...guildMap.values()] });
    }

    // ---- Analytics ----
    if (pathname === '/api/analytics' && method === 'GET') {
        const requestedGuildId = urlObj.searchParams.get('guildId') || null;
        if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }
        const days = Math.min(90, Math.max(7, Number.parseInt(urlObj.searchParams.get('days') || '30', 10) || 30));
        const analytics = await db.getAnalytics({
            guildIds: allowedGuildIds,
            guildId: requestedGuildId,
            days
        });
        return sendJson(res, 200, analytics);
    }

    // ---- Saved / All Bookmarks ----
    if (pathname === '/api/bookmarks' && method === 'GET') {
        const requestedGuildId = urlObj.searchParams.get('guildId') || null;
        if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }
        const pinnedOnly = (urlObj.searchParams.get('pinned') || '').toLowerCase() === 'true';
        const recordingId = urlObj.searchParams.get('recordingId') || null;
        const search = urlObj.searchParams.get('search') || '';
        const limit = Math.min(200, Math.max(1, Number.parseInt(urlObj.searchParams.get('limit') || '100', 10) || 100));
        const data = await db.listBookmarks({
            guildIds: allowedGuildIds,
            guildId: requestedGuildId,
            recordingId,
            pinnedOnly,
            search,
            limit
        });
        return sendJson(res, 200, data);
    }

    // ---- Cross-Call Knowledge Graph ----
    if (pathname === '/api/knowledge-graph' && method === 'GET') {
        const requestedGuildId = urlObj.searchParams.get('guildId') || null;
        if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }
        const rawRecIds = urlObj.searchParams.get('recordingIds') || urlObj.searchParams.get('recordingId') || '';
        const recordingIds = rawRecIds
            ? rawRecIds.split(',').map(s => s.trim()).filter(Boolean)
            : null;
        const rawGraph = await db.getKnowledgeGraph({
            guildIds: allowedGuildIds,
            guildId: requestedGuildId,
            recordingIds
        });
        const graph = await clusterKnowledgeGraph(rawGraph);
        return sendJson(res, 200, graph);
    }

    // ---- Audit Logs & Rate Limits ----
    if (pathname === '/api/logs' && method === 'GET') {
        const requestedGuildId = urlObj.searchParams.get('guildId') || null;
        if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }
        const category = urlObj.searchParams.get('category') || '';
        const search = urlObj.searchParams.get('search') || '';
        const limit = Math.min(200, Math.max(1, Number.parseInt(urlObj.searchParams.get('limit') || '80', 10) || 80));
        const offset = Math.max(0, Number.parseInt(urlObj.searchParams.get('offset') || '0', 10) || 0);

        const audit = await db.listAuditLogs({
            guildIds: allowedGuildIds,
            guildId: requestedGuildId,
            category,
            search,
            limit,
            offset
        });

        const now = Date.now();
        const activeBlacklist = [];
        const rl = client?.channelManager?.rateLimiter;
        if (rl?.blacklist) {
            for (const [key, exp] of rl.blacklist) {
                if (exp <= now) continue;
                const sep = key.indexOf(':');
                const gid = sep !== -1 ? key.slice(0, sep) : 'global';
                const uid = sep !== -1 ? key.slice(sep + 1) : key;
                if (requestedGuildId && gid !== requestedGuildId) continue;
                if (!auth.canAccessGuild(allowedGuildIds, gid)) continue;
                const g = client?.guilds?.cache?.get(gid);
                const member = g?.members?.cache?.get(uid);
                activeBlacklist.push({
                    guildId: gid,
                    guildName: g?.name || gid,
                    userId: uid,
                    userName: member?.displayName || uid,
                    expiresAt: exp,
                    remainingSec: Math.max(0, Math.ceil((exp - now) / 1000))
                });
            }
        }

        const rateLimitStats = [];
        const guildEntries = client?.guilds?.cache
            ? [...client.guilds.cache.entries()]
            : [];
        for (const [gid, g] of guildEntries) {
            if (requestedGuildId && gid !== requestedGuildId) continue;
            if (!auth.canAccessGuild(allowedGuildIds, gid)) continue;
            const st = client.getGuildState(gid);
            const maxPerMin = st?.settings?.rateMaxPerMin ?? 10;
            const userCooldownMs = st?.settings?.rateUserCooldownMs ?? 10000;
            const prefix = `${gid}:`;
            const recentCreations = client?.rateLimits?.channelCreations
                ? [...client.rateLimits.channelCreations.entries()]
                    .filter(([k, ts]) => k.startsWith(prefix) && (now - ts < 60000)).length
                : 0;
            rateLimitStats.push({
                guildId: gid,
                guildName: g.name,
                recentCreations,
                maxPerMin,
                userCooldownMs,
                activeBlacklisted: activeBlacklist.filter(b => b.guildId === gid).length
            });
        }

        return sendJson(res, 200, { ...audit, activeBlacklist, rateLimitStats });
    }

    // ---- Chat Sessions CRUD (Multi-Session Grounded Chat History) ----
    if (pathname === '/api/chat/sessions' && method === 'GET') {
        const requestedGuildId = urlObj.searchParams.get('guildId') || null;
        if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }
        const items = await db.listChatSessions({ guildIds: allowedGuildIds, guildId: requestedGuildId, limit: 50 });
        return sendJson(res, 200, { items });
    }

    if (pathname === '/api/chat/sessions' && method === 'POST') {
        try {
            const body = await readJsonBody(req);
            const requestedGuildId = body.guildId ? String(body.guildId) : null;
            if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
                return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
            }
            const created = await db.createChatSession({
                guildId: requestedGuildId,
                recordingId: body.recordingId ? String(body.recordingId) : null,
                title: body.title || 'New chat'
            });
            return sendJson(res, 201, created);
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    const chatSessionMatch = pathname.match(/^\/api\/chat\/sessions\/([^/]+)$/);
    if (chatSessionMatch) {
        const sessionId = decodeURIComponent(chatSessionMatch[1]);
        const existing = await db.getChatSession(sessionId);
        if (!existing) return sendJson(res, 404, { error: 'Chat session not found' });
        if (existing.guild_id && !auth.canAccessGuild(allowedGuildIds, existing.guild_id)) {
            return sendJson(res, 403, { error: 'Forbidden' });
        }
        if (method === 'GET') {
            return sendJson(res, 200, existing);
        }
        if (method === 'PATCH') {
            try {
                const body = await readJsonBody(req);
                const updated = await db.updateChatSession(sessionId, {
                    title: body.title,
                    recordingId: body.recordingId
                });
                return sendJson(res, 200, updated);
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }
        if (method === 'DELETE') {
            await db.deleteChatSession(sessionId);
            return sendJson(res, 200, { ok: true });
        }
    }

    // ---- Grounded Call-Audio Chat Q&A ----
    if (pathname === '/api/chat/ask' && method === 'POST') {
        try {
            const body = await readJsonBody(req);
            const question = String(body.question || '').trim();
            if (!question) {
                return sendJson(res, 400, { error: 'Question is required' });
            }
            const requestedGuildId = body.guildId ? String(body.guildId) : null;
            if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
                return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
            }
            const recordingId = body.recordingId ? String(body.recordingId) : null;
            let sessionId = body.sessionId ? String(body.sessionId) : null;
            let sessionTitle = null;

            // Load or auto-create persistent chat session
            let history = Array.isArray(body.history) ? body.history.slice(-6) : [];
            if (sessionId) {
                const existing = await db.getChatSession(sessionId);
                if (existing) {
                    sessionTitle = existing.title;
                    if (existing.messages.length === 0 && (!existing.title || existing.title === 'New chat')) {
                        const autoTitle = question.length > 52 ? `${question.slice(0, 49)}…` : question;
                        await db.updateChatSession(sessionId, { title: autoTitle, recordingId });
                        sessionTitle = autoTitle;
                    }
                    if (history.length === 0) {
                        history = existing.messages.slice(-6).map(m => ({ role: m.role, content: m.content }));
                    }
                } else {
                    sessionId = null;
                }
            }
            if (!sessionId) {
                const autoTitle = question.length > 52 ? `${question.slice(0, 49)}…` : question;
                const created = await db.createChatSession({
                    guildId: requestedGuildId,
                    recordingId,
                    title: autoTitle
                });
                sessionId = created?.id || null;
                sessionTitle = created?.title || autoTitle;
            }

            const result = await answerFromRecordings({
                guildIds: allowedGuildIds,
                guildId: requestedGuildId,
                recordingId,
                question,
                history
            });

            if (sessionId) {
                await db.appendChatMessage(sessionId, { role: 'user', content: question });
                await db.appendChatMessage(sessionId, {
                    role: 'assistant',
                    content: result.answer,
                    refusal: Boolean(result.groundedOnlyRefusal || !result.answered),
                    citations: result.citations || [],
                    recordingsSearched: result.recordingsSearched || 0,
                    provider: result.provider || ''
                });
            }

            const logGuild = requestedGuildId || (Array.isArray(allowedGuildIds) ? allowedGuildIds[0] : null);
            if (logGuild) {
                await Promise.resolve(db.logVoiceEvent(logGuild, 'ask_query', {
                    userId: session.discordUserId || session.userId || null,
                    meta: {
                        source: 'web_panel',
                        question: question.slice(0, 140),
                        recordingId,
                        sessionId,
                        answered: result.answered
                    }
                })).catch(() => {});
            }

            return sendJson(res, 200, { ...result, sessionId, sessionTitle });
        } catch (err) {
            return sendJson(res, 400, { error: err.message || 'Failed to answer question' });
        }
    }

    // ---- Multi-Bot Orchestration Fleet API (/api/fleet/*) ----
    if (pathname === '/api/fleet' && method === 'GET') {
        const requestedGuildId = urlObj.searchParams.get('guildId') || null;
        if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }
        if (!client?.orchestrator) {
            return sendJson(res, 200, {
                simulationMode: false,
                bots: [],
                activeSessions: [],
                summary: { totalBots: 0, onlineBots: 0, busyBots: 0, idleBots: 0, activeRecordings: 0 }
            });
        }
        return sendJson(res, 200, client.orchestrator.getFleetSnapshot(allowedGuildIds, requestedGuildId));
    }

    if (pathname === '/api/fleet/workers' && method === 'POST') {
        if (!client?.orchestrator) {
            return sendJson(res, 503, { error: 'Multi-bot orchestrator is not initialized' });
        }
        try {
            const body = await readJsonBody(req);
            const worker = await client.orchestrator.registerWorker({
                label: body.label,
                token: body.token,
                autoStart: body.autoStart !== false,
                startNow: body.startNow !== false
            });
            return sendJson(res, 201, worker);
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    const fleetWorkerMatch = pathname.match(/^\/api\/fleet\/workers\/([^/]+)(?:\/(start|stop))?$/);
    if (fleetWorkerMatch) {
        if (!client?.orchestrator) {
            return sendJson(res, 503, { error: 'Multi-bot orchestrator is not initialized' });
        }
        const workerId = decodeURIComponent(fleetWorkerMatch[1]);
        const action = fleetWorkerMatch[2] || null;
        try {
            if (method === 'POST' && action === 'start') {
                return sendJson(res, 200, await client.orchestrator.startWorker(workerId));
            }
            if (method === 'POST' && action === 'stop') {
                return sendJson(res, 200, await client.orchestrator.stopWorker(workerId));
            }
            if (method === 'DELETE' && !action) {
                const ok = await client.orchestrator.removeWorker(workerId);
                return sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'Worker bot not found' });
            }
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (pathname === '/api/fleet/record/start' && method === 'POST') {
        if (!client?.orchestrator) {
            return sendJson(res, 503, { error: 'Multi-bot orchestrator is not initialized' });
        }
        try {
            const body = await readJsonBody(req);
            const guildId = String(body.guildId || '');
            const channelId = String(body.channelId || '');
            if (!auth.canAccessGuild(allowedGuildIds, guildId)) {
                return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
            }
            const active = await client.orchestrator.startChannelRecording({
                guildId,
                channelId,
                workerId: body.workerId || 'auto',
                logChannelId: body.logChannelId || null
            });
            await Promise.resolve(db.logVoiceEvent(guildId, 'recording_started', {
                userId: session.discordUserId || session.userId || null,
                channelId,
                meta: { workerId: active.workerId, workerLabel: active.workerLabel, channelName: active.channelName }
            })).catch(() => {});
            return sendJson(res, 200, active);
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    if (pathname === '/api/fleet/record/control' && method === 'POST') {
        if (!client?.orchestrator) {
            return sendJson(res, 503, { error: 'Multi-bot orchestrator is not initialized' });
        }
        try {
            const body = await readJsonBody(req);
            const guildId = String(body.guildId || '');
            if (!auth.canAccessGuild(allowedGuildIds, guildId)) {
                return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
            }
            const resData = await client.orchestrator.controlSession({
                workerId: body.workerId || 'primary',
                guildId,
                action: body.action,
                label: body.label || '',
                userId: session.discordUserId || null,
                displayName: session.user?.name || 'Web Panel'
            });
            return sendJson(res, 200, resData);
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    // ---- Developer API Keys Management (/api/keys) ----
    if (pathname === '/api/keys' && method === 'GET') {
        const items = await db.listApiKeys();
        return sendJson(res, 200, { items });
    }

    if (pathname === '/api/keys' && method === 'POST') {
        try {
            const body = await readJsonBody(req);
            const guildId = body.guildId ? String(body.guildId) : null;
            if (guildId && !auth.canAccessGuild(allowedGuildIds, guildId)) {
                return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
            }
            const created = await db.createApiKey({
                name: body.name || 'External API Key',
                guildId,
                scopes: body.scopes || 'read,ask'
            });
            return sendJson(res, 201, created);
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }
    }

    const keyMatch = pathname.match(/^\/api\/keys\/([^/]+)$/);
    if (keyMatch && method === 'DELETE') {
        const ok = await db.deleteApiKey(decodeURIComponent(keyMatch[1]));
        return sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'API key not found' });
    }

    // ---- Recordings List ----
    if (pathname === '/api/recordings' && method === 'GET') {
        const requestedGuildId = urlObj.searchParams.get('guildId') || null;
        if (requestedGuildId && !auth.canAccessGuild(allowedGuildIds, requestedGuildId)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }
        const search = urlObj.searchParams.get('search') || '';
        const speaker = urlObj.searchParams.get('speaker') || '';
        const mode = urlObj.searchParams.get('mode') || '';
        const tone = urlObj.searchParams.get('tone') || '';
        const from = urlObj.searchParams.get('from') ? Number(urlObj.searchParams.get('from')) : null;
        const to = urlObj.searchParams.get('to') ? Number(urlObj.searchParams.get('to')) : null;
        const limit = Math.min(100, Math.max(1, Number.parseInt(urlObj.searchParams.get('limit') || '50', 10) || 50));
        const offset = Math.max(0, Number.parseInt(urlObj.searchParams.get('offset') || '0', 10) || 0);
        const list = await db.listRecordings({
            guildIds: allowedGuildIds,
            guildId: requestedGuildId,
            search,
            speaker,
            mode,
            tone,
            from,
            to,
            limit,
            offset
        });
        return sendJson(res, 200, list);
    }

    // ---- Single Recording Routes: /api/recordings/:id/... ----
    const recMatch = pathname.match(/^\/api\/recordings\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?$/);
    if (recMatch) {
        const recId = decodeURIComponent(recMatch[1]);
        const sub = recMatch[2] || null;
        const subId = recMatch[3] || null;

        // Fetch recording once to validate existence + per-guild RBAC
        const rec = await db.getRecordingById(recId);
        if (!rec) return sendJson(res, 404, { error: 'Recording not found' });
        if (!auth.canAccessGuild(allowedGuildIds, rec.guild_id)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }

        if (!sub && method === 'GET') {
            const hasLocalAudio = Boolean(
                rec.local_mp3_path && fs.existsSync(path.join(getBaseRecordingsDir(), rec.local_mp3_path))
            );
            return sendJson(res, 200, { ...rec, hasLocalAudio });
        }

        if (!sub && method === 'DELETE') {
            const result = await db.deleteRecording(recId);
            if (!result) return sendJson(res, 404, { error: 'Recording not found' });
            if (result.localMp3Path) {
                try {
                    const full = path.join(getBaseRecordingsDir(), result.localMp3Path);
                    if (fs.existsSync(full)) fs.unlinkSync(full);
                } catch {}
            }
            db.logVoiceEvent(rec.guild_id, 'recording_deleted', {
                userId: session.discordUserId || null,
                channelId: rec.channel_id || null,
                meta: { actor: session.user?.name || 'Web Panel', recordingId: recId, title: rec.title }
            });
            return sendJson(res, 200, { ok: true });
        }

        if (sub === 'audio' && method === 'GET') {
            if (rec.local_mp3_path) {
                const full = path.resolve(getBaseRecordingsDir(), rec.local_mp3_path);
                if (full.startsWith(getBaseRecordingsDir()) && fs.existsSync(full)) {
                    return streamAudioFile(req, res, full);
                }
            }
            if (rec.audio_url) {
                res.writeHead(302, { Location: rec.audio_url });
                return res.end();
            }
            return sendJson(res, 404, { error: 'Audio file not available' });
        }

        if (sub === 'suggest-clips' && method === 'POST') {
            const suggestion = await suggestRecordingClips(rec);
            return sendJson(res, 200, suggestion);
        }

        if (sub === 'export' && method === 'GET') {
            const fmt = (urlObj.searchParams.get('format') || 'html').toLowerCase();
            const guildName = client?.guilds?.cache?.get(rec.guild_id)?.name || rec.guild_id;

            if (fmt === 'md') {
                const mdSummary = formatAnalysisAsMarkdown(rec.analysis || {});
                const markerLines = rec.markers.length > 0
                    ? `\n\n## Bookmarked Timestamps\n${rec.markers.map(m => `- \`${m.timestamp_str}\` — ${m.label}`).join('\n')}`
                    : '';
                const md = `# ${rec.title}\n\n- **Duration:** ${rec.duration_str}\n- **Channel:** #${rec.channel_name}\n\n${mdSummary}${markerLines}\n\n---\n\n## Full Transcript\n\n${rec.transcript_text || ''}\n`;
                res.writeHead(200, {
                    'Content-Type': 'text/markdown; charset=utf-8',
                    'Content-Disposition': `attachment; filename="${rec.id}.md"`
                });
                return res.end(md);
            }

            const html = generateHtmlReport({
                analysis: rec.analysis,
                segments: rec.segments,
                transcript: rec.transcript_text,
                participantNames: rec.participants.map(p => p.display_name),
                durationStr: rec.duration_str,
                durationSec: rec.duration_sec,
                channelName: rec.channel_name || 'Voice Channel',
                guildName,
                recordedAt: new Date(rec.recorded_at),
                markers: rec.markers.map(m => ({
                    timestampSec: m.timestamp_sec,
                    timestampStr: m.timestamp_str,
                    label: m.label,
                    markedBy: m.marked_by
                })),
                pauseCount: rec.pause_count,
                audioUrl: rec.audio_url || null,
                providerName: rec.ai_provider || ''
            });
            res.writeHead(200, {
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Disposition': `attachment; filename="${rec.id}.html"`
            });
            return res.end(html);
        }

        if (sub === 'clip' && method === 'POST') {
            try {
                const body = await readJsonBody(req);
                const ranges = normalizeClipRanges(body.ranges, rec.duration_sec || 60);
                if (ranges.length === 0) {
                    return sendJson(res, 400, { error: 'At least one valid time range is required' });
                }

                const fmt = String(body.format || 'mp3').toLowerCase();
                const includeTranscript = body.includeTranscript !== false;
                const includeBookmarks = body.includeBookmarks !== false;
                const includeSummary = body.includeSummary !== false;
                const clipTitle = String(body.title || `${rec.title} (Excerpt)`).trim().slice(0, 120);
                const slug = rec.id.replace(/[^a-zA-Z0-9_-]/g, '_');
                const rangeSummary = ranges.map(r => `${formatTimestamp(r.start)}–${formatTimestamp(r.end)}`).join(', ');
                const totalClipSec = Math.round(ranges.reduce((acc, r) => acc + (r.end - r.start), 0));

                const filteredSegments = (rec.segments || []).filter(seg => segmentOverlapsRanges(seg, ranges));
                const filteredMarkers = includeBookmarks
                    ? (rec.markers || []).filter(m => inRanges(Number(m.timestamp_sec) || 0, ranges))
                    : [];
                const filteredTranscript = filteredSegments.length > 0
                    ? filteredSegments.map(s => `[${formatTimestamp(s.start)}] ${s.speaker || 'Speaker'}: ${s.text}`).join('\n')
                    : '';

                if (fmt === 'mp3') {
                    let sourcePath = null;
                    let tempDownload = null;
                    if (rec.local_mp3_path) {
                        const candidate = path.resolve(getBaseRecordingsDir(), rec.local_mp3_path);
                        if (candidate.startsWith(getBaseRecordingsDir()) && fs.existsSync(candidate)) {
                            sourcePath = candidate;
                        }
                    }
                    if (!sourcePath && rec.audio_url) {
                        const dlRes = await fetch(rec.audio_url);
                        if (dlRes.ok) {
                            tempDownload = path.join(os.tmpdir(), `dc_src_${Date.now()}_${Math.random().toString(36).slice(2)}.mp3`);
                            fs.writeFileSync(tempDownload, Buffer.from(await dlRes.arrayBuffer()));
                            sourcePath = tempDownload;
                        }
                    }
                    if (!sourcePath) {
                        return sendJson(res, 404, { error: 'No audio file available for MP3 export. Choose Markdown, Text, HTML, or JSON excerpt instead.' });
                    }

                    const outPath = path.join(os.tmpdir(), `dc_clip_${Date.now()}_${Math.random().toString(36).slice(2)}.mp3`);
                    try {
                        await trimAudioWithFfmpeg(sourcePath, outPath, ranges);
                        const buf = fs.readFileSync(outPath);
                        res.writeHead(200, {
                            'Content-Type': 'audio/mpeg',
                            'Content-Length': buf.length,
                            'Content-Disposition': `attachment; filename="${slug}-clip.mp3"`
                        });
                        return res.end(buf);
                    } finally {
                        try { if (fs.existsSync(outPath)) fs.unlinkSync(outPath); } catch {}
                        try { if (tempDownload && fs.existsSync(tempDownload)) fs.unlinkSync(tempDownload); } catch {}
                    }
                }

                if (fmt === 'json') {
                    const payload = {
                        recordingId: rec.id,
                        title: clipTitle,
                        ranges,
                        totalClipSec,
                        ...(includeSummary ? { overview: rec.overview, analysis: rec.analysis } : {}),
                        ...(includeBookmarks ? { markers: filteredMarkers } : {}),
                        ...(includeTranscript ? { segments: filteredSegments, transcript: filteredTranscript } : {})
                    };
                    const jsonStr = JSON.stringify(payload, null, 2);
                    res.writeHead(200, {
                        'Content-Type': 'application/json; charset=utf-8',
                        'Content-Disposition': `attachment; filename="${slug}-clip.json"`
                    });
                    return res.end(jsonStr);
                }

                if (fmt === 'txt') {
                    const lines = [
                        clipTitle,
                        `Ranges: ${rangeSummary} (${formatTimestamp(totalClipSec)})`,
                        `Channel: #${rec.channel_name || 'Voice Channel'}`,
                        ''
                    ];
                    if (includeSummary && rec.overview) {
                        lines.push('--- Summary ---', rec.overview, '');
                    }
                    if (includeBookmarks && filteredMarkers.length > 0) {
                        lines.push('--- Bookmarks ---');
                        for (const m of filteredMarkers) {
                            lines.push(`[${m.timestamp_str}] ${m.label}${m.note ? ` — ${m.note}` : ''}`);
                        }
                        lines.push('');
                    }
                    if (includeTranscript) {
                        lines.push('--- Transcript Excerpt ---', filteredTranscript || '(No transcript lines in selected range)');
                    }
                    res.writeHead(200, {
                        'Content-Type': 'text/plain; charset=utf-8',
                        'Content-Disposition': `attachment; filename="${slug}-clip.txt"`
                    });
                    return res.end(lines.join('\n'));
                }

                if (fmt === 'md') {
                    const parts = [
                        `# ${clipTitle}`,
                        '',
                        `- **Selected Ranges:** ${rangeSummary}`,
                        `- **Excerpt Duration:** ${formatTimestamp(totalClipSec)}`,
                        `- **Channel:** #${rec.channel_name || 'Voice Channel'}`
                    ];
                    if (includeSummary && rec.overview) {
                        parts.push('', '## Overview', rec.overview);
                    }
                    if (includeBookmarks && filteredMarkers.length > 0) {
                        parts.push('', '## Bookmarks in Excerpt');
                        for (const m of filteredMarkers) {
                            parts.push(`- \`${m.timestamp_str}\` **${m.label}**${m.note ? ` — ${m.note}` : ''}`);
                        }
                    }
                    if (includeTranscript) {
                        parts.push('', '## Transcript Excerpt', '', filteredTranscript || '*No transcript segments inside the selected range.*');
                    }
                    res.writeHead(200, {
                        'Content-Type': 'text/markdown; charset=utf-8',
                        'Content-Disposition': `attachment; filename="${slug}-clip.md"`
                    });
                    return res.end(parts.join('\n') + '\n');
                }

                // HTML excerpt report
                const guildName = client?.guilds?.cache?.get(rec.guild_id)?.name || rec.guild_id;
                const html = generateHtmlReport({
                    analysis: includeSummary ? { ...(rec.analysis || {}), title: clipTitle } : { title: clipTitle, overview: `Excerpt (${rangeSummary})` },
                    segments: includeTranscript ? filteredSegments : [],
                    transcript: includeTranscript ? filteredTranscript : '',
                    participantNames: [...new Set(filteredSegments.map(s => s.speaker).filter(Boolean))],
                    durationStr: formatTimestamp(totalClipSec),
                    durationSec: Math.max(1, totalClipSec),
                    channelName: rec.channel_name || 'Voice Channel',
                    guildName,
                    recordedAt: new Date(rec.recorded_at),
                    markers: filteredMarkers.map(m => ({
                        timestampSec: m.timestamp_sec,
                        timestampStr: m.timestamp_str,
                        label: m.note ? `${m.label} — ${m.note}` : m.label,
                        markedBy: m.marked_by
                    })),
                    pauseCount: 0,
                    audioUrl: rec.audio_url || null,
                    providerName: rec.ai_provider || ''
                });
                res.writeHead(200, {
                    'Content-Type': 'text/html; charset=utf-8',
                    'Content-Disposition': `attachment; filename="${slug}-clip.html"`
                });
                return res.end(html);
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (sub === 'markers' && method === 'POST') {
            try {
                const body = await readJsonBody(req);
                const timestampSec = Math.max(0, Number(body.timestampSec) || 0);
                const label = String(body.label || '').trim();
                if (!label) return sendJson(res, 400, { error: 'Marker label is required' });
                const authorName = session.user?.name || String(body.markedBy || 'Web Panel');
                const created = await db.addRecordingMarker(recId, {
                    timestampSec,
                    timestampStr: formatTimestamp(timestampSec),
                    label,
                    note: String(body.note || '').trim(),
                    pinned: Boolean(body.pinned),
                    markedBy: authorName.slice(0, 64),
                    markedById: session.discordUserId || null
                });
                if (!created) return sendJson(res, 404, { error: 'Recording not found' });
                return sendJson(res, 201, created);
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (sub === 'markers' && subId && method === 'PATCH') {
            try {
                const body = await readJsonBody(req);
                const patch = {};
                if (body.label !== undefined) patch.label = body.label;
                if (body.note !== undefined) patch.note = body.note;
                if (body.pinned !== undefined) patch.pinned = Boolean(body.pinned);
                if (body.timestampSec !== undefined) {
                    const sec = Math.max(0, Number(body.timestampSec) || 0);
                    patch.timestampSec = sec;
                    patch.timestampStr = formatTimestamp(sec);
                }
                const updated = await db.updateRecordingMarker(recId, Number(subId), patch);
                if (!updated) return sendJson(res, 404, { error: 'Marker not found' });
                return sendJson(res, 200, updated);
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        if (sub === 'markers' && subId && method === 'DELETE') {
            const ok = await db.deleteRecordingMarker(recId, Number(subId));
            return sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'Marker not found' });
        }
    }

    // ---- Per-Guild Routes: /api/guilds/:guildId/... ----
    const guildMatch = pathname.match(/^\/api\/guilds\/([^/]+)\/(.+)$/);
    if (guildMatch) {
        const guildId = decodeURIComponent(guildMatch[1]);
        const rest = guildMatch[2];

        if (!auth.canAccessGuild(allowedGuildIds, guildId)) {
            return sendJson(res, 403, { error: 'Forbidden: you do not manage this server' });
        }

        const guild = client?.guilds?.cache?.get(guildId) || null;

        // Channels list for dropdowns
        if (rest === 'channels' && method === 'GET') {
            if (!guild) return sendJson(res, 200, { voice: [], text: [], categories: [] });

            const voice = [];
            const text = [];
            const categories = [];

            for (const [, ch] of guild.channels.cache) {
                if (ch.type === ChannelType.GuildVoice) {
                    voice.push({ id: ch.id, name: ch.name, parentId: ch.parentId, parentName: ch.parent?.name || null });
                } else if ([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread].includes(ch.type)) {
                    text.push({ id: ch.id, name: ch.name, isThread: ch.isThread(), parentId: ch.parentId });
                } else if (ch.type === ChannelType.GuildCategory) {
                    categories.push({ id: ch.id, name: ch.name });
                }
            }

            return sendJson(res, 200, {
                voice: voice.sort((a, b) => a.name.localeCompare(b.name)),
                text: text.sort((a, b) => a.name.localeCompare(b.name)),
                categories: categories.sort((a, b) => a.name.localeCompare(b.name))
            });
        }

        // Guild config GET
        if (rest === 'config' && method === 'GET') {
            const cfg = await db.loadGuildConfig(guildId);
            const blacklist = [];
            const rl = client?.channelManager?.rateLimiter;
            if (rl?.blacklist) {
                const prefix = `${guildId}:`;
                for (const [k, exp] of rl.blacklist) {
                    if (k.startsWith(prefix) && exp > Date.now()) {
                        blacklist.push({ userId: k.slice(prefix.length), expiresAt: exp });
                    }
                }
            }
            return sendJson(res, 200, { ...cfg, blacklist, s3Configured: isS3Configured() });
        }

        // Guild config PUT
        if (rest === 'config' && method === 'PUT') {
            try {
                const body = await readJsonBody(req);
                const current = await db.loadGuildConfig(guildId);

                if (body.language !== undefined) {
                    if (body.language && !SUPPORTED_LOCALES.includes(body.language)) {
                        return sendJson(res, 400, { error: 'Unsupported language code' });
                    }
                    current.language = body.language || null;
                }

                if (body.recording !== undefined) {
                    if (body.recording === null || !body.recording.voiceChannelId) {
                        current.recording = null;
                    } else {
                        current.recording = {
                            voiceChannelId: String(body.recording.voiceChannelId),
                            channelId: body.recording.channelId ? String(body.recording.channelId) : null,
                            threadId: body.recording.threadId ? String(body.recording.threadId) : null
                        };
                    }
                }

                if (body.recordingStorage !== undefined) {
                    const validModes = ['catbox', 's3', 's3-local', 'discord', 'local', 'both'];
                    const mode = validModes.includes(body.recordingStorage.mode) ? body.recordingStorage.mode : 'catbox';
                    if ((mode === 's3' || mode === 's3-local') && !isS3Configured()) {
                        return sendJson(res, 400, { error: 'S3 storage env vars are not configured on the server' });
                    }
                    const folder = body.recordingStorage.folder ? sanitizeFolderName(body.recordingStorage.folder) : null;
                    current.recordingStorage = { mode, folder };
                }

                if (body.settings && typeof body.settings === 'object') {
                    const s = body.settings;
                    current.settings = {
                        ...current.settings,
                        ...(s.officeNameFormat ? { officeNameFormat: String(s.officeNameFormat).slice(0, 80) } : {}),
                        ...(s.officeUserLimit !== undefined ? { officeUserLimit: Math.min(99, Math.max(0, Number(s.officeUserLimit) || 0)) } : {}),
                        ...(s.officeDeleteDelayMs !== undefined ? { officeDeleteDelayMs: Math.min(60000, Math.max(1000, Number(s.officeDeleteDelayMs) || 5000)) } : {}),
                        ...(s.skeletonMinAvailable !== undefined ? { skeletonMinAvailable: Math.min(5, Math.max(1, Number(s.skeletonMinAvailable) || 1)) } : {}),
                        ...(s.skeletonMaxPerTemplate !== undefined ? { skeletonMaxPerTemplate: Math.min(30, Math.max(1, Number(s.skeletonMaxPerTemplate) || 10)) } : {}),
                        ...(s.skeletonDeleteDelayMs !== undefined ? { skeletonDeleteDelayMs: Math.min(60000, Math.max(1000, Number(s.skeletonDeleteDelayMs) || 3000)) } : {}),
                        ...(s.skeletonNameFormat !== undefined && String(s.skeletonNameFormat).includes('{baseName}')
                            ? { skeletonNameFormat: String(s.skeletonNameFormat).trim().slice(0, 80) }
                            : {}),
                        ...(s.rateMaxPerMin !== undefined ? { rateMaxPerMin: Math.min(60, Math.max(1, Number(s.rateMaxPerMin) || 10)) } : {}),
                        ...(s.rateUserCooldownMs !== undefined ? { rateUserCooldownMs: Math.min(120000, Math.max(1000, Number(s.rateUserCooldownMs) || 10000)) } : {}),
                        ...(s.rateGlobalCooldownMs !== undefined ? { rateGlobalCooldownMs: Math.min(30000, Math.max(500, Number(s.rateGlobalCooldownMs) || 2000)) } : {}),
                        ...(s.antiAbuseBlacklistMs !== undefined ? { antiAbuseBlacklistMs: Math.min(3600000, Math.max(10000, Number(s.antiAbuseBlacklistMs) || 300000)) } : {})
                    };
                }

                await db.saveGuildConfig(guildId, current);
                db.logVoiceEvent(guildId, 'config_updated', {
                    userId: session.discordUserId || null,
                    meta: {
                        actor: session.user?.name || 'Web Panel',
                        language: current.language,
                        storageMode: current.recordingStorage?.mode,
                        skeletonNameFormat: current.settings?.skeletonNameFormat
                    }
                });

                // Apply live into bot state
                if (client?.getGuildState) {
                    const st = client.getGuildState(guildId);
                    st.language = current.language;
                    st.recordingConfig = current.recording;
                    st.recordingStorage = current.recordingStorage;
                    st.settings = { ...st.settings, ...current.settings };
                }

                return sendJson(res, 200, { ok: true, config: current });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        // Office triggers add/remove
        if (rest === 'triggers' && method === 'POST') {
            try {
                const body = await readJsonBody(req);
                if (!body.channelId) return sendJson(res, 400, { error: 'channelId is required' });
                const fmt = body.nameFormat ? String(body.nameFormat).trim().slice(0, 80) : null;
                if (client?.channelManager) {
                    await client.channelManager.addOfficeTrigger(String(body.channelId), guildId, fmt);
                } else {
                    const cfg = await db.loadGuildConfig(guildId);
                    cfg.offices.triggers = cfg.offices.triggers.filter(t => t.channelId !== String(body.channelId));
                    cfg.offices.triggers.push({ channelId: String(body.channelId), nameFormat: fmt });
                    await db.saveGuildConfig(guildId, cfg);
                }
                return sendJson(res, 201, { ok: true });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        const delTrigger = rest.match(/^triggers\/([^/]+)$/);
        if (delTrigger && method === 'DELETE') {
            const channelId = decodeURIComponent(delTrigger[1]);
            if (client?.channelManager) {
                await client.channelManager.removeOfficeTrigger(channelId, guildId);
            } else {
                const cfg = await db.loadGuildConfig(guildId);
                cfg.offices.triggers = cfg.offices.triggers.filter(t => t.channelId !== channelId);
                await db.saveGuildConfig(guildId, cfg);
            }
            return sendJson(res, 200, { ok: true });
        }

        // Skeleton templates add/remove
        if (rest === 'templates' && method === 'POST') {
            try {
                const body = await readJsonBody(req);
                if (!body.templateId) return sendJson(res, 400, { error: 'templateId is required' });
                if (client?.channelManager) {
                    await client.channelManager.addSkeletonTemplate(String(body.templateId), guildId);
                } else {
                    const cfg = await db.loadGuildConfig(guildId);
                    if (!cfg.skeletons.some(s => s.templateId === String(body.templateId))) {
                        cfg.skeletons.push({ templateId: String(body.templateId) });
                        await db.saveGuildConfig(guildId, cfg);
                    }
                }
                return sendJson(res, 201, { ok: true });
            } catch (err) {
                return sendJson(res, 400, { error: err.message });
            }
        }

        const delTemplate = rest.match(/^templates\/([^/]+)$/);
        if (delTemplate && method === 'DELETE') {
            const templateId = decodeURIComponent(delTemplate[1]);
            if (client?.channelManager) {
                await client.channelManager.removeSkeletonTemplate(templateId, guildId);
            } else {
                const cfg = await db.loadGuildConfig(guildId);
                cfg.skeletons = cfg.skeletons.filter(s => s.templateId !== templateId);
                await db.saveGuildConfig(guildId, cfg);
            }
            return sendJson(res, 200, { ok: true });
        }

        // Blacklist unban
        const delBl = rest.match(/^blacklist\/([^/]+)$/);
        if (delBl && method === 'DELETE') {
            const userId = decodeURIComponent(delBl[1]);
            client?.channelManager?.rateLimiter?.removeFromBlacklist(userId, guildId);
            db.logVoiceEvent(guildId, 'user_unbanned', {
                userId,
                meta: { actor: session.user?.name || 'Web Panel' }
            });
            return sendJson(res, 200, { ok: true });
        }

        // Live voice state
        if (rest === 'live' && method === 'GET') {
            const st = client?.getGuildState ? client.getGuildState(guildId) : null;
            const offices = [];
            const skeletons = [];

            if (st && guild) {
                for (const [channelId, data] of st.offices) {
                    const ch = guild.channels.cache.get(channelId);
                    if (!ch) continue;
                    const { isConnectLocked, isViewHidden } = getOfficeLockState(ch);
                    const owner = guild.members.cache.get(data.ownerId);
                    offices.push({
                        channelId,
                        name: ch.name,
                        ownerId: data.ownerId,
                        ownerName: owner?.displayName || data.ownerId,
                        userLimit: ch.userLimit,
                        memberCount: ch.members.size,
                        members: ch.members.map(m => ({ id: m.id, name: m.displayName })),
                        isConnectLocked,
                        isViewHidden,
                        createdAt: data.createdAt
                    });
                }

                for (const [channelId, data] of st.skeletons) {
                    const ch = guild.channels.cache.get(channelId);
                    if (!ch) continue;
                    skeletons.push({
                        channelId,
                        name: ch.name,
                        templateId: data.templateId,
                        number: data.number,
                        memberCount: ch.members.size,
                        userLimit: ch.userLimit
                    });
                }
            }

            const vr = st?.voiceRecorder;
            const recording = vr?.isRecording()
                ? {
                    active: true,
                    paused: vr.isPaused(),
                    channelId: vr.getActiveChannelId(),
                    channelName: vr.activeVoiceChannelName,
                    mode: vr.getMode(),
                    durationStr: vr.getRecordingDuration(),
                    elapsedSec: Math.floor(vr.getEffectiveElapsedMs() / 1000),
                    participants: vr.getParticipants(),
                    markers: vr.getMarkers()
                }
                : { active: false };

            return sendJson(res, 200, { offices, skeletons, recording });
        }

        // Live office actions
        const officeAct = rest.match(/^offices\/([^/]+)\/action$/);
        if (officeAct && method === 'POST') {
            if (!guild) return sendJson(res, 404, { error: 'Guild not connected' });
            const channelId = decodeURIComponent(officeAct[1]);
            const st = client.getGuildState(guildId);
            const officeData = st.offices.get(channelId);
            const channel = guild.channels.cache.get(channelId);
            if (!officeData || !channel) return sendJson(res, 404, { error: 'Active office not found' });

            try {
                const body = await readJsonBody(req);
                if (body.action === 'lock') {
                    const resLock = await toggleOfficeLock(client, guildId, channel, 'connect');
                    return sendJson(res, resLock.ok ? 200 : 400, resLock);
                }
                if (body.action === 'hide') {
                    const resHide = await toggleOfficeLock(client, guildId, channel, 'view');
                    return sendJson(res, resHide.ok ? 200 : 400, resHide);
                }
                if (body.action === 'rename') {
                    const resRename = await renameOffice(client, guildId, channel, officeData, String(body.value || '').trim());
                    return sendJson(res, resRename.ok ? 200 : 400, resRename);
                }
                if (body.action === 'limit') {
                    const resLimit = await setOfficeLimit(client, guildId, channel, Math.min(99, Math.max(0, Number(body.value) || 0)));
                    return sendJson(res, resLimit.ok ? 200 : 400, resLimit);
                }
                if (body.action === 'delete') {
                    await channel.delete('Removed from Web Panel');
                    st.offices.delete(channelId);
                    db.logVoiceEvent(guildId, 'office_deleted', { channelId });
                    return sendJson(res, 200, { ok: true });
                }
                return sendJson(res, 400, { error: 'Unknown office action' });
            } catch (err) {
                return sendJson(res, 500, { error: err.message });
            }
        }

        // Live recording control (start, pause, resume, stop, mark)
        if (rest === 'recording/control' && method === 'POST') {
            if (!guild) return sendJson(res, 404, { error: 'Guild not connected' });
            try {
                const body = await readJsonBody(req);
                const recorder = client.getVoiceRecorder(guildId);
                const st = client.getGuildState(guildId);

                if (body.action === 'start') {
                    if (recorder.isBusy()) return sendJson(res, 409, { error: 'A recording is already active in this server' });
                    const vc = guild.channels.cache.get(String(body.channelId || ''));
                    if (!vc || vc.type !== ChannelType.GuildVoice) return sendJson(res, 400, { error: 'Valid voice channel required' });
                    const logId = body.logChannelId || st.recordingConfig?.threadId || st.recordingConfig?.channelId;
                    const ok = await recorder.startRecording(vc, { logChannelId: logId, mode: 'on-demand' });
                    return sendJson(res, ok ? 200 : 500, { ok });
                }
                if (body.action === 'pause') {
                    const r = await recorder.pauseRecording();
                    return sendJson(res, r.ok ? 200 : 400, r);
                }
                if (body.action === 'resume') {
                    const r = await recorder.resumeRecording();
                    return sendJson(res, r.ok ? 200 : 400, r);
                }
                if (body.action === 'mark') {
                    const m = recorder.addMarker({
                        label: body.label || '',
                        note: body.note || '',
                        pinned: Boolean(body.pinned),
                        userId: session.discordUserId || null,
                        displayName: session.user?.name || 'Web Panel'
                    });
                    return sendJson(res, m ? 201 : 400, m || { error: 'No active recording' });
                }
                if (body.action === 'update_mark') {
                    const m = recorder.updateMarker(Number(body.index), {
                        label: body.label,
                        note: body.note,
                        pinned: body.pinned
                    });
                    return sendJson(res, m ? 200 : 400, m || { error: 'Live marker not found' });
                }
                if (body.action === 'stop') {
                    if (!recorder.isRecording()) return sendJson(res, 400, { error: 'No active recording' });
                    const destId = recorder.targetLogChannelId || st.recordingConfig?.threadId || st.recordingConfig?.channelId;
                    recorder.stopRecording(destId).catch(err => console.error('[WebPanel] Stop recording error:', err));
                    return sendJson(res, 200, { ok: true });
                }
                return sendJson(res, 400, { error: 'Unknown recording action' });
            } catch (err) {
                return sendJson(res, 500, { error: err.message });
            }
        }
    }

    return sendJson(res, 404, { error: 'API route not found' });
}

module.exports = { handleApiRequest };
