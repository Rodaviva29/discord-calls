const { joinVoiceChannel, EndBehaviorType, VoiceConnectionStatus, entersState } = require('@discordjs/voice');
const { ButtonBuilder, ButtonStyle, ActionRowBuilder, AttachmentBuilder } = require('discord.js');
const uploadToCatbox = require('../utils/catboxUpload');
const { uploadToS3, isS3Configured } = require('../utils/s3Upload');
const { isTranscriptionEnabled, isSummaryEnabled, getTranscriptionConfig, getSummaryConfig } = require('../utils/aiProvider');
const { transcribeRecording, formatTimestamp } = require('../utils/transcriber');
const { generateCallAnalysis, emptyAnalysis } = require('../utils/summarizer');
const { generateHtmlReport, computeSpeakerMetrics } = require('../utils/reportGenerator');
const { getBaseRecordingsDir, getGuildRecordingsDir } = require('../utils/recordingStorage');
const db = require('../db/database');
const { tg, getGuildLocale } = require('../utils/i18n');
const { setVoiceStatus } = require('../utils/officeHelpers');
const { createWriteStream, mkdirSync, existsSync, unlinkSync, readdirSync, statSync, rmdirSync, writeFileSync } = require('fs');
const { join, resolve: resolvePath, dirname: dirnamePath, relative } = require('path');
const { spawn } = require('child_process');
const prism = require('prism-media');
const ffmpegPath = require('ffmpeg-static');
const config = require('../config/bot');

const MAX_RECORDING_MS = 2 * 60 * 60 * 1000; // 2 hours
const DISCORD_ATTACHMENT_LIMIT_BYTES = 8 * 1024 * 1024; // 8 MB safe limit
const DISCORD_MSG_LIMIT = 1900;

// PCM: 48000 Hz, 2 channels, 16-bit (2 bytes/sample) = 192000 bytes/second = 192 bytes/ms
const PCM_BYTES_PER_MS = (48000 * 2 * 2) / 1000;
const SILENCE_THRESHOLD_BYTES = 192 * 500; // 500ms — absorbs OS clock jitter (~15ms)
const SILENCE_CHUNK = Buffer.alloc(192000, 0); // 1 second of silence (reusable)

function chunkText(text, maxLen = DISCORD_MSG_LIMIT) {
    if (!text) return [];
    const chunks = [];
    let remaining = text;
    while (remaining.length > maxLen) {
        let splitAt = remaining.lastIndexOf('\n', maxLen);
        if (splitAt < maxLen * 0.5) splitAt = maxLen;
        chunks.push(remaining.slice(0, splitAt));
        remaining = remaining.slice(splitAt).replace(/^\n/, '');
    }
    if (remaining.length > 0) chunks.push(remaining);
    return chunks;
}

class VoiceRecorder {
    constructor(client, guildId) {
        this.client = client;
        this.guildId = guildId;
        this.connection = null;
        this.receiver = null;
        this.activeStreams = new Map();    // userId -> stream info
        this.userBytesWritten = new Map(); // userId -> total PCM bytes written
        this.userAudioBytes = new Map();   // userId -> real decoded audio bytes
        this.allParticipants = new Set();
        this.markers = [];                 // [{ timestampSec, timestampStr, label, markedBy, markedById, createdAt }]
        this.recording = false;
        this.paused = false;
        this.pauseStartTime = null;
        this.totalPausedMs = 0;
        this.pauseCount = 0;
        this.stopping = false;
        this.connecting = false;
        this.activeVoiceChannelId = null;
        this.activeVoiceChannelName = 'Voice Channel';
        this.targetLogChannelId = null;
        this.mode = null; // 'auto' | 'on-demand'
        this.sessionId = null;
        this.sessionDir = null;
        this.recordingStartTime = null;
        this.maxDurationTimer = null;

        getBaseRecordingsDir();
    }

    log(...args) {
        if (config.debug) console.log(...args);
    }

    isRecording() {
        return this.recording;
    }

    isPaused() {
        return this.recording && this.paused;
    }

    isBusy() {
        return this.recording || this.stopping || this.connecting;
    }

    getActiveChannelId() {
        return this.activeVoiceChannelId;
    }

    getMode() {
        return this.mode;
    }

    getMarkers() {
        return [...this.markers];
    }

    /**
     * Effective recorded duration in ms (excludes paused intervals).
     */
    getEffectiveElapsedMs() {
        if (!this.recordingStartTime) return 0;
        const ref = this.paused && this.pauseStartTime ? this.pauseStartTime : Date.now();
        return Math.max(0, ref - this.recordingStartTime - this.totalPausedMs);
    }

    _scheduleMaxDurationTimer() {
        if (this.maxDurationTimer) {
            clearTimeout(this.maxDurationTimer);
            this.maxDurationTimer = null;
        }
        const remaining = Math.max(1000, MAX_RECORDING_MS - this.getEffectiveElapsedMs());
        this.maxDurationTimer = setTimeout(async () => {
            if (this.recording && !this.paused) {
                this.log('[Recorder] 2-hour limit reached. Stopping recording...');
                const recConfig = this.client.getGuildState(this.guildId).recordingConfig;
                const destId = this.targetLogChannelId || recConfig?.threadId || recConfig?.channelId;
                await this.stopRecording(destId);
            }
        }, remaining);
    }

