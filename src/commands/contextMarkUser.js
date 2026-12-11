const {
    ContextMenuCommandBuilder,
    ApplicationCommandType,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder
} = require('discord.js');
const { errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');

module.exports = {
    data: new ContextMenuCommandBuilder()
        .setName('Mark Timestamp')
        .setType(ApplicationCommandType.User),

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

        const targetName = interaction.targetMember?.displayName || interaction.targetUser?.username || '';
        const modal = new ModalBuilder()
            .setCustomId('record_mark_modal')
            .setTitle(tg(client, guildId, 'record.markModalTitle'))
            .addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId('mark_label')
                        .setLabel(tg(client, guildId, 'record.markModalLabel'))
                        .setPlaceholder(tg(client, guildId, 'record.markModalPlaceholder'))
                        .setValue(targetName ? `${targetName}: ` : '')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false)
                        .setMaxLength(200)
                )
            );

        await interaction.showModal(modal);
    }
};
