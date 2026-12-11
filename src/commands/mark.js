const { SlashCommandBuilder } = require('discord.js');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('mark')
        .setDescription('Bookmark an important timestamp in the active voice recording.')
        .addStringOption(option =>
            option
                .setName('label')
                .setDescription('Optional note describing this moment.')
                .setRequired(false)
                .setMaxLength(200)
        ),

    cooldown: 2,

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

        const label = interaction.options.getString('label') || '';
        const marker = recorder.addMarker({
            label,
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