    /**
     * Pause active recording without disconnecting from voice.
     */
    async pauseRecording() {
        if (!this.recording) return { ok: false, reason: 'not_recording' };
        if (this.paused) return { ok: false, reason: 'already_paused' };

        this.paused = true;
        this.pauseStartTime = Date.now();
        this.pauseCount += 1;

        if (this.maxDurationTimer) {
            clearTimeout(this.maxDurationTimer);
            this.maxDurationTimer = null;
        }

        if (this.activeVoiceChannelId) {
            await setVoiceStatus(
                this.client,
                this.activeVoiceChannelId,
                tg(this.client, this.guildId, 'record.voiceStatusPaused')
            );
        }

        const timestampStr = formatTimestamp(this.getEffectiveElapsedMs() / 1000);
        this.log(`[Recorder] Paused at ${timestampStr}`);
        return { ok: true, timestampStr };
    }

    /**
     * Resume a paused recording seamlessly from the exact paused timeline position.
     */
    async resumeRecording() {
        if (!this.recording) return { ok: false, reason: 'not_recording' };
        if (!this.paused) return { ok: false, reason: 'not_paused' };

        if (this.pauseStartTime) {
            this.totalPausedMs += Math.max(0, Date.now() - this.pauseStartTime);
        }
        this.paused = false;
        this.pauseStartTime = null;

        this._scheduleMaxDurationTimer();

        if (this.activeVoiceChannelId) {
            await setVoiceStatus(
                this.client,
                this.activeVoiceChannelId,
                tg(this.client, this.guildId, 'record.voiceStatusActive')
            );
        }

        const timestampStr = formatTimestamp(this.getEffectiveElapsedMs() / 1000);
        this.log(`[Recorder] Resumed at ${timestampStr}`);
        return { ok: true, timestampStr };
    }

    /**
     * Bookmark an important timestamp during an active recording.
     */
    addMarker({ label = '', note = '', pinned = false, userId = null, displayName = 'User' } = {}) {
        if (!this.recording) return null;

        const elapsedSec = Math.floor(this.getEffectiveElapsedMs() / 1000);
        const timestampStr = formatTimestamp(elapsedSec);
        const cleanLabel = (label || '').trim().slice(0, 200)
            || tg(this.client, this.guildId, 'record.markDefaultLabel');

        const marker = {
            id: `live_${Date.now()}_${this.markers.length}`,
            timestampSec: elapsedSec,
            timestampStr,
            label: cleanLabel,
            note: String(note || '').trim().slice(0, 1000),
            pinned: Boolean(pinned),
            markedBy: displayName,
            markedById: userId,
            createdAt: Date.now()
        };

        this.markers.push(marker);
        this.log(`[Recorder] Marker added at ${timestampStr}: ${cleanLabel}`);
        return marker;
    }

    /**
     * Update a live bookmark's label, note, or pinned status during an active recording.
     */
    updateMarker(index, patch = {}) {
        if (!this.recording || index < 0 || index >= this.markers.length) return null;
        const m = this.markers[index];
        if (patch.label !== undefined) {
            const clean = String(patch.label).trim().slice(0, 200);
            if (clean) m.label = clean;
        }
        if (patch.note !== undefined) {
            m.note = String(patch.note || '').trim().slice(0, 1000);
        }
        if (patch.pinned !== undefined) {
            m.pinned = Boolean(patch.pinned);
        }
        return m;
    }

    _getStorageConfig() {
        const state = this.client.getGuildState(this.guildId);
        const storage = state.recordingStorage || { mode: 'catbox', folder: null };
        const envKeep = (process.env.KEEP_RECORDINGS || '').toLowerCase() === 'true';
        const mode = storage.mode || 'catbox';
        const keepLocal = envKeep || mode === 'local' || mode === 'both' || mode === 's3-local';
        const useS3 = (mode === 's3' || mode === 's3-local') && isS3Configured();
        return {
            mode,
            folder: storage.folder || null,
            keepLocal,
            useS3
        };
    }

    async startRecording(channel, { logChannelId = null, mode = 'auto' } = {}) {
        if (this.isBusy()) {
            this.log('[Recorder] Already recording, stopping, or connecting.');
            return false;
        }

        this.connecting = true;
        this.activeVoiceChannelId = channel.id;
        this.activeVoiceChannelName = channel.name || 'Voice Channel';
        this.targetLogChannelId = logChannelId;
        this.mode = mode;
        this.paused = false;
        this.pauseStartTime = null;
        this.totalPausedMs = 0;
        this.pauseCount = 0;
        this.markers = [];

        const storage = this._getStorageConfig();
        const guildDir = getGuildRecordingsDir(this.guildId, storage.folder);
        this.sessionId = `rec_${Date.now()}`;
        this.sessionDir = join(guildDir, this.sessionId);
        mkdirSync(this.sessionDir, { recursive: true });

        try {
            this.connection = joinVoiceChannel({
                channelId: channel.id,
                guildId: channel.guild.id,
                adapterCreator: channel.guild.voiceAdapterCreator,
                selfDeaf: false,
                selfMute: true
            });

            await entersState(this.connection, VoiceConnectionStatus.Ready, 20_000);

            this.receiver = this.connection.receiver;
            this.recording = true;
            this.connecting = false;
            this.recordingStartTime = Date.now();

            await setVoiceStatus(
                this.client,
                channel.id,
                tg(this.client, this.guildId, 'record.voiceStatusActive')
            );

            this.log(`[Recorder] Recording started (${mode}) in channel: ${channel.name}`);
            db.logVoiceEvent(this.guildId, 'recording_started', {
                channelId: channel.id,
                meta: { channelName: channel.name, mode }
            });
            this._scheduleMaxDurationTimer();

            this.receiver.speaking.on('start', (userId) => {
                if (this.activeStreams.has(userId)) return;
                this._startUserStream(userId);
            });

            for (const [memberId, member] of channel.members) {
                if (!member.user.bot) {
                    this._startUserStream(memberId);
                }
            }

            return true;
        } catch (error) {
            console.error('[Recorder] Error starting recording:', error);
            if (this.connection) {
                try { this.connection.destroy(); } catch {}
            }
            this.connecting = false;
            this._cleanup();
            return false;
        }
    }

