const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { tg } = require('../utils/i18n');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('voice-stats')
        .setDescription('View real-time statistics for the voice channel system.'),

    cooldown: 10,

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const state = client.getGuildState(guildId);
        const totalOffices = state.offices.size;
        const totalSkeletons = state.skeletons.size;
        const totalTemplates = state.templates.size;
        const usersInCooldown = client.rateLimits.userActions.size;
        const recentCreations = client.rateLimits.channelCreations.size;
        const blacklisted = client.channelManager?.rateLimiter?.blacklist?.size || 0;
        const uptime = formatUptime(client.uptime);

        const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.Administrator);
        const staffCategoryId = process.env.STAFF_CATEGORY_ID;

        let templatesText = '';
        let templateCount = 0;

        if (totalTemplates > 0) {
            for (const [templateId, data] of state.templates) {
                const channel = interaction.guild.channels.cache.get(templateId);

                if (!isAdmin && staffCategoryId && channel?.parentId === staffCategoryId) {
                    continue;
                }

                const activeCount = data.activeChannels?.size || 0;
                const status = activeCount > 0 ? '●' : '○';
                const baseName = channel
                    ? channel.name.replace(/\s*#\d+$/, '').trim()
                    : tg(client, guildId, 'common.unknown');
                templatesText += `${tg(client, guildId, 'stats.templateLine', { status, name: baseName, count: activeCount })}\n`;
                templateCount++;
            }
        }

        if (templateCount === 0) {
            templatesText = tg(client, guildId, 'stats.noTemplates');
        }

        let officesText = '';
        if (!isAdmin) {
            officesText = tg(client, guildId, 'stats.unavailable');
        } else if (totalOffices > 0) {
            let count = 0;
            for (const [channelId, data] of state.offices) {
                if (count >= 5) {
                    officesText += `\n${tg(client, guildId, 'stats.moreOffices', { count: totalOffices - 5 })}`;
                    break;
                }
                const channel = interaction.guild.channels.cache.get(channelId);
                const owner = await client.users.fetch(data.ownerId).catch(() => null);
                if (channel && owner) {
                    officesText += `- **${owner.displayName}** • <#${channelId}>\n`;
                    count++;
                }
            }
        } else {
            officesText = tg(client, guildId, 'stats.noOffices');
        }

        const embed = new EmbedBuilder()
            .setColor('#8baafc')
            .setTitle(tg(client, guildId, 'stats.title'))
            .addFields(
                {
                    name: tg(client, guildId, 'stats.activeChannelsField'),
                    value: [
                        `> ${tg(client, guildId, 'stats.officesLine', { count: totalOffices })}`,
                        `> ${tg(client, guildId, 'stats.skeletonsLine', { count: totalSkeletons })}`
                    ].join('\n'),
                    inline: true
                },
                {
                    name: tg(client, guildId, 'stats.systemField'),
                    value: [
                        `> ${tg(client, guildId, 'stats.cooldownsLine', { count: usersInCooldown })}`,
                        `> ${tg(client, guildId, 'stats.creationsLine', { count: recentCreations })}`,
                        `> ${tg(client, guildId, 'stats.blacklistLine', { count: blacklisted })}`
                    ].join('\n'),
                    inline: true
                },
                {
                    name: tg(client, guildId, 'stats.templatesField'),
                    value: templatesText,
                    inline: false
                },
                {
                    name: tg(client, guildId, 'stats.officesField'),
                    value: officesText,
                    inline: false
                }
            )
            .setFooter({
                text: tg(client, guildId, 'stats.footer', {
                    uptime,
                    ping: client.ws.ping,
                    guilds: client.guilds.cache.size
                })
            })
            .setTimestamp();

        await interaction.reply({
            embeds: [embed],
            flags: 'Ephemeral'
        });
    }
};

function formatUptime(ms) {
    const seconds = Math.floor((ms / 1000) % 60);
    const minutes = Math.floor((ms / (1000 * 60)) % 60);
    const hours = Math.floor((ms / (1000 * 60 * 60)) % 24);
    const days = Math.floor(ms / (1000 * 60 * 60 * 24));

    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (seconds > 0) parts.push(`${seconds}s`);

    return parts.join(' ') || '0s';
}
