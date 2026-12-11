const { InteractionType, ButtonBuilder, ButtonStyle, ActionRowBuilder, ApplicationCommandType } = require('discord.js');
const uploadToCatbox = require('../utils/catboxUpload');
const { uploadToS3 } = require('../utils/s3Upload');
const { isTranscriptionEnabled } = require('../utils/aiProvider');
const { getBaseRecordingsDir } = require('../utils/recordingStorage');
const { getCommandKey } = require('../handlers/commandHandler');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');
const { handlePanelInteraction } = require('../handlers/panelHandler');
const { unlinkSync, existsSync, rmdirSync } = require('fs');
const { dirname, join } = require('path');
const DataStore = require('../utils/DataStore');

module.exports = {
    name: 'interactionCreate',
    once: false,
    async execute(interaction, client) {
        // 1. Voice Office interactive panel (buttons, modals, user select menus)
        if (
            (interaction.isButton() || interaction.isModalSubmit() || interaction.isUserSelectMenu())
            && interaction.customId?.startsWith('panel_')
        ) {
            try {
                const handled = await handlePanelInteraction(interaction, client);
                if (handled) return;
            } catch (error) {
                console.error('Error handling panel interaction:', error);
                const msg = {
                    content: tg(client, interaction.guildId, 'common.commandError'),
                    flags: 'Ephemeral'
                };
                if (interaction.replied || interaction.deferred) {
                    await interaction.followUp(msg).catch(() => {});
                } else {
                    await interaction.reply(msg).catch(() => {});
                }
                return;
            }
        }

        // 2. Recording timestamp marker modal (from User Context Menu)
        if (interaction.isModalSubmit() && interaction.customId === 'record_mark_modal') {
            const guildId = interaction.guildId;
            const recorder = client.getGuildState(guildId).voiceRecorder;
            if (!recorder || !recorder.isRecording()) {
                await interaction.reply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, 'record.notRecording')
                    )],
                    flags: 'Ephemeral'
                });
                return;
            }

            const label = interaction.fields.getTextInputValue('mark_label') || '';
            const marker = recorder.addMarker({
                label,
                userId: interaction.user.id,
                displayName: interaction.member?.displayName || interaction.user.username
            });

            await interaction.reply({
                embeds: [successEmbed(
                    tg(client, guildId, 'record.markAddedTitle'),
                    tg(client, guildId, 'record.markAddedDesc', {
                        timestamp: marker.timestampStr,
                        label: marker.label
                    })
                )],
                flags: 'Ephemeral'
            });
            return;
        }

        // 3. Catbox upload retry button
        if (interaction.isButton() && interaction.customId.startsWith('catbox_retry_')) {
            const guildId = interaction.guildId;
            const guildState = guildId ? client.getGuildState(guildId) : null;
            const pending = guildState?.pendingUploads?.get(interaction.customId);

            if (!pending) {
                console.error(`[Retry] customId="${interaction.customId}" not found in guild ${guildId}`);
                await interaction.reply({
                    content: tg(client, guildId, 'record.retryNotFound'),
                    flags: 'Ephemeral'
                });
                return;
            }

            await interaction.deferUpdate();

            const {
                provider,
                s3ObjectKey,
                s3SessionPrefix,
                relativeMp3Path,
                durationStr,
                durationSec,
                participantIds,
                channelName,
                markers,
                pauseCount,
                sizeMB
            } = pending;
            const mp3Path = join(getBaseRecordingsDir(), relativeMp3Path);
            const useS3 = provider === 's3' && s3ObjectKey;
            const providerLabel = useS3 ? 'S3' : 'Catbox';

            const uploadRes = useS3
                ? await uploadToS3({ objectKey: s3ObjectKey, filePath: mp3Path, contentType: 'audio/mpeg' })
                : await uploadToCatbox(mp3Path, process.env.CATBOX_API_KEY);

            if (!uploadRes.url) {
                const errMsg = uploadRes.error || 'unknown error';
                console.error(`[Retry] ${providerLabel} upload failed again — ${errMsg}`);

                const retryButton = new ButtonBuilder()
                    .setCustomId(interaction.customId)
                    .setLabel(tg(client, guildId, 'record.retryButton'))
                    .setStyle(ButtonStyle.Secondary);

                await interaction.editReply({
                    content: tg(client, guildId, 'record.uploadFailed', {
                        provider: providerLabel,
                        size: sizeMB,
                        duration: durationStr,
                        error: errMsg
                    }),
                    components: [new ActionRowBuilder().addComponents(retryButton)]
                });
                return;
            }

            const names = [];
            for (const id of participantIds) {
                try {
                    const user = await client.users.fetch(id);
                    names.push(user.displayName || user.username);
                } catch {
                    names.push(tg(client, guildId, 'common.memberFallback', { id }));
                }
            }
            const participantList = names.join(', ') || tg(client, guildId, 'common.none');
            const unix = Math.floor(Date.now() / 1000);

            const updatedMsg = await interaction.editReply({
                content: tg(client, guildId, 'record.recordingHeader', {
                    timestamp: `<t:${unix}:F>`,
                    duration: durationStr,
                    size: sizeMB,
                    provider: providerLabel,
                    url: uploadRes.url,
                    count: participantIds.length,
                    participants: participantList
                }),
                components: []
            });

            guildState.pendingUploads.delete(interaction.customId);
            try {
                const ds = new DataStore(guildId);
                const dsData = await ds.load();
                if (dsData.pendingUploads) {
                    delete dsData.pendingUploads[interaction.customId];
                    await ds.save(dsData);
                }
            } catch {}

            if (isTranscriptionEnabled() && existsSync(mp3Path)) {
                const recorder = client.getVoiceRecorder(guildId);
                recorder.runTranscriptionAndSummary(
                    updatedMsg,
                    mp3Path,
                    {
                        durationStr,
                        durationSec: durationSec || 0,
                        participantNames: names,
                        channelName: channelName || 'Voice Channel',
                        markers: markers || [],
                        pauseCount: pauseCount || 0,
                        s3SessionPrefix: s3SessionPrefix || null,
                        audioUrl: uploadRes.url
                    },
                    []
                ).catch(err => console.error('[AI] Post-retry transcription failed:', err));
            } else {
                const keepLocal = (process.env.KEEP_RECORDINGS || '').toLowerCase() === 'true'
                    || ['local', 'both', 's3-local'].includes(guildState.recordingStorage?.mode);
                if (!keepLocal) {
                    try {
                        if (existsSync(mp3Path)) unlinkSync(mp3Path);
                        try { rmdirSync(dirname(mp3Path)); } catch {}
                    } catch {}
                }
            }

            return;
        }

        // 4. Slash Commands & Context Menu Commands
        if (interaction.isChatInputCommand() || interaction.isContextMenuCommand()) {
            const cmdType = interaction.isUserContextMenuCommand()
                ? ApplicationCommandType.User
                : interaction.isMessageContextMenuCommand()
                    ? ApplicationCommandType.Message
                    : ApplicationCommandType.ChatInput;

            const command = client.commands.get(getCommandKey(cmdType, interaction.commandName));
            if (!command) {
                console.error(`Command not found: [${cmdType}] ${interaction.commandName}`);
                return;
            }

            const cooldownResult = checkCooldown(interaction, command, client);
            if (cooldownResult) {
                return interaction.reply({
                    content: cooldownResult,
                    flags: 'Ephemeral'
                });
            }

            try {
                await command.execute(interaction, client);
            } catch (error) {
                console.error(`Error executing command ${interaction.commandName}:`, error);

                const errorMessage = {
                    content: tg(client, interaction.guildId, 'common.commandError'),
                    flags: 'Ephemeral'
                };

                if (interaction.replied || interaction.deferred) {
                    await interaction.followUp(errorMessage).catch(() => {});
                } else {
                    await interaction.reply(errorMessage).catch(() => {});
                }
            }
        }

        // 5. Autocomplete
        if (interaction.type === InteractionType.ApplicationCommandAutocomplete) {
            const command = client.commands.get(getCommandKey(ApplicationCommandType.ChatInput, interaction.commandName));
            if (!command || !command.autocomplete) return;

            try {
                await command.autocomplete(interaction, client);
            } catch (error) {
                console.error('Autocomplete error:', error);
            }
        }
    }
};

function checkCooldown(interaction, command, client) {
    if (!command.cooldown) return null;

    const { cooldowns } = client;
    const cooldownAmount = (command.cooldown || 3) * 1000;

    if (!cooldowns.has(command.data.name)) {
        cooldowns.set(command.data.name, new Map());
    }

    const now = Date.now();
    const timestamps = cooldowns.get(command.data.name);
    const key = `${interaction.guildId || 'dm'}:${interaction.user.id}`;

    if (timestamps.has(key)) {
        const expirationTime = timestamps.get(key) + cooldownAmount;
        if (now < expirationTime) {
            const timeLeft = ((expirationTime - now) / 1000).toFixed(1);
            return tg(client, interaction.guildId, 'common.commandCooldown', {
                seconds: timeLeft,
                command: command.data.name
            });
        }
    }

    timestamps.set(key, now);
    setTimeout(() => timestamps.delete(key), cooldownAmount);

    return null;
}