    _writeSilence(writeStream, bytes) {
        let remaining = bytes;
        while (remaining > 0) {
            const size = Math.min(remaining, SILENCE_CHUNK.length);
            writeStream.write(SILENCE_CHUNK.subarray(0, size));
            remaining -= size;
        }
    }

    _startUserStream(userId) {
        if (this.activeStreams.has(userId) || !this.receiver || !this.recording) return;

        try {
            const opusStream = this.receiver.subscribe(userId, {
                end: { behavior: EndBehaviorType.Manual }
            });

            const filePath = join(this.sessionDir, `${userId}.pcm`);
            const isReturning = this.userBytesWritten.has(userId);
            const writeStream = createWriteStream(filePath, isReturning ? { flags: 'a' } : undefined);

            if (!this.userBytesWritten.has(userId)) this.userBytesWritten.set(userId, 0);
            if (!this.userAudioBytes.has(userId)) this.userAudioBytes.set(userId, 0);

            const elapsedMs = this.getEffectiveElapsedMs();
            const expectedBytes = Math.floor(elapsedMs * PCM_BYTES_PER_MS);
            const currentBytes = this.userBytesWritten.get(userId);
            const initialSilence = expectedBytes - currentBytes;

            if (initialSilence > SILENCE_THRESHOLD_BYTES) {
                this._writeSilence(writeStream, initialSilence);
                this.userBytesWritten.set(userId, currentBytes + initialSilence);
            }

            opusStream.on('error', (err) => {
                this.log(`[Recorder] Opus stream error (${userId}): ${err.message}`);
            });

            const onPcmData = (pcmChunk) => {
                if (!this.recording || this.paused) return;

                const elapsed = this.getEffectiveElapsedMs();
                const expected = Math.floor(elapsed * PCM_BYTES_PER_MS);
                const written = this.userBytesWritten.get(userId);

                const silenceNeeded = expected - written;
                if (silenceNeeded > SILENCE_THRESHOLD_BYTES) {
                    this._writeSilence(writeStream, silenceNeeded);
                    this.userBytesWritten.set(userId, written + silenceNeeded);
                }

                writeStream.write(pcmChunk);
                this.userBytesWritten.set(userId, this.userBytesWritten.get(userId) + pcmChunk.length);
                this.userAudioBytes.set(userId, (this.userAudioBytes.get(userId) || 0) + pcmChunk.length);
            };

            const streamInfo = {
                opusStream,
                decoder: null,
                writeStream,
                filePath,
                _decoderErrors: 0
            };

            const buildDecoder = () => {
                const dec = new prism.opus.Decoder({
                    rate: 48000,
                    channels: 2,
                    frameSize: 960
                });

                dec.on('data', onPcmData);
                dec.on('error', (err) => {
                    streamInfo._decoderErrors++;
                    if (streamInfo._decoderErrors <= 3) {
                        console.warn(`[Recorder] Decoder error (${userId}) [${streamInfo._decoderErrors}x]: ${err.message}`);
                    }
                    try { dec.destroy(); } catch {}
                    if (this.recording && !opusStream.destroyed) {
                        streamInfo.decoder = buildDecoder();
                        this.activeStreams.set(userId, streamInfo);
                    }
                });

                return dec;
            };

            streamInfo.decoder = buildDecoder();

            opusStream.on('data', (opusPacket) => {
                if (!this.recording || this.paused || !streamInfo.decoder || streamInfo.decoder.destroyed) return;
                if (!Buffer.isBuffer(opusPacket) || opusPacket.length < 1 || opusPacket.length > 1275) return;

                try {
                    streamInfo.decoder.write(opusPacket);
                } catch {}
            });

            this.activeStreams.set(userId, streamInfo);
            this.allParticipants.add(userId);
            this.log(`[Recorder] Recording user: ${userId}`);
        } catch (error) {
            console.error(`[Recorder] Error recording user ${userId}:`, error);
        }
    }

