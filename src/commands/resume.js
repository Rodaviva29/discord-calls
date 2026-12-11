const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('resume')
        .setDescription('Resume a paused voice recording (/pause).')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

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

        if (!recorder.isPaused()) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'record.notPaused')
                )],
                flags: 'Ephemeral'
            });
        }

        const res = await recorder.resumeRecording();
        return interaction.reply({
            embeds: [successEmbed(
                tg(client, guildId, 'record.resumedTitle'),
                tg(client, guildId, 'record.resumedDesc', { timestamp: res.timestampStr })
            )],
            flags: 'Ephemeral'
        });
    }
};
