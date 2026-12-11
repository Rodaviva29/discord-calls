require('dotenv').config();

const { REST, Routes } = require('discord.js');

/**
 * Clears registered slash commands from Discord.
 *
 * Usage:
 *   node scripts/clear-commands.js global          -> deletes global commands
 *   node scripts/clear-commands.js guild           -> deletes commands for guilds in GUILD_ID
 *   node scripts/clear-commands.js guild 123,456   -> deletes commands for the given guild IDs
 *   node scripts/clear-commands.js all             -> deletes both global and GUILD_ID commands
 */
async function main() {
    const scope = (process.argv[2] || '').toLowerCase();

    if (!['global', 'guild', 'all'].includes(scope)) {
        console.error('❌ Usage: node scripts/clear-commands.js <global|guild|all> [guildIds]');
        process.exit(1);
    }

    if (!process.env.DISCORD_TOKEN) {
        console.error('❌ DISCORD_TOKEN is not set.');
        process.exit(1);
    }

    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    const clientId = process.env.CLIENT_ID || (await rest.get(Routes.user())).id;

    if (scope === 'global' || scope === 'all') {
        await rest.put(Routes.applicationCommands(clientId), { body: [] });
        console.log('🧹 Global commands cleared.');
    }

    if (scope === 'guild' || scope === 'all') {
        const guildIds = (process.argv[3] || process.env.GUILD_ID || '')
            .split(',')
            .map(id => id.trim())
            .filter(Boolean);

        if (guildIds.length === 0) {
            console.error('❌ No guild IDs specified (provide an argument or set GUILD_ID).');
            process.exit(1);
        }

        for (const guildId of guildIds) {
            await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: [] });
            console.log(`🧹 Guild ${guildId} commands cleared.`);
        }
    }

    console.log('✅ Cleanup complete. Restart the bot to re-register commands.');
}

main().catch((error) => {
    console.error('❌ Error clearing commands:', error);
    process.exit(1);
});