    async stopRecording(targetChannelId = null) {
        if (!this.recording) return;

        if (this.maxDurationTimer) {
            clearTimeout(this.maxDurationTimer);
            this.maxDurationTimer = null;
        }

        // Capture effective duration before resetting pause state
        const totalDurationMs = this.getEffectiveElapsedMs();
        const durationSec = Math.floor(totalDurationMs / 1000);
        const durationStr = this.getRecordingDuration();
        const voiceChannelId = this.activeVoiceChannelId;
        const voiceChannelName = this.activeVoiceChannelName;
        const resolvedLogId = targetChannelId || this.targetLogChannelId;
        const sessionMarkers = [...this.markers];
        const sessionPauseCount = this.pauseCount;
        const recordedAt = new Date(this.recordingStartTime || Date.now());
        const storage = this._getStorageConfig();

        this.recording = false;
        this.paused = false;
        this.pauseStartTime = null;
        this.stopping = true;
        this.log('[Recorder] Stopping recording...');

        const totalExpectedBytes = Math.floor(totalDurationMs * PCM_BYTES_PER_MS);

        for (const [userId, streams] of this.activeStreams) {
            try {
                const currentBytes = this.userBytesWritten.get(userId) || 0;
                const trailingSilence = totalExpectedBytes - currentBytes;
                if (trailingSilence > SILENCE_THRESHOLD_BYTES) {
                    this._writeSilence(streams.writeStream, trailingSilence);
                    this.userBytesWritten.set(userId, currentBytes + trailingSilence);
                }
                streams.opusStream.destroy();
                streams.decoder.destroy();
                streams.writeStream.end();
            } catch {}
        }

        for (const participantId of this.allParticipants) {
            if (this.activeStreams.has(participantId)) continue;
            const currentBytes = this.userBytesWritten.get(participantId) || 0;
            const trailingSilence = totalExpectedBytes - currentBytes;
            if (trailingSilence > SILENCE_THRESHOLD_BYTES) {
                try {
                    const filePath = join(this.sessionDir, `${participantId}.pcm`);
                    if (existsSync(filePath)) {
                        const appendStream = createWriteStream(filePath, { flags: 'a' });
                        this._writeSilence(appendStream, trailingSilence);
                        appendStream.end();
                    }
                } catch {}
            }
        }

        await new Promise(resolve => setTimeout(resolve, 1000));

        if (this.connection) {
            this.connection.destroy();
            this.connection = null;
        }

        if (voiceChannelId) {
            await setVoiceStatus(this.client, voiceChannelId, '');
        }

        const participantIds = Array.from(this.allParticipants);
        const speakingUserIds = participantIds.filter(id => (this.userAudioBytes.get(id) || 0) > 0);

        let mp3Path = null;
        let speakerTracks = [];
        let postProcessingPending = false;
        const preservedFiles = new Set();

        try {
            mp3Path = await this._convertToMp3();

            if (mp3Path) {
                const aiEnabled = isTranscriptionEnabled();

                if (aiEnabled && speakingUserIds.length > 0) {
                    speakerTracks = await this._prepareSpeakerTracks(speakingUserIds);
                    for (const track of speakerTracks) {
                        preservedFiles.add(resolvePath(track.mp3Path));
                    }
                }

                const metadata = {
                    sessionId: this.sessionId,
                    voiceChannelId,
                    mode: this.mode || 'auto',
                    durationStr,
                    durationSec,
                    participantIds,
                    channelName: voiceChannelName,
                    recordedAt,
                    markers: sessionMarkers,
                    pauseCount: sessionPauseCount,
                    storage
                };

                db.logVoiceEvent(this.guildId, 'recording_stopped', {
                    channelId: voiceChannelId,
                    meta: { sessionId: this.sessionId, durationSec, participants: participantIds.length }
                });

                postProcessingPending = await this._sendRecording(resolvedLogId, mp3Path, metadata, speakerTracks);
                if (!postProcessingPending) {
                    preservedFiles.clear();
                }
            } else {
                this.log('[Recorder] No audio was recorded.');
            }
        } catch (error) {
            console.error('[Recorder] Error processing recording:', error);
            postProcessingPending = false;
            preservedFiles.clear();
        }

        const resolvedMp3 = mp3Path ? resolvePath(mp3Path) : null;
        const guildState = this.client.getGuildState(this.guildId);
        const pendingEntries = [...(guildState.pendingUploads?.values() || [])];
        const baseDir = getBaseRecordingsDir();
        const hasPendingRetry = resolvedMp3 && pendingEntries.some(e =>
            e.relativeMp3Path && resolvePath(join(baseDir, e.relativeMp3Path)) === resolvedMp3
        );

        if (resolvedMp3 && (hasPendingRetry || postProcessingPending || storage.keepLocal)) {
            preservedFiles.add(resolvedMp3);
        }

        this._cleanup(preservedFiles);
    }

    async _prepareSpeakerTracks(speakingUserIds) {
        if (!this.sessionDir) return [];
        const tracks = [];

        for (const userId of speakingUserIds) {
            const pcmPath = join(this.sessionDir, `${userId}.pcm`);
            if (!existsSync(pcmPath)) continue;
            const stat = statSync(pcmPath);
            if (stat.size === 0) continue;

            const outMp3 = join(this.sessionDir, `speaker_${userId}.mp3`);
            const ok = await this._encodeSinglePcm(pcmPath, outMp3, { channelsOut: 1, bitrate: '64k' });
            if (!ok) continue;

            let displayName = tg(this.client, this.guildId, 'common.memberFallback', { id: userId });
            try {
                const user = await this.client.users.fetch(userId);
                displayName = user.displayName || user.username;
            } catch {}

            tracks.push({ userId, displayName, mp3Path: outMp3 });
        }

        return tracks;
    }

    _encodeSinglePcm(pcmPath, outPath, { channelsOut = 2, bitrate = '128k' } = {}) {
        return new Promise((resolve) => {
            const args = [
                '-f', 's16le',
                '-ar', '48000',
                '-ac', '2',
                '-i', pcmPath,
                '-ac', String(channelsOut),
                '-b:a', bitrate,
                '-y',
                outPath
            ];

            const ff = spawn(ffmpegPath, args);
            ff.stderr.on('data', () => {});
            ff.on('close', (code) => resolve(code === 0));
            ff.on('error', () => resolve(false));
        });
    }

