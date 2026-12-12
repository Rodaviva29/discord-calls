const crypto = require('crypto');
const { Client, GatewayIntentBits, ActivityType } = require('discord.js');
const VoiceRecorder = require('./VoiceRecorder');
const db = require('../db/database');

function deriveKey() {
    const raw = process.env.WORKER_ENCRYPTION_KEY
        || process.env.BETTER_AUTH_SECRET
        || process.env.DISCORD_TOKEN
        || 'discord-calls-local-dev-key';
    return crypto.createHash('sha256').update(raw).digest();
}

function encryptToken(plain) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(), iv);
    const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptToken(payload) {
    if (!payload) return '';
    if (payload.startsWith('sim:')) return payload;
    const parts = String(payload).split(':');
    if (parts.length !== 3) return '';
    try {
        const [ivHex, tagHex, dataHex] = parts;
        const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(), Buffer.from(ivHex, 'hex'));
        decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
        return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
    } catch {
        return '';
    }
}

function formatDurationMs(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function formatTsSec(sec) {
    const total = Math.max(0, Math.floor(sec));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

class MultiBotOrchestrator {
    /**
     * @param {import('discord.js').Client} primaryClient
     * @param {{ simulationMode?: boolean }} [options]
     */
    constructor(primaryClient, options = {}) {
        this.primaryClient = primaryClient;
        this.simulationMode = Boolean(options.simulationMode);
        /** @type {Map<string, { id: string, label: string, tokenEnc: string, autoStart: boolean, status: string, error: string|null, botUserId: string|null, botTag: string|null, avatarUrl: string|null, client: any, recorders: Map<string, any>, simSessions: Map<string, any> }>} */
        this.workers = new Map();
    }

    async bootFromDb() {
        try {
            const rows = await db.listWorkerBots();
            for (const row of rows) {
                this.workers.set(row.id, {
                    id: row.id,
                    label: row.label,
                    tokenEnc: row.token_enc,
                    autoStart: Boolean(row.auto_start),
                    status: 'offline',
                    error: null,
                    botUserId: row.bot_user_id || null,
                    botTag: row.bot_tag || null,
                    avatarUrl: row.avatar_url || null,
                    client: null,
                    recorders: new Map(),
                    simSessions: new Map()
                });
            }

            // Optional env var auto-registration: WORKER_BOT_TOKENS=tok1,tok2
            const envTokens = (process.env.WORKER_BOT_TOKENS || '')
                .split(',')
                .map(s => s.trim())
                .filter(Boolean);
            for (let i = 0; i < envTokens.length; i++) {
                const envId = `env_worker_${i + 1}`;
                if (!this.workers.has(envId)) {
                    await this.registerWorker({
                        id: envId,
                        label: `Recorder Worker #${i + 1}`,
                        token: envTokens[i],
                        autoStart: true,
                        startNow: false
                    });
                }
            }

            // Auto-start workers flagged autoStart
            for (const w of this.workers.values()) {
                if (w.autoStart) {
                    this.startWorker(w.id).catch(err => {
                        console.warn(`[Orchestrator] Worker ${w.label} failed auto-start: ${err.message}`);
                    });
                }
            }
        } catch (err) {
            console.warn('[Orchestrator] Boot skipped:', err.message);
        }
    }

    async registerWorker({ id, label, token, autoStart = true, startNow = true }) {
        const cleanLabel = String(label || `Recorder Worker #${this.workers.size + 1}`).trim().slice(0, 64);
        const cleanToken = String(token || '').trim();

        if (!cleanToken && !this.simulationMode) {
            throw new Error('Discord bot token is required to spawn a worker bot');
        }

        const isSim = this.simulationMode && (!cleanToken || cleanToken.startsWith('sim:'));
        const tokenEnc = isSim ? `sim:${crypto.randomBytes(6).toString('hex')}` : encryptToken(cleanToken);
        const workerId = id || `bot_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const simTag = isSim ? `${cleanLabel.replace(/\s+/g, '')}#${String(1000 + this.workers.size + 1).slice(-4)}` : null;

        const saved = await db.saveWorkerBot({
            id: workerId,
            label: cleanLabel,
            tokenEnc,
            botUserId: isSim ? `sim_u_${workerId}` : null,
            botTag: simTag,
            avatarUrl: null,
            autoStart: Boolean(autoStart)
        });

        const entry = {
            id: saved.id,
            label: saved.label,
            tokenEnc,
            autoStart: Boolean(autoStart),
            status: 'offline',
            error: null,
            botUserId: saved.bot_user_id || null,
            botTag: saved.bot_tag || null,
            avatarUrl: saved.avatar_url || null,
            client: null,
            recorders: new Map(),
            simSessions: new Map()
        };
        this.workers.set(entry.id, entry);

        if (startNow) {
            await this.startWorker(entry.id);
        }

        return this.serializeWorker(entry, null);
    }

    async startWorker(workerId) {
        const w = this.workers.get(workerId);
        if (!w) throw new Error('Worker bot not found');
        if (w.status === 'online' || w.status === 'connecting') return this.serializeWorker(w, null);

        if (this.simulationMode || w.tokenEnc.startsWith('sim:')) {
            w.status = 'online';
            w.error = null;
            if (!w.botTag) w.botTag = `${w.label.replace(/\s+/g, '')}#${String(1000 + this.workers.size).slice(-4)}`;
            return this.serializeWorker(w, null);
        }

        const token = decryptToken(w.tokenEnc);
        if (!token) {
            w.status = 'error';
            w.error = 'Could not decrypt worker bot token';
            throw new Error(w.error);
        }

        w.status = 'connecting';
        w.error = null;

        const workerClient = new Client({
            intents: [
                GatewayIntentBits.Guilds,
                GatewayIntentBits.GuildVoiceStates,
                GatewayIntentBits.GuildMembers
            ]
        });

        // Delegate per-guild settings/language/storage from primary client
        workerClient.getGuildState = (guildId) => this.primaryClient.getGuildState(guildId);

        try {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Worker bot login timed out after 15s')), 15000);
                workerClient.once('clientReady', () => {
                    clearTimeout(timer);
                    resolve();
                });
                workerClient.once('error', (err) => {
                    clearTimeout(timer);
                    reject(err);
                });
                workerClient.login(token).catch((err) => {
                    clearTimeout(timer);
                    reject(err);
                });
            });

            workerClient.user?.setActivity('multi-room recording', { type: ActivityType.Listening });
            w.client = workerClient;
            w.status = 'online';
            w.botUserId = workerClient.user?.id || null;
            w.botTag = workerClient.user?.tag || w.label;
            w.avatarUrl = workerClient.user?.displayAvatarURL?.({ size: 64 }) || null;
            await db.updateWorkerBotMeta(w.id, {
                botUserId: w.botUserId,
                botTag: w.botTag,
                avatarUrl: w.avatarUrl
            }).catch(() => {});

            console.log(`[Orchestrator] Worker "${w.label}" online as ${w.botTag}`);
            return this.serializeWorker(w, null);
        } catch (err) {
            w.status = 'error';
            w.error = err.message || 'Login failed';
            try { workerClient.destroy(); } catch {}
            w.client = null;
            throw err;
        }
    }

    async stopWorker(workerId) {
        const w = this.workers.get(workerId);
        if (!w) throw new Error('Worker bot not found');

        // Finalize any active recordings on this worker
        for (const [gid, rec] of w.recorders) {
            if (rec?.isRecording?.()) {
                const st = this.primaryClient.getGuildState(gid);
                const dest = rec.targetLogChannelId || st?.recordingConfig?.threadId || st?.recordingConfig?.channelId;
                await rec.stopRecording(dest).catch(() => {});
            }
        }
        w.recorders.clear();
        w.simSessions.clear();

        if (w.client) {
            try { w.client.destroy(); } catch {}
            w.client = null;
        }
        w.status = 'offline';
        w.error = null;
        return this.serializeWorker(w, null);
    }

    async removeWorker(workerId) {
        if (!this.workers.has(workerId)) return false;
        await this.stopWorker(workerId).catch(() => {});
        this.workers.delete(workerId);
        return db.deleteWorkerBot(workerId);
    }

    getPrimaryRecording(guildId) {
        const st = this.primaryClient?.guildState?.get(guildId);
        const rec = st?.voiceRecorder;
        if (!rec || !rec.isRecording()) return null;
        const g = this.primaryClient?.guilds?.cache?.get(guildId);
        return {
            sessionKey: `primary:${guildId}`,
            workerId: 'primary',
            workerLabel: 'Primary Bot',
            botTag: this.primaryClient?.user?.tag || 'Primary Bot',
            guildId,
            guildName: g?.name || guildId,
            channelId: rec.getActiveChannelId?.() || null,
            channelName: rec.activeVoiceChannelName || 'Voice Channel',
            paused: Boolean(rec.isPaused?.()),
            durationStr: rec.getRecordingDuration?.() || '0h 00m 00s',
            elapsedSec: Math.floor((rec.getEffectiveElapsedMs?.() || 0) / 1000),
            participants: (rec.getParticipants?.() || []).length,
            markers: (rec.getMarkers?.() || []).length,
            liveMarkers: rec.getMarkers?.() || []
        };
    }

    getWorkerRecording(worker, guildId) {
        const sim = worker.simSessions.get(guildId);
        if (sim) {
            const elapsedMs = sim.paused
                ? sim.pausedAt - sim.startedAt - sim.totalPausedMs
                : Date.now() - sim.startedAt - sim.totalPausedMs;
            return {
                sessionKey: `${worker.id}:${guildId}`,
                workerId: worker.id,
                workerLabel: worker.label,
                botTag: worker.botTag || worker.label,
                guildId,
                guildName: sim.guildName,
                channelId: sim.channelId,
                channelName: sim.channelName,
                paused: sim.paused,
                durationStr: formatDurationMs(elapsedMs),
                elapsedSec: Math.max(0, Math.floor(elapsedMs / 1000)),
                participants: sim.participants,
                markers: sim.markers.length,
                liveMarkers: sim.markers
            };
        }

        const rec = worker.recorders.get(guildId);
        if (!rec || !rec.isRecording()) return null;
        const g = worker.client?.guilds?.cache?.get(guildId) || this.primaryClient?.guilds?.cache?.get(guildId);
        return {
            sessionKey: `${worker.id}:${guildId}`,
            workerId: worker.id,
            workerLabel: worker.label,
            botTag: worker.botTag || worker.label,
            guildId,
            guildName: g?.name || guildId,
            channelId: rec.getActiveChannelId?.() || null,
            channelName: rec.activeVoiceChannelName || 'Voice Channel',
            paused: Boolean(rec.isPaused?.()),
            durationStr: rec.getRecordingDuration?.() || '0h 00m 00s',
            elapsedSec: Math.floor((rec.getEffectiveElapsedMs?.() || 0) / 1000),
            participants: (rec.getParticipants?.() || []).length,
            markers: (rec.getMarkers?.() || []).length,
            liveMarkers: rec.getMarkers?.() || []
        };
    }

    getAllActiveSessions(allowedGuildIds = null, requestedGuildId = null) {
        const canSee = (gid) => {
            if (requestedGuildId && gid !== requestedGuildId) return false;
            if (allowedGuildIds === null) return true;
            return Array.isArray(allowedGuildIds) && allowedGuildIds.includes(gid);
        };

        const sessions = [];
        if (this.primaryClient?.guildState) {
            for (const gid of this.primaryClient.guildState.keys()) {
                if (!canSee(gid)) continue;
                const s = this.getPrimaryRecording(gid);
                if (s) sessions.push(s);
            }
        }
        for (const w of this.workers.values()) {
            const gids = new Set([...w.recorders.keys(), ...w.simSessions.keys()]);
            for (const gid of gids) {
                if (!canSee(gid)) continue;
                const s = this.getWorkerRecording(w, gid);
                if (s) sessions.push(s);
            }
        }
        return sessions;
    }

    serializeWorker(w, allowedGuildIds) {
        const activeSessions = [];
        const gids = new Set([...w.recorders.keys(), ...w.simSessions.keys()]);
        for (const gid of gids) {
            if (allowedGuildIds !== null && Array.isArray(allowedGuildIds) && !allowedGuildIds.includes(gid)) continue;
            const s = this.getWorkerRecording(w, gid);
            if (s) activeSessions.push(s);
        }
        const guildIds = this.simulationMode || w.tokenEnc.startsWith('sim:')
            ? [...(this.primaryClient?.guilds?.cache?.keys() || [])]
            : [...(w.client?.guilds?.cache?.keys() || [])];

        return {
            id: w.id,
            isPrimary: false,
            label: w.label,
            botUserId: w.botUserId,
            botTag: w.botTag || w.label,
            avatarUrl: w.avatarUrl,
            status: w.status,
            error: w.error,
            autoStart: w.autoStart,
            simulated: this.simulationMode || w.tokenEnc.startsWith('sim:'),
            guildCount: guildIds.length,
            guildIds,
            activeSessions
        };
    }

    getFleetSnapshot(allowedGuildIds = null, requestedGuildId = null) {
        const primarySessions = this.getAllActiveSessions(allowedGuildIds, requestedGuildId)
            .filter(s => s.workerId === 'primary');
        const primaryGuildIds = [...(this.primaryClient?.guilds?.cache?.keys() || [])];

        const primaryEntry = {
            id: 'primary',
            isPrimary: true,
            label: 'Primary Bot',
            botUserId: this.primaryClient?.user?.id || null,
            botTag: this.primaryClient?.user?.tag || 'Offline',
            avatarUrl: this.primaryClient?.user?.displayAvatarURL?.({ size: 64 }) || null,
            status: this.primaryClient?.user?.tag ? 'online' : 'offline',
            error: null,
            autoStart: true,
            simulated: this.simulationMode,
            guildCount: primaryGuildIds.length,
            guildIds: primaryGuildIds,
            activeSessions: primarySessions
        };

        const workerEntries = [...this.workers.values()].map(w => this.serializeWorker(w, allowedGuildIds));
        const bots = [primaryEntry, ...workerEntries];
        const activeSessions = this.getAllActiveSessions(allowedGuildIds, requestedGuildId);
        const onlineBots = bots.filter(b => b.status === 'online').length;
        const busyBots = bots.filter(b => {
            if (requestedGuildId) return b.activeSessions.some(s => s.guildId === requestedGuildId);
            return b.activeSessions.length > 0;
        }).length;

        return {
            simulationMode: this.simulationMode,
            bots,
            activeSessions,
            summary: {
                totalBots: bots.length,
                onlineBots,
                busyBots,
                idleBots: Math.max(0, onlineBots - busyBots),
                activeRecordings: activeSessions.length
            }
        };
    }

    async startChannelRecording({ guildId, channelId, workerId = 'auto', logChannelId = null }) {
        if (!guildId || !channelId) throw new Error('guildId and channelId are required');

        // Ensure channel is not already being recorded by any bot in the fleet
        const existing = this.getAllActiveSessions(null, guildId).find(s => s.channelId === channelId);
        if (existing) {
            throw new Error(`#${existing.channelName} is already being recorded by ${existing.workerLabel}`);
        }

        const primaryGuild = this.primaryClient?.guilds?.cache?.get(guildId);
        const primaryChannel = primaryGuild?.channels?.cache?.get(channelId);
        const channelName = primaryChannel?.name || channelId;
        const guildName = primaryGuild?.name || guildId;

        const isBotBusyInGuild = (id) => {
            if (id === 'primary') return Boolean(this.getPrimaryRecording(guildId));
            const w = this.workers.get(id);
            return Boolean(w && this.getWorkerRecording(w, guildId));
        };

        let chosenId = workerId && workerId !== 'auto' ? workerId : null;
        if (chosenId) {
            if (chosenId !== 'primary' && !this.workers.has(chosenId)) {
                throw new Error('Selected worker bot not found');
            }
            if (chosenId !== 'primary' && this.workers.get(chosenId).status !== 'online') {
                throw new Error('Selected worker bot is offline — start it first');
            }
            if (isBotBusyInGuild(chosenId)) {
                throw new Error('Selected bot is already recording another voice channel in this server');
            }
        } else {
            // Auto-assign first online & idle bot in this guild
            if (this.primaryClient?.user?.tag && !isBotBusyInGuild('primary')) {
                chosenId = 'primary';
            } else {
                for (const w of this.workers.values()) {
                    if (w.status !== 'online') continue;
                    if (!this.simulationMode && !w.tokenEnc.startsWith('sim:') && !w.client?.guilds?.cache?.has(guildId)) continue;
                    if (!isBotBusyInGuild(w.id)) {
                        chosenId = w.id;
                        break;
                    }
                }
            }
        }

        if (!chosenId) {
            throw new Error('All online bots are currently recording in this server. Spawn another worker bot to record additional channels simultaneously.');
        }

        // Start recording on Primary bot
        if (chosenId === 'primary') {
            if (this.simulationMode) {
                throw new Error('Primary bot is already recording or simulated; spawn/assign a worker bot');
            }
            const recorder = this.primaryClient.getVoiceRecorder(guildId);
            if (!primaryChannel) throw new Error('Voice channel not found');
            const st = this.primaryClient.getGuildState(guildId);
            const dest = logChannelId || st?.recordingConfig?.threadId || st?.recordingConfig?.channelId || null;
            await recorder.startRecording(primaryChannel, { mode: 'manual', logChannelId: dest });
            return this.getPrimaryRecording(guildId);
        }

        // Start recording on Worker bot
        const worker = this.workers.get(chosenId);
        if (this.simulationMode || worker.tokenEnc.startsWith('sim:')) {
            worker.simSessions.set(guildId, {
                guildId,
                guildName,
                channelId,
                channelName,
                startedAt: Date.now(),
                paused: false,
                pausedAt: 0,
                totalPausedMs: 0,
                participants: Math.max(1, primaryChannel?.members?.size || 2),
                markers: []
            });
            return this.getWorkerRecording(worker, guildId);
        }

        const workerGuild = worker.client?.guilds?.cache?.get(guildId);
        if (!workerGuild) {
            throw new Error(`Worker "${worker.label}" is not a member of "${guildName}". Invite it to this server first.`);
        }
        const workerChannel = workerGuild.channels.cache.get(channelId) || await workerGuild.channels.fetch(channelId).catch(() => null);
        if (!workerChannel?.isVoiceBased?.()) {
            throw new Error(`Worker "${worker.label}" cannot access voice channel #${channelName}`);
        }

        let rec = worker.recorders.get(guildId);
        if (!rec) {
            rec = new VoiceRecorder(worker.client, guildId);
            worker.recorders.set(guildId, rec);
        }
        const st = this.primaryClient.getGuildState(guildId);
        const dest = logChannelId || st?.recordingConfig?.threadId || st?.recordingConfig?.channelId || null;
        await rec.startRecording(workerChannel, { mode: 'manual', logChannelId: dest });
        return this.getWorkerRecording(worker, guildId);
    }

    async controlSession({ workerId = 'primary', guildId, action, label = '', userId = null, displayName = 'Web Panel' }) {
        if (workerId === 'primary') {
            const st = this.primaryClient?.guildState?.get(guildId);
            const rec = st?.voiceRecorder;
            if (!rec || !rec.isRecording()) throw new Error('No active recording on Primary Bot');
            if (action === 'pause') return { ok: true, paused: rec.pauseRecording() };
            if (action === 'resume') return { ok: true, resumed: rec.resumeRecording() };
            if (action === 'mark') return { ok: true, marker: rec.addMarker({ label, userId, displayName }) };
            if (action === 'stop') {
                const dest = rec.targetLogChannelId || st.recordingConfig?.threadId || st.recordingConfig?.channelId;
                await rec.stopRecording(dest);
                return { ok: true };
            }
            throw new Error('Unknown action');
        }

        const worker = this.workers.get(workerId);
        if (!worker) throw new Error('Worker bot not found');

        const sim = worker.simSessions.get(guildId);
        if (sim) {
            if (action === 'pause') {
                if (!sim.paused) { sim.paused = true; sim.pausedAt = Date.now(); }
                return { ok: true, paused: true };
            }
            if (action === 'resume') {
                if (sim.paused) { sim.totalPausedMs += Date.now() - sim.pausedAt; sim.paused = false; }
                return { ok: true, resumed: true };
            }
            if (action === 'mark') {
                const elapsedMs = sim.paused
                    ? sim.pausedAt - sim.startedAt - sim.totalPausedMs
                    : Date.now() - sim.startedAt - sim.totalPausedMs;
                const sec = Math.max(0, Math.floor(elapsedMs / 1000));
                const marker = {
                    timestampSec: sec,
                    timestampStr: formatTsSec(sec),
                    label: String(label || 'Important moment').slice(0, 180),
                    markedBy: displayName,
                    createdAt: Date.now()
                };
                sim.markers.push(marker);
                return { ok: true, marker };
            }
            if (action === 'stop') {
                worker.simSessions.delete(guildId);
                return { ok: true };
            }
            throw new Error('Unknown action');
        }

        const rec = worker.recorders.get(guildId);
        if (!rec || !rec.isRecording()) throw new Error('No active recording on this worker');
        if (action === 'pause') return { ok: true, paused: rec.pauseRecording() };
        if (action === 'resume') return { ok: true, resumed: rec.resumeRecording() };
        if (action === 'mark') return { ok: true, marker: rec.addMarker({ label, userId, displayName }) };
        if (action === 'stop') {
            const st = this.primaryClient.getGuildState(guildId);
            const dest = rec.targetLogChannelId || st?.recordingConfig?.threadId || st?.recordingConfig?.channelId;
            await rec.stopRecording(dest);
            return { ok: true };
        }
        throw new Error('Unknown action');
    }

    async shutdownAll() {
        const jobs = [];
        for (const id of this.workers.keys()) {
            jobs.push(this.stopWorker(id).catch(() => {}));
        }
        await Promise.allSettled(jobs);
    }
}

module.exports = MultiBotOrchestrator;
