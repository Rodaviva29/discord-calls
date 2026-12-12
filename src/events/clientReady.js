const { ActivityType } = require('discord.js');
const ChannelManager = require('../managers/ChannelManager');
const config = require('../config/bot');
const DataStore = require('../utils/DataStore');
const db = require('../db/database');
const { startWebServer } = require('../web/server');
const { getBaseRecordingsDir } = require('../utils/recordingStorage');
const { RENAME_COOLDOWN_MS } = require('../utils/officeHelpers');
const { getVoiceConnections } = require('@discordjs/voice');
const { existsSync } = require('fs');
const { join } = require('path');

module.exports = {
    name: 'clientReady',
    once: true,
    async execute(client) {
        console.log(`Bot online as ${client.user.tag}`);

        client.user.setActivity('voice channels', { type: ActivityType.Watching });

        // Destroy any leftover voice connections
        const existingConnections = getVoiceConnections();
        if (existingConnections) {
            for (const [, conn] of existingConnections) {
                try { conn.destroy(); } catch {}
            }
        }

        // Initialize PostgreSQL schema & migrate any legacy JSON guild files
        await db.initDatabase();

        // Boot any persisted multi-bot worker recorders
        if (client.orchestrator) {
            await client.orchestrator.bootFromDb();
        }

        // Sync connected guild metadata into PostgreSQL
        for (const [, guild] of client.guilds.cache) {
            await db.ensureGuildRow(guild.id, {
                name: guild.name,
                iconUrl: guild.iconURL({ size: 64 }) || null
            });
        }

        // Initialize channel manager (loads all configured guilds)
        client.channelManager = new ChannelManager(client);
        await client.channelManager.initialize();

        const baseRecordingsDir = getBaseRecordingsDir();
        const guildIds = await DataStore.listGuildIds();

        for (const guildId of guildIds) {
            const ds = new DataStore(guildId);
            const savedData = await ds.load();
            const state = client.getGuildState(guildId);

            if (savedData.recordingStorage) {
                state.recordingStorage = savedData.recordingStorage;
            }

            if (savedData.recording) {
                state.recordingConfig = savedData.recording;

                try {
                    const voiceChannel = await client.channels.fetch(savedData.recording.voiceChannelId);
                    if (voiceChannel?.isVoiceBased()) {
                        const me = voiceChannel.guild.members.me;
                        if (me?.voice?.channel?.id === voiceChannel.id) {
                            await me.voice.disconnect();
                            console.log(`[Startup] [${guildId}] Disconnected from: ${voiceChannel.name}`);
                        }
                    }
                } catch (e) {
                    console.error(`[Startup] [${guildId}] Error disconnecting:`, e.message);
                }
            }

            if (savedData.pendingUploads) {
                let mutated = false;
                for (const [retryId, entry] of Object.entries(savedData.pendingUploads)) {
                    const mp3Path = entry.relativeMp3Path ? join(baseRecordingsDir, entry.relativeMp3Path) : null;
                    if (mp3Path && existsSync(mp3Path)) {
                        state.pendingUploads.set(retryId, { guildId, ...entry });
                        console.log(`[Startup] [${guildId}] Restored retry ${retryId}`);
                    } else {
                        delete savedData.pendingUploads[retryId];
                        mutated = true;
                    }
                }
                if (mutated) await ds.save(savedData);
            }
        }

        // Periodic rate limit cleanup
        setInterval(() => {
            cleanupRateLimits(client);
        }, config.rateLimit.cleanupIntervalMs);

        // Start Web Panel HTTP server if enabled
        if ((process.env.WEB_PANEL_ENABLED || 'true').toLowerCase() !== 'false') {
            client.webServer = await startWebServer(client);
        }

        console.log(`System active (${guildIds.length} configured guild(s))`);
    }
};

function cleanupRateLimits(client) {
    const now = Date.now();
    for (const [key, timestamp] of client.rateLimits.channelCreations) {
        if (now - timestamp > 60000) client.rateLimits.channelCreations.delete(key);
    }
    for (const [channelId, timestamp] of client.rateLimits.channelRenames) {
        if (now - timestamp > RENAME_COOLDOWN_MS) client.rateLimits.channelRenames.delete(channelId);
    }
    for (const [userKey, data] of client.rateLimits.userActions) {
        if (now - data.lastAction > 60000) client.rateLimits.userActions.delete(userKey);
    }
}
