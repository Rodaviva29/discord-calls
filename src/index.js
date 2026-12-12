require('dotenv').config();

const { Client, GatewayIntentBits, Collection } = require('discord.js');
const { loadEvents } = require('./handlers/eventHandler');
const { loadCommands } = require('./handlers/commandHandler');
const VoiceRecorder = require('./managers/VoiceRecorder');
const MultiBotOrchestrator = require('./managers/MultiBotOrchestrator');
const db = require('./db/database');
const config = require('./config/bot');

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessages
    ]
});

// Collections
client.commands = new Collection();
client.cooldowns = new Collection();

// Per-guild dynamic state (lazy-initialized via getGuildState())
client.guildState = new Map();

client.getGuildState = function (guildId) {
    let state = client.guildState.get(guildId);
    if (!state) {
        state = {
            language: null,
            officeTriggers: new Map(), // triggerChannelId -> { channelId, nameFormat }
            offices: new Map(),        // officeChannelId -> { channelId, ownerId, triggerChannelId, nameFormat, createdAt }
            skeletons: new Map(),      // generatedChannelId -> { channelId, templateId, number, createdAt }
            templates: new Map(),      // templateChannelId -> { templateId, activeChannels: Set }
            recordingConfig: null,     // { voiceChannelId, channelId, threadId }
            recordingStorage: { mode: 'catbox', folder: null },
            settings: {
                officeNameFormat: config.offices.channelNameFormat,
                officeUserLimit: config.offices.userLimit,
                officeDeleteDelayMs: config.offices.deleteDelayMs,
                skeletonMinAvailable: config.skeleton.minAvailableChannels,
                skeletonMaxPerTemplate: config.skeleton.maxChannelsPerTemplate,
                skeletonDeleteDelayMs: config.skeleton.deleteDelayMs,
                skeletonNameFormat: config.skeleton.channelNameFormat,
                rateMaxPerMin: config.rateLimit.maxChannelCreationsPerMinute,
                rateUserCooldownMs: config.rateLimit.userCooldownMs,
                rateGlobalCooldownMs: config.rateLimit.globalCooldownMs,
                antiAbuseBlacklistMs: config.antiAbuse.blacklistDurationMs
            },
            voiceRecorder: null,
            pendingUploads: new Map()
        };
        client.guildState.set(guildId, state);
    }
    return state;
};

client.getVoiceRecorder = function (guildId) {
    const state = client.getGuildState(guildId);
    if (!state.voiceRecorder) {
        state.voiceRecorder = new VoiceRecorder(client, guildId);
    }
    return state.voiceRecorder;
};

// Multi-bot voice recording orchestrator
client.orchestrator = new MultiBotOrchestrator(client);

// Rate limit tracking
client.rateLimits = {
    channelCreations: new Map(),
    channelRenames: new Map(), // Separate 10-minute rename cooldowns
    userActions: new Map()
};

// Load handlers
loadEvents(client);
loadCommands(client);

// Error handling
process.on('unhandledRejection', (error) => {
    console.error('Unhandled promise rejection:', error);
});

process.on('uncaughtException', (error) => {
    console.error('Uncaught exception:', error);
});

// Graceful shutdown — finalize any active recordings cleanly before exiting
let shuttingDown = false;
async function gracefulShutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${signal}. Shutting down gracefully...`);

    try {
        const stopPromises = [];
        for (const [guildId, state] of client.guildState) {
            const recorder = state.voiceRecorder;
            if (recorder && recorder.isRecording()) {
                const destId = recorder.targetLogChannelId
                    || state.recordingConfig?.threadId
                    || state.recordingConfig?.channelId;
                console.log(`[Shutdown] Stopping active recording in guild ${guildId}...`);
                stopPromises.push(
                    recorder.stopRecording(destId).catch((err) => {
                        console.error(`[Shutdown] Error stopping recording in guild ${guildId}:`, err);
                    })
                );
            }
        }

        if (stopPromises.length > 0) {
            await Promise.race([
                Promise.allSettled(stopPromises),
                new Promise(resolve => setTimeout(resolve, 15000))
            ]);
        }
    } catch (error) {
        console.error('[Shutdown] Error during cleanup:', error);
    } finally {
        if (client.orchestrator) {
            await client.orchestrator.shutdownAll().catch(() => {});
        }
        if (client.webServer) {
            try { client.webServer.close(); } catch {}
        }
        await db.closePool().catch(() => {});
        client.destroy();
        process.exit(0);
    }
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

// Login
client.login(process.env.DISCORD_TOKEN)
    .then(() => console.log('Starting bot...'))
    .catch((error) => {
        console.error('Login failed:', error);
        process.exit(1);
    });
