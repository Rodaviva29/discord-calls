const fs = require('fs');
const path = require('path');
const { REST, Routes, ApplicationCommandType } = require('discord.js');

function getCommandKey(type, name) {
    return `${type || ApplicationCommandType.ChatInput}:${name}`;
}

function loadCommands(client) {
    const commandsPath = path.join(__dirname, '..', 'commands');
    const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));

    const commands = [];

    for (const file of commandFiles) {
        const filePath = path.join(commandsPath, file);
        const command = require(filePath);

        if ('data' in command && 'execute' in command) {
            const json = command.data.toJSON();
            const key = getCommandKey(json.type, json.name);
            client.commands.set(key, command);
            commands.push(json);
        } else {
            console.warn(`Command in ${file} is missing required "data" or "execute" properties.`);
        }
    }

    client.once('clientReady', async () => {
        await registerCommands(commands);
    });
}

async function registerCommands(commands) {
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    const mode = (process.env.GUILD_MODE || 'single').toLowerCase();

    try {
        const clientId = process.env.CLIENT_ID || (await rest.get(Routes.user())).id;

        const guildIds = (process.env.GUILD_ID || '')
            .split(',')
            .map(id => id.trim())
            .filter(Boolean);

        if (mode === 'single' || mode === 'multi') {
            if (guildIds.length === 0) {
                console.error(`GUILD_MODE=${mode} but GUILD_ID is not set.`);
                return;
            }
            if (mode === 'single' && guildIds.length > 1) {
                console.error('GUILD_MODE=single but GUILD_ID contains multiple IDs. Use GUILD_MODE=multi.');
                return;
            }

            for (const guildId of guildIds) {
                try {
                    await rest.put(
                        Routes.applicationGuildCommands(clientId, guildId),
                        { body: commands }
                    );
                    console.log(`Commands registered in guild ${guildId} (${commands.length}).`);
                } catch (error) {
                    console.error(`Failed to register commands in guild ${guildId}:`, error);
                }
            }

            await clearGlobalCommands(rest, clientId);
        } else if (mode === 'global') {
            await rest.put(
                Routes.applicationCommands(clientId),
                { body: commands }
            );
            console.log(`Commands registered globally (${commands.length}).`);

            await clearGuildCommands(rest, clientId, guildIds);
        } else {
            console.error(`Invalid GUILD_MODE: "${mode}". Use single, multi, or global.`);
        }
    } catch (error) {
        console.error('Error registering commands:', error);
    }
}

async function clearGlobalCommands(rest, clientId) {
    try {
        const existing = await rest.get(Routes.applicationCommands(clientId));
        if (existing.length === 0) return;

        await rest.put(Routes.applicationCommands(clientId), { body: [] });
        console.log(`Removed ${existing.length} leftover global command(s).`);
    } catch (error) {
        console.error('Error clearing global commands:', error);
    }
}

async function clearGuildCommands(rest, clientId, guildIds) {
    for (const guildId of guildIds) {
        try {
            const existing = await rest.get(Routes.applicationGuildCommands(clientId, guildId));
            if (existing.length === 0) continue;

            await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: [] });
            console.log(`Removed ${existing.length} leftover command(s) from guild ${guildId}.`);
        } catch (error) {
            console.error(`Error clearing commands for guild ${guildId}:`, error);
        }
    }
}

module.exports = { loadCommands, getCommandKey };
