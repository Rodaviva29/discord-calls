const { ContextMenuCommandBuilder, ApplicationCommandType } = require('discord.js');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');

module.exports = {
    data: new ContextMenuCommandBuilder()
        .setName('Mark Timestamp')
        .setType(ApplicationCommandType.Message),

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const recorder = client.getGuildState(guildId).voiceRecorder;

        if (!recorder || !recorder.isRecording()) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'record.notRecording')
                )],
                flags: 'Ephemeral'
            });
        }

        const snippet = (interaction.targetMessage?.content || '').replace(/\s+/g, ' ').trim().slice(0, 180);
        const marker = recorder.addMarker({
            label: snippet,
            userId: interaction.user.id,
            displayName: interaction.member?.displayName || interaction.user.username
        });

        return interaction.reply({
            embeds: [successEmbed(
                tg(client, guildId, 'record.markAddedTitle'),
                tg(client, guildId, 'record.markAddedDesc', {
                    timestamp: marker.timestampStr,
                    label: marker.label
                })
            )],
            flags: 'Ephemeral'
        });
    }
};
