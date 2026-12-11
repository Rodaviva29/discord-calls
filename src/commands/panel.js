const { SlashCommandBuilder } = require('discord.js');
const { errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');
const { getMemberCurrentOffice } = require('../utils/officeHelpers');
const { buildPanelMessage } = require('../handlers/panelHandler');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('panel')
        .setDescription('Open the interactive control panel for your voice office.'),

    cooldown: 3,

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const officeData = getMemberCurrentOffice(interaction.member, client);

        if (!officeData) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'office.notInAnyOffice')
                )],
                flags: 'Ephemeral'
            });
        }

        const channel = interaction.guild.channels.cache.get(officeData.channelId);
        if (!channel) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'office.notFound')
                )],
                flags: 'Ephemeral'
            });
        }

        const payload = buildPanelMessage(client, guildId, channel, officeData);
        await interaction.reply({
            ...payload,
            flags: 'Ephemeral'
        });
    }
};