    async _convertToMp3() {
        if (!this.sessionDir) return null;

        const pcmFiles = [];
        try {
            const files = readdirSync(this.sessionDir);
            for (const file of files) {
                if (file.endsWith('.pcm')) {
                    const filePath = join(this.sessionDir, file);
                    const stat = statSync(filePath);
                    if (stat.size > 0) pcmFiles.push(filePath);
                }
            }
        } catch {
            return null;
        }

        if (pcmFiles.length === 0) return null;

        const mp3Path = join(this.sessionDir, 'recording.mp3');

        if (pcmFiles.length === 1) {
            const ok = await this._encodeSinglePcm(pcmFiles[0], mp3Path, { channelsOut: 2, bitrate: '128k' });
            return ok ? mp3Path : null;
        }

        return new Promise((resolve) => {
            const args = [];
            for (const file of pcmFiles) {
                args.push('-f', 's16le', '-ar', '48000', '-ac', '2', '-i', file);
            }
            const filterInputs = pcmFiles.map((_, i) => `[${i}]`).join('');
            args.push(
                '-filter_complex',
                `${filterInputs}amix=inputs=${pcmFiles.length}:duration=longest:dropout_transition=0:normalize=0`,
                '-b:a', '192k',
                '-y',
                mp3Path
            );

            const ffmpeg = spawn(ffmpegPath, args);
            ffmpeg.stderr.on('data', () => {});
            ffmpeg.on('close', (code) => {
                if (code === 0) resolve(mp3Path);
                else {
                    console.error(`[Recorder] ffmpeg exited with code: ${code}`);
                    resolve(null);
                }
            });
            ffmpeg.on('error', (error) => {
                console.error('[Recorder] Error spawning ffmpeg:', error);
                resolve(null);
            });
        });
    }

    async _resolveParticipantNames(participantIds) {
        const names = [];
        if (participantIds && participantIds.length > 0) {
            for (const id of participantIds) {
                try {
                    const user = await this.client.users.fetch(id);
                    names.push(user.displayName || user.username);
                } catch {
                    names.push(tg(this.client, this.guildId, 'common.memberFallback', { id }));
                }
            }
        }
        return names;
    }

    async _sendRecording(targetChannelId, mp3Path, metadata, speakerTracks = []) {
        try {
            const recordingConfig = this.client.getGuildState(this.guildId).recordingConfig;
            const logChannelId = targetChannelId || recordingConfig?.threadId || recordingConfig?.channelId;
            if (!logChannelId) {
                console.error('[Recorder] Log channel is not configured. Use /record setup.');
                return false;
            }

            const logChannel = await this.client.channels.fetch(logChannelId);
            if (!logChannel) {
                console.error(`[Recorder] Channel ${logChannelId} not found.`);
                return false;
            }

            const { durationStr, participantIds, storage } = metadata;
            const stat = statSync(mp3Path);
            const sizeBytes = stat.size;
            const sizeMB = (sizeBytes / (1024 * 1024)).toFixed(2);
            const unix = Math.floor(Date.now() / 1000);
            const discordTimestamp = `<t:${unix}:F>`;

            const participantNames = await this._resolveParticipantNames(participantIds);
            const participantList = participantNames.join(', ') || tg(this.client, this.guildId, 'common.none');

            const baseDir = getBaseRecordingsDir();
            const relDisplayPath = relative(baseDir, mp3Path);
            const localNote = storage.keepLocal
                ? `\n${tg(this.client, this.guildId, 'record.savedLocallyNote', { path: relDisplayPath })}`
                : '';

            let audioMsg = null;
            let audioUrl = null;
            const s3SessionPrefix = `${storage.folder || this.guildId}/${metadata.sessionId || `rec_${unix}`}`;

            if (storage.mode === 'local') {
                audioMsg = await logChannel.send({
                    content: tg(this.client, this.guildId, 'record.recordingHeaderAttachment', {
                        timestamp: discordTimestamp,
                        duration: durationStr,
                        size: sizeMB,
                        count: participantIds.length,
                        participants: participantList
                    }) + localNote,
                    allowedMentions: { parse: [] }
                });
            } else if (storage.mode === 'discord' && sizeBytes <= DISCORD_ATTACHMENT_LIMIT_BYTES) {
                const attachment = new AttachmentBuilder(mp3Path, { name: `recording_${unix}.mp3` });
                audioMsg = await logChannel.send({
                    content: tg(this.client, this.guildId, 'record.recordingHeaderAttachment', {
                        timestamp: discordTimestamp,
                        duration: durationStr,
                        size: sizeMB,
                        count: participantIds.length,
                        participants: participantList
                    }) + localNote,
                    files: [attachment],
                    allowedMentions: { parse: [] }
                });
            } else {
                // Cloud upload: S3-compatible (R2/S3/MinIO) or Catbox
                const useS3 = storage.useS3;
                const providerLabel = useS3 ? 'S3' : 'Catbox';
                const s3ObjectKey = `${s3SessionPrefix}/recording.mp3`;

                const uploadRes = useS3
                    ? await uploadToS3({ objectKey: s3ObjectKey, filePath: mp3Path, contentType: 'audio/mpeg' })
                    : await uploadToCatbox(mp3Path, process.env.CATBOX_API_KEY);

                audioUrl = uploadRes.url;

                if (audioUrl) {
                    audioMsg = await logChannel.send({
                        content: tg(this.client, this.guildId, 'record.recordingHeader', {
                            timestamp: discordTimestamp,
                            duration: durationStr,
                            size: sizeMB,
                            provider: providerLabel,
                            url: audioUrl,
                            count: participantIds.length,
                            participants: participantList
                        }) + localNote,
                        allowedMentions: { parse: [] }
                    });
                } else if (sizeBytes <= DISCORD_ATTACHMENT_LIMIT_BYTES) {
                    const attachment = new AttachmentBuilder(mp3Path, { name: `recording_${unix}.mp3` });
                    audioMsg = await logChannel.send({
                        content: tg(this.client, this.guildId, 'record.recordingHeaderAttachment', {
                            timestamp: discordTimestamp,
                            duration: durationStr,
                            size: sizeMB,
                            count: participantIds.length,
                            participants: participantList
                        }) + localNote,
                        files: [attachment],
                        allowedMentions: { parse: [] }
                    });
                } else {
                    const errMsg = uploadRes.error || 'unknown error';
                    console.error(`[Recorder] ${providerLabel} upload failed (${errMsg}) — file: ${mp3Path} (${sizeMB} MB)`);

                    const retryId = `catbox_retry_${Date.now()}`;
                    const guildState = this.client.getGuildState(this.guildId);
                    const relativeMp3Path = relative(baseDir, mp3Path);

                    const pendingEntry = {
                        guildId: this.guildId,
                        provider: useS3 ? 's3' : 'catbox',
                        s3ObjectKey: useS3 ? s3ObjectKey : null,
                        s3SessionPrefix: useS3 ? s3SessionPrefix : null,
                        relativeMp3Path,
                        logChannelId,
                        durationStr,
                        durationSec: metadata.durationSec,
                        participantIds,
                        channelName: metadata.channelName,
                        markers: metadata.markers,
                        pauseCount: metadata.pauseCount,
                        sizeMB
                    };

                    guildState.pendingUploads.set(retryId, pendingEntry);
                    const DataStore = require('../utils/DataStore');
                    const ds = new DataStore(this.guildId);
                    const dsData = await ds.load();
                    dsData.pendingUploads[retryId] = pendingEntry;
                    await ds.save(dsData);

                    const retryButton = new ButtonBuilder()
                        .setCustomId(retryId)
                        .setLabel(tg(this.client, this.guildId, 'record.retryButton'))
                        .setStyle(ButtonStyle.Secondary);

                    await logChannel.send({
                        content: tg(this.client, this.guildId, 'record.uploadFailed', {
                            provider: providerLabel,
                            size: sizeMB,
                            duration: durationStr,
                            error: errMsg
                        }),
                        components: [new ActionRowBuilder().addComponents(retryButton)],
                        allowedMentions: { parse: [] }
                    });
                    return false;
                }
            }

            this.log(`[Recorder] Recording delivered to ${logChannelId} (${sizeMB} MB)`);

            // Kick off transcription + AI analysis + HTML report generation
            this.runTranscriptionAndSummary(
                audioMsg,
                mp3Path,
                {
                    ...metadata,
                    s3SessionPrefix,
                    participantNames,
                    audioUrl
                },
                speakerTracks
            ).catch(err => console.error('[AI] Background post-processing failed:', err));

            return true;
        } catch (error) {
            console.error('[Recorder] Error sending recording:', error);
            return false;
        }
    }

