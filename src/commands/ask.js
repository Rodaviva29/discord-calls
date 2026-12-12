const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../db/database');
const { answerFromRecordings } = require('../utils/callQa');
const { tg } = require('../utils/i18n');
const config = require('../config/bot');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ask')
        .setDescription('Ask a question answered strictly from this server\'s recorded calls.')
        .addStringOption(option =>
            option
                .setName('question')
                .setDescription('Question about something said or decided in recorded calls.')
                .setRequired(true)
                .setMaxLength(500)
        )
        .addStringOption(option =>
            option
                .setName('recording')
                .setDescription('Optional: restrict the answer to a specific recorded call.')
                .setRequired(false)
                .setAutocomplete(true)
        )
        .addBooleanOption(option =>
            option
                .setName('private')
                .setDescription('Only show the answer to you (ephemeral).')
                .setRequired(false)
        ),

    cooldown: 3,

    async autocomplete(interaction) {
        const focused = (interaction.options.getFocused() || '').toLowerCase();
        const guildId = interaction.guildId;
        if (!guildId) return interaction.respond([]);

        try {
            const { items } = await db.listRecordings({ guildId, search: focused, limit: 20 });
            const choices = (items || []).slice(0, 25).map(r => {
                const label = `${r.title} (${r.duration_str})`.slice(0, 100);
                return { name: label, value: r.id };
            });
            await interaction.respond(choices);
        } catch {
            await interaction.respond([]).catch(() => {});
        }
    },

    async execute(interaction, client) {
        const guildId = interaction.guild.id;
        const question = interaction.options.getString('question', true).trim();
        const recordingId = interaction.options.getString('recording') || null;
        const isPrivate = Boolean(interaction.options.getBoolean('private'));

        await interaction.deferReply(isPrivate ? { flags: 'Ephemeral' } : {});

        const guildCfg = await db.loadGuildConfig(guildId);
        const result = await answerFromRecordings({
            guildId,
            recordingId,
            question,
            language: guildCfg?.language || 'en'
        });

        await Promise.resolve(db.logVoiceEvent(guildId, 'ask_query', {
            userId: interaction.user.id,
            meta: {
                question: question.slice(0, 140),
                recordingId,
                answered: result.answered,
                recordingsSearched: result.recordingsSearched
            }
        })).catch(() => {});

        const embed = new EmbedBuilder()
            .setColor(result.answered ? config.embedColors.primary : config.embedColors.warning)
            .setTitle(result.answered
                ? tg(client, guildId, 'ask.answerTitle')
                : tg(client, guildId, 'ask.refusalTitle'))
            .setDescription(result.answer.slice(0, 4000))
            .addFields({
                name: tg(client, guildId, 'ask.questionField'),
                value: question.slice(0, 1000)
            })
            .setFooter({
                text: tg(client, guildId, 'ask.footer', {
                    count: result.recordingsSearched,
                    provider: result.provider
                })
            })
            .setTimestamp();

        if (result.answered && result.citations.length > 0) {
            const sourceLines = result.citations.slice(0, 5).map(c =>
                `• **${c.recordingTitle}** · \`${c.timestampStr}\` (${c.speaker})`
            );
            embed.addFields({
                name: tg(client, guildId, 'ask.sourcesField'),
                value: sourceLines.join('\n').slice(0, 1024)
            });
        }

        return interaction.editReply({ embeds: [embed] });
    }
};
