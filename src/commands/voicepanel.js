const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');
const {
    getMemberCurrentOffice,
    getUserOwnedOffice,
    renameOffice,
    setOfficeLimit,
    toggleOfficeLock,
    toggleOfficeAccess,
    kickFromOffice,
    transferOfficeOwnership,
    claimOfficeOwnership,
    buildOfficeEmbed
} = require('../utils/officeHelpers');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('voice-office')
        .setDescription('Manage your personal voice office.')
        .addSubcommand(subcommand =>
            subcommand
                .setName('limit')
                .setDescription('Set the member limit for your office.')
                .addIntegerOption(option =>
                    option
                        .setName('value')
                        .setDescription('Maximum number of members (0 = unlimited).')
                        .setRequired(true)
                        .setMinValue(0)
                        .setMaxValue(99)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('name')
                .setDescription('Rename your personal office.')
                .addStringOption(option =>
                    option
                        .setName('name')
                        .setDescription('New name for your channel.')
                        .setRequired(true)
                        .setMaxLength(100)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('toggle')
                .setDescription('Lock/unlock or hide/unhide your office.')
                .addStringOption(option =>
                    option
                        .setName('type')
                        .setDescription('Permission to lock or unlock.')
                        .setRequired(true)
                        .addChoices(
                            { name: 'Join Access (Connect)', value: 'connect' },
                            { name: 'Visibility (View Channel)', value: 'view' }
                        )
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('access')
                .setDescription('Grant or revoke access for a member or role in your office.')
                .addStringOption(option =>
                    option
                        .setName('target')
                        .setDescription('Member or role to toggle access for.')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('kick')
                .setDescription('Disconnect a member from your office.')
                .addUserOption(option =>
                    option
                        .setName('member')
                        .setDescription('Member to remove from your voice channel.')
                        .setRequired(true)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('transfer')
                .setDescription('Transfer ownership of your office to another member in the channel.')
                .addUserOption(option =>
                    option
                        .setName('member')
                        .setDescription('New owner (must be inside the office).')
                        .setRequired(true)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('claim')
                .setDescription('Claim ownership of the office if the current owner has left.')
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('info')
                .setDescription('View the current settings of your office.')
        ),

    cooldown: 3,

    async autocomplete(interaction, client) {
        const subcommand = interaction.options.getSubcommand();
        if (subcommand !== 'access') return;

        const focusedValue = interaction.options.getFocused().toLowerCase();
        const userOffice = getUserOwnedOffice(interaction.member, client);
        if (!userOffice) return interaction.respond([]);

        const channel = interaction.guild.channels.cache.get(userOffice.channelId);
        if (!channel) return interaction.respond([]);

        const choices = [];
        const roleOverwrites = channel.permissionOverwrites.cache.filter(
            perm => perm.type === 0 && perm.id !== interaction.guild.roles.everyone.id
        );

        for (const [roleId] of roleOverwrites) {
            const role = interaction.guild.roles.cache.get(roleId);
            if (role && role.name.toLowerCase().includes(focusedValue)) {
                choices.push({
                    name: `@${role.name} (Role)`,
                    value: `role:${role.id}`
                });
            }
        }

        const members = await interaction.guild.members.fetch({
            query: focusedValue,
            limit: 10
        });

        for (const [, member] of members) {
            if (member.id !== interaction.user.id) {
                choices.push({
                    name: `${member.user.username} (Member)`,
                    value: `user:${member.id}`
                });
            }
        }

        return interaction.respond(choices.slice(0, 25));
    },

    async execute(interaction, client) {
        await interaction.deferReply({ flags: 'Ephemeral' });

        const guildId = interaction.guild.id;
        const subcommand = interaction.options.getSubcommand();

        // /voice-office claim works for any member inside an office whose owner left
        if (subcommand === 'claim') {
            const officeData = getMemberCurrentOffice(interaction.member, client);
            if (!officeData) {
                return interaction.editReply({
                    embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'office.notInAnyOffice'))]
                });
            }
            const channel = interaction.guild.channels.cache.get(officeData.channelId);
            if (!channel) {
                return interaction.editReply({
                    embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'office.notFound'))]
                });
            }
            const res = await claimOfficeOwnership(client, guildId, channel, officeData, interaction.member);
            return interaction.editReply({
                embeds: [res.ok ? successEmbed(res.title, res.message) : errorEmbed(res.errorTitle, res.errorMessage)]
            });
        }

        // All other subcommands require being inside your own office
        const userOffice = getUserOwnedOffice(interaction.member, client);
        if (!userOffice) {
            return interaction.editReply({
                embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'office.notInOwnOffice'))]
            });
        }

        const channel = interaction.guild.channels.cache.get(userOffice.channelId);
        if (!channel) {
            return interaction.editReply({
                embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'office.notFound'))]
            });
        }

        if (subcommand === 'info') {
            return interaction.editReply({
                embeds: [buildOfficeEmbed(client, guildId, channel, userOffice)]
            });
        }

        let res;
        switch (subcommand) {
            case 'limit':
                res = await setOfficeLimit(client, guildId, channel, interaction.options.getInteger('value'));
                break;
            case 'name':
                res = await renameOffice(client, guildId, channel, userOffice, interaction.options.getString('name'));
                break;
            case 'toggle':
                res = await toggleOfficeLock(client, guildId, channel, interaction.options.getString('type'));
                break;
            case 'access': {
                const raw = interaction.options.getString('target');
                const [type, id] = raw.split(':');
                res = await toggleOfficeAccess(client, guildId, channel, interaction.user.id, type, id);
                break;
            }
            case 'kick': {
                const user = interaction.options.getUser('member');
                const targetMember = await interaction.guild.members.fetch(user.id).catch(() => null);
                res = await kickFromOffice(client, guildId, channel, interaction.user.id, targetMember);
                break;
            }
            case 'transfer': {
                const user = interaction.options.getUser('member');
                const targetMember = await interaction.guild.members.fetch(user.id).catch(() => null);
                res = await transferOfficeOwnership(client, guildId, channel, userOffice, interaction.user.id, targetMember);
                break;
            }
            default:
                return;
        }

        await interaction.editReply({
            embeds: [res.ok ? successEmbed(res.title, res.message) : errorEmbed(res.errorTitle, res.errorMessage)]
        });
    }
};
