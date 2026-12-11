module.exports = {
    // Debug mode — enables/disables verbose logging
    debug: false,

    // Rate limit settings
    rateLimit: {
        maxChannelCreationsPerMinute: 10,
        userCooldownMs: 10000,           // 10 seconds between actions per user
        globalCooldownMs: 2000,          // 2 seconds between global creations
        cleanupIntervalMs: 60000         // Clean up stale entries every minute
    },

    // Personal Office settings
    offices: {
        channelNameFormat: "[P] {username}'s Office",
        userLimit: 0,                    // 0 = unlimited
        deleteWhenEmpty: true,
        deleteDelayMs: 5000              // Wait 5 seconds before deleting empty channel
    },

    // Skeleton (auto-scaling) channel settings
    skeleton: {
        minAvailableChannels: 1,         // Minimum empty channels kept available
        maxChannelsPerTemplate: 10,      // Maximum generated channels per template
        channelNameFormat: '{baseName} #{number}',
        deleteDelayMs: 3000              // Wait before deleting empty channel
    },

    // Anti-abuse settings
    antiAbuse: {
        maxChannelsPerUser: 1,           // Maximum personal channels per user
        blacklistDurationMs: 300000,     // 5-minute temporary blacklist on abuse
        maxActionsPerMinute: 10          // Maximum actions per minute per user
    },

    // Embed colors
    colors: {
        success: 0x00FF00,
        error: 0xFF0000,
        warning: 0xFFFF00,
        info: 0x0099FF
    }
};