    /**
     * Transcribe audio (speaker-aware), run structured AI analysis (Topics, Decisions, Emotions, Insights),
     * generate modern self-contained HTML report + Markdown notes, and clean up temp files.
     */
    async runTranscriptionAndSummary(audioMsg, mp3Path, meta = {}, speakerTracks = []) {
        const {
            durationStr = '0h 00m 00s',
            durationSec = 0,
            participantNames = [],
            channelName = 'Voice Channel',
            recordedAt = new Date(),
            markers = [],
            pauseCount = 0,
            audioUrl = null,
            storage = this._getStorageConfig()
        } = meta;

        const resolvedMp3 = resolvePath(mp3Path);
        const sessionFolder = dirnamePath(resolvedMp3);
        const tempSpeakerFiles = speakerTracks.map(t => resolvePath(t.mp3Path));

        const cleanupAfterProcessing = () => {
            // Always clean up intermediate speaker_*.mp3 tracks
            for (const f of tempSpeakerFiles) {
                try { if (existsSync(f)) unlinkSync(f); } catch {}
            }

            // Preserve recording.mp3 if local storage is enabled or a Catbox retry still points to it
            if (storage?.keepLocal) return;

            const guildState = this.client.getGuildState(this.guildId);
            const baseDir = getBaseRecordingsDir();
            const pendingEntries = [...(guildState.pendingUploads?.values() || [])];
            const hasPendingRetry = pendingEntries.some(e =>
                e.relativeMp3Path && resolvePath(join(baseDir, e.relativeMp3Path)) === resolvedMp3
            );

            if (!hasPendingRetry) {
                try { if (existsSync(resolvedMp3)) unlinkSync(resolvedMp3); } catch {}
                try { rmdirSync(sessionFolder); } catch {}
            }
        };

        const guild = this.client.guilds.cache.get(this.guildId);
        const guildName = guild?.name || 'Discord Server';
        const locale = getGuildLocale(this.client, this.guildId);
        const dateStr = new Date().toLocaleDateString(locale === 'pt' ? 'pt-PT' : locale === 'es' ? 'es-ES' : 'en-US');
        const recordingId = meta.sessionId || `rec_${Date.now()}`;
        const mp3SizeBytes = existsSync(resolvedMp3) ? statSync(resolvedMp3).size : 0;
        const attachHtml = (process.env.ATTACH_HTML_REPORT || 'true').toLowerCase() !== 'false';
        const webPanelUrl = (process.env.WEB_PANEL_URL || process.env.BETTER_AUTH_URL || '').replace(/\/+$/, '');
        const webReportLink = webPanelUrl ? `\nWeb Panel: [View interactive report](${webPanelUrl}/#/recordings/${recordingId})` : '';

        // If AI transcription isn't configured, still persist to PostgreSQL and generate HTML if requested
        if (!isTranscriptionEnabled()) {
            const { speakers: basicSpeakers } = computeSpeakerMetrics([], participantNames);
            await db.saveRecording({
                id: recordingId,
                guildId: this.guildId,
                channelId: meta.voiceChannelId || null,
                channelName,
                title: `${channelName} — ${dateStr}`,
                overview: '',
                mode: meta.mode || 'auto',
                recordedAt,
                durationSec,
                durationStr,
                sizeBytes: mp3SizeBytes,
                pauseCount,
                storageMode: storage?.mode || 'catbox',
                audioUrl,
                localMp3Path: storage?.keepLocal ? relative(getBaseRecordingsDir(), resolvedMp3) : null,
                aiProvider: null,
                analysis: emptyAnalysis(),
                segments: [],
                transcript: '',
                speakerMetrics: basicSpeakers,
                markers
            });

            if (markers.length > 0 || storage?.keepLocal) {
                const html = generateHtmlReport({
                    analysis: emptyAnalysis(),
                    segments: [],
                    transcript: '',
                    participantNames,
                    durationStr,
                    durationSec,
                    channelName,
                    guildName,
                    recordedAt,
                    markers,
                    pauseCount,
                    audioUrl,
                    providerName: ''
                });

                if (storage?.keepLocal && existsSync(sessionFolder)) {
                    try { writeFileSync(join(sessionFolder, 'call-report.html'), html, 'utf8'); } catch {}
                }

                if (attachHtml) {
                    const htmlAttachment = new AttachmentBuilder(
                        Buffer.from(html, 'utf8'),
                        { name: `call-report-${Date.now()}.html` }
                    );
                    await audioMsg.channel.send({
                        content: webReportLink ? webReportLink.trim() : undefined,
                        files: [htmlAttachment]
                    }).catch(() => {});
                } else if (webReportLink) {
                    await audioMsg.channel.send({ content: webReportLink.trim() }).catch(() => {});
                }
            }
            cleanupAfterProcessing();
            return;
        }

        let targetChannel = audioMsg.channel;
        if (!audioMsg.channel.isThread()) {
            try {
                targetChannel = await audioMsg.startThread({
                    name: tg(this.client, this.guildId, 'record.threadTitle', { date: dateStr }),
                    autoArchiveDuration: 1440
                });
            } catch (err) {
                console.error('[AI] Could not create thread, posting in channel instead:', err.message);
                targetChannel = audioMsg.channel;
            }
        }

        const transcribeCfg = getTranscriptionConfig();
        const statusMsg = await targetChannel.send(
            tg(this.client, this.guildId, 'record.transcribing', { provider: transcribeCfg?.displayName || 'AI' })
        );

        try {
            const { text: transcript, segments = [] } = await transcribeRecording({
                mixedMp3Path: mp3Path,
                speakerTracks
            });

            if (!transcript?.trim()) {
                await statusMsg.edit(tg(this.client, this.guildId, 'record.emptyTranscript'));
                cleanupAfterProcessing();
                return;
            }

            let analysis = emptyAnalysis();
            let summary = '';
            let summaryProviderName = transcribeCfg?.displayName || '';

            if (isSummaryEnabled()) {
                const summaryCfg = getSummaryConfig();
                summaryProviderName = summaryCfg?.displayName || summaryProviderName;
                await statusMsg.edit(
                    tg(this.client, this.guildId, 'record.summarizing', { provider: summaryProviderName })
                );

                const res = await generateCallAnalysis(transcript, {
                    participantNames,
                    durationStr,
                    markers,
                    locale
                });
                analysis = res.analysis;
                summary = res.summary;
            }

            await statusMsg.edit(tg(this.client, this.guildId, 'record.ready'));

            // Build Markdown notes & modern HTML report
            const markerSection = markers.length > 0
                ? `\n\n## Bookmarked Timestamps\n${markers.map(m => `- \`${m.timestampStr}\` — ${m.label} _(${m.markedBy})_`).join('\n')}`
                : '';

            const notesContent = tg(this.client, this.guildId, 'record.notesFileHeader', {
                date: dateStr,
                duration: durationStr,
                participants: participantNames.join(', ') || tg(this.client, this.guildId, 'common.none'),
                summary: (summary || '*No summary generated.*') + markerSection,
                transcript
            });

            const htmlReport = generateHtmlReport({
                analysis,
                segments,
                transcript,
                participantNames,
                durationStr,
                durationSec,
                channelName,
                guildName,
                recordedAt,
                markers,
                pauseCount,
                audioUrl,
                providerName: summaryProviderName
            });

            // Save full call intelligence record into PostgreSQL for the Web Panel
            const { speakers: computedSpeakers } = computeSpeakerMetrics(segments, participantNames);
            await db.saveRecording({
                id: recordingId,
                guildId: this.guildId,
                channelId: meta.voiceChannelId || null,
                channelName,
                title: analysis?.title || `${channelName} — ${dateStr}`,
                overview: analysis?.overview || '',
                mode: meta.mode || 'auto',
                recordedAt,
                durationSec,
                durationStr,
                sizeBytes: mp3SizeBytes,
                pauseCount,
                storageMode: storage?.mode || 'catbox',
                audioUrl,
                localMp3Path: storage?.keepLocal ? relative(getBaseRecordingsDir(), resolvedMp3) : null,
                aiProvider: summaryProviderName,
                analysis,
                segments,
                transcript,
                speakerMetrics: computedSpeakers,
                markers
            });

            // Persist reports locally alongside MP3 when local/both/s3-local storage is active
            if (storage?.keepLocal && existsSync(sessionFolder)) {
                try {
                    writeFileSync(join(sessionFolder, 'meeting-notes.md'), notesContent, 'utf8');
                    writeFileSync(join(sessionFolder, 'call-report.html'), htmlReport, 'utf8');
                } catch (e) {
                    console.error('[Recorder] Failed writing local report files:', e.message);
                }
            }

            // Also upload HTML report & Markdown notes to S3 when S3 mode is active
            if (storage?.useS3 && meta.s3SessionPrefix) {
                await Promise.allSettled([
                    uploadToS3({
                        objectKey: `${meta.s3SessionPrefix}/call-report.html`,
                        body: htmlReport,
                        contentType: 'text/html; charset=utf-8'
                    }),
                    uploadToS3({
                        objectKey: `${meta.s3SessionPrefix}/meeting-notes.md`,
                        body: notesContent,
                        contentType: 'text/markdown; charset=utf-8'
                    })
                ]);
            }

            const ts = Date.now();
            const attachments = [
                ...(attachHtml ? [new AttachmentBuilder(Buffer.from(htmlReport, 'utf8'), { name: `call-report-${ts}.html` })] : []),
                new AttachmentBuilder(Buffer.from(notesContent, 'utf8'), { name: `meeting-notes-${ts}.md` })
            ];

            const summaryText = summary ? `${summary}${webReportLink}` : webReportLink.trim();

            if (summaryText) {
                const summaryChunks = chunkText(summaryText, DISCORD_MSG_LIMIT);
                for (let i = 0; i < summaryChunks.length; i++) {
                    const isLast = i === summaryChunks.length - 1;
                    await targetChannel.send({
                        content: summaryChunks[i],
                        ...(isLast ? { files: attachments } : {}),
                        allowedMentions: { parse: [] }
                    });
                }
            } else {
                await targetChannel.send({
                    files: attachments,
                    allowedMentions: { parse: [] }
                });
            }

            if (transcript.length <= 3500) {
                const header = tg(this.client, this.guildId, 'record.fullTranscriptHeader');
                const transcriptChunks = chunkText(header + transcript, DISCORD_MSG_LIMIT);
                for (const chunk of transcriptChunks) {
                    await targetChannel.send({
                        content: chunk,
                        allowedMentions: { parse: [] }
                    });
                }
            }

            cleanupAfterProcessing();
        } catch (err) {
            console.error('[AI] Error during transcription/summary:', err);
            try {
                await statusMsg.edit(
                    tg(this.client, this.guildId, 'record.transcriptionError', { error: err.message })
                );
            } catch {}
            cleanupAfterProcessing();
        }
    }

    _cleanup(preservedFiles = new Set()) {
        for (const [, streams] of this.activeStreams) {
            try {
                streams.opusStream?.destroy();
                streams.decoder?.destroy();
                streams.writeStream?.end();
            } catch {}
        }
        this.activeStreams.clear();

        if (this.sessionDir && existsSync(this.sessionDir)) {
            try {
                const files = readdirSync(this.sessionDir);
                for (const file of files) {
                    try {
                        const filePath = resolvePath(join(this.sessionDir, file));
                        if (preservedFiles.has(filePath)) continue;
                        unlinkSync(filePath);
                    } catch {}
                }
                if (preservedFiles.size === 0) {
                    try { rmdirSync(this.sessionDir); } catch {}
                }
            } catch {}
        }

        if (this.connection) {
            try { this.connection.destroy(); } catch {}
        }
        this.connection = null;
        this.receiver = null;
        this.sessionId = null;
        this.sessionDir = null;
        this.recordingStartTime = null;
        this.activeVoiceChannelId = null;
        this.activeVoiceChannelName = 'Voice Channel';
        this.targetLogChannelId = null;
        this.mode = null;
        this.paused = false;
        this.pauseStartTime = null;
        this.totalPausedMs = 0;
        this.pauseCount = 0;
        this.markers = [];
        this.allParticipants.clear();
        this.userBytesWritten.clear();
        this.userAudioBytes.clear();
        this.stopping = false;
        this.connecting = false;

        this.log('[Recorder] Temporary files cleaned up.');
    }

    getRecordingDuration() {
        if (!this.recordingStartTime) return '0h 00m 00s';
        const elapsed = this.getEffectiveElapsedMs();
        const totalSeconds = Math.floor(elapsed / 1000);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
    }

    getParticipants() {
        return Array.from(this.activeStreams.keys());
    }

    addUser(userId) {
        if (this.recording && !this.activeStreams.has(userId)) {
            this._startUserStream(userId);
        }
    }

    removeUser(userId) {
        const streams = this.activeStreams.get(userId);
        if (streams) {
            try {
                const elapsedMs = this.getEffectiveElapsedMs();
                const expectedBytes = Math.floor(elapsedMs * PCM_BYTES_PER_MS);
                const currentBytes = this.userBytesWritten.get(userId) || 0;
                const silenceNeeded = expectedBytes - currentBytes;
                if (silenceNeeded > SILENCE_THRESHOLD_BYTES) {
                    this._writeSilence(streams.writeStream, silenceNeeded);
                    this.userBytesWritten.set(userId, currentBytes + silenceNeeded);
                }

                streams.opusStream.destroy();
                streams.decoder.destroy();
                streams.writeStream.end();
            } catch {}
            this.activeStreams.delete(userId);
            this.log(`[Recorder] User ${userId} removed from active recording.`);
        }
    }
}

module.exports = VoiceRecorder;
