const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder } = require('discord.js');
const DataStore = require('../utils/DataStore');
const { sanitizeFolderName } = require('../utils/recordingStorage');
const { isS3Configured } = require('../utils/s3Upload');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const { tg } = require('../utils/i18n');

const VALID_LOG_TYPES = [
    ChannelType.GuildText,
    ChannelType.PublicThread,
    ChannelType.PrivateThread,
    ChannelType.AnnouncementThread,
    ChannelType.GuildAnnouncement
];

function validateLogChannel(channel, guild) {
    if (!channel || !VALID_LOG_TYPES.includes(channel.type)) {
        return { ok: false, key: 'record.invalidLogChannel' };
    }
    const me = guild.members.me;
    const perms = channel.permissionsFor(me);
    const canSend = channel.isThread()
        ? perms?.has(PermissionFlagsBits.SendMessagesInThreads)
        : perms?.has(PermissionFlagsBits.SendMessages);

    if (!perms?.has(PermissionFlagsBits.ViewChannel) || !canSend) {
        return { ok: false, key: 'record.missingLogPermissions' };
    }
    return { ok: true };
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('record')
        .setDescription('Configure or control voice channel recording.')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub =>
            sub.setName('setup')
                .setDescription('Configure automatic recording for a voice channel.')
                .addChannelOption(opt =>
                    opt.setName('channel')
                        .setDescription('Voice channel to automatically record.')
                        .addChannelTypes(ChannelType.GuildVoice)
                        .setRequired(true)
                )
                .addChannelOption(opt =>
                    opt.setName('log')
                        .setDescription('Text channel or thread where recordings and reports are sent.')
                        .addChannelTypes(...VALID_LOG_TYPES)
                        .setRequired(true)
                )
        )
        .addSubcommand(sub =>
            sub.setName('start')
                .setDescription('Start an on-demand recording (1 active recording per server).')
                .addChannelOption(opt =>
                    opt.setName('channel')
                        .setDescription('Voice channel to record (defaults to your current voice channel).')
                        .addChannelTypes(ChannelType.GuildVoice)
                        .setRequired(false)
                )
                .addChannelOption(opt =>
                    opt.setName('log')
                        .setDescription('Text channel or thread for output (defaults to configured archive or current channel).')
                        .addChannelTypes(...VALID_LOG_TYPES)
                        .setRequired(false)
                )
        )
        .addSubcommand(sub =>
            sub.setName('stop')
                .setDescription('Manually stop the active recording.')
        )
        .addSubcommand(sub =>
            sub.setName('storage')
                .setDescription('Configure where call recording files and reports are saved.')
                .addStringOption(opt =>
                    opt.setName('mode')
                        .setDescription('Where to store/deliver finished recording files.')
                        .setRequired(true)
                        .addChoices(
                            { name: 'Catbox Upload (default)', value: 'catbox' },
                            { name: 'S3 / R2 / MinIO Object Storage', value: 's3' },
                            { name: 'S3 / R2 / MinIO + Local Copy', value: 's3-local' },
                            { name: 'Discord Attachment (<= 8 MB)', value: 'discord' },
                            { name: 'Local Disk Only', value: 'local' },
                            { name: 'Catbox + Local Copy', value: 'both' }
                        )
                )
                .addStringOption(opt =>
                    opt.setName('folder')
                        .setDescription('Optional subfolder inside RECORDINGS_DIR (e.g. staff-meetings).')
                        .setRequired(false)
                        .setMaxLength(80)
                )
        )
        .addSubcommand(sub =>
            sub.setName('disable')
                .setDescription('Disable automatic recording for this server.')
        )
        .addSubcommand(sub =>
            sub.setName('status')
                .setDescription('Show the current recording status.')
        ),

    async execute(interaction, client) {
        const sub = interaction.options.getSubcommand();
        const guild = interaction.guild;
        const guildId = guild.id;
        const guildState = client.getGuildState(guildId);

        if (sub === 'setup') {
            const voiceChannel = interaction.options.getChannel('channel');
            const logChannel = interaction.options.getChannel('log');

            const check = validateLogChannel(logChannel, guild);
            if (!check.ok) {
                return interaction.reply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, check.key, { channel: `${logChannel}` })
                    )],
                    flags: 'Ephemeral'
                });
            }

            const dataStore = new DataStore(guildId);
            const data = await dataStore.load();

            data.recording = {
                voiceChannelId: voiceChannel.id,
                channelId: logChannel.isThread() ? logChannel.parentId : logChannel.id,
                threadId: logChannel.isThread() ? logChannel.id : null
            };

            await dataStore.save(data);
            guildState.recordingConfig = data.recording;

            return interaction.reply({
                embeds: [successEmbed(
                    tg(client, guildId, 'record.setupTitle'),
                    tg(client, guildId, 'record.setupDesc', {
                        voice: `<#${voiceChannel.id}>`,
                        dest: `<#${logChannel.id}>`
                    })
                )],
                flags: 'Ephemeral'
            });
        }

        if (sub === 'storage') {
            const mode = interaction.options.getString('mode');
            const rawFolder = interaction.options.getString('folder');
            let folder = null;

            if ((mode === 's3' || mode === 's3-local') && !isS3Configured()) {
                return interaction.reply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, 'record.storageS3NotConfigured')
                    )],
                    flags: 'Ephemeral'
                });
            }

            if (rawFolder) {
                folder = sanitizeFolderName(rawFolder);
                if (!folder) {
                    return interaction.reply({
                        embeds: [errorEmbed(
                            tg(client, guildId, 'common.error'),
                            tg(client, guildId, 'record.storageInvalidFolder')
                        )],
                        flags: 'Ephemeral'
                    });
                }
            }

            const storageConfig = { mode, folder };
            const dataStore = new DataStore(guildId);
            const data = await dataStore.load();
            data.recordingStorage = storageConfig;
            await dataStore.save(data);
            guildState.recordingStorage = storageConfig;

            return interaction.reply({
                embeds: [successEmbed(
                    tg(client, guildId, 'record.storageUpdatedTitle'),
                    tg(client, guildId, 'record.storageUpdatedDesc', {
                        mode,
                        folder: folder || `recordings/${guildId}`
                    })
                )],
                flags: 'Ephemeral'
            });
        }

        if (sub === 'start') {
            const recorder = client.getVoiceRecorder(guildId);

            if (recorder.isRecording()) {
                const activeId = recorder.getActiveChannelId();
                return interaction.reply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, 'record.alreadyRecording', { channel: `<#${activeId}>` })
                    )],
                    flags: 'Ephemeral'
                });
            }

            if (recorder.isBusy()) {
                return interaction.reply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, 'record.busyState')
                    )],
                    flags: 'Ephemeral'
                });
            }

            const voiceChannel = interaction.options.getChannel('channel') || interaction.member.voice?.channel;
            if (!voiceChannel || voiceChannel.type !== ChannelType.GuildVoice) {
                return interaction.reply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, 'record.noVoiceChannel')
                    )],
                    flags: 'Ephemeral'
                });
            }

            const voicePerms = voiceChannel.permissionsFor(guild.members.me);
            if (!voicePerms?.has(PermissionFlagsBits.Connect) || !voicePerms?.has(PermissionFlagsBits.ViewChannel)) {
                return interaction.reply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, 'record.missingVoicePermissions', { channel: `<#${voiceChannel.id}>` })
                    )],
                    flags: 'Ephemeral'
                });
            }

            const defaultDestId = guildState.recordingConfig?.threadId || guildState.recordingConfig?.channelId;
            let logChannel = interaction.options.getChannel('log');
            if (!logChannel && defaultDestId) {
                logChannel = await client.channels.fetch(defaultDestId).catch(() => null);
            }
            if (!logChannel) {
                logChannel = interaction.channel;
            }

            const check = validateLogChannel(logChannel, guild);
            if (!check.ok) {
                return interaction.reply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, check.key, { channel: `${logChannel}` })
                    )],
                    flags: 'Ephemeral'
                });
            }

            await interaction.deferReply({ flags: 'Ephemeral' });

            const started = await recorder.startRecording(voiceChannel, {
                logChannelId: logChannel.id,
                mode: 'on-demand'
            });

            if (!started) {
                return interaction.editReply({
                    embeds: [errorEmbed(
                        tg(client, guildId, 'common.error'),
                        tg(client, guildId, 'record.busyState')
                    )]
                });
            }

            return interaction.editReply({
                embeds: [successEmbed(
                    tg(client, guildId, 'record.startedTitle'),
                    tg(client, guildId, 'record.startedDesc', {
                        voice: `<#${voiceChannel.id}>`,
                        dest: `<#${logChannel.id}>`
                    })
                )]
            });
        }

        if (sub === 'stop') {
            const recorder = client.getVoiceRecorder(guildId);
            if (recorder && recorder.isRecording()) {
                const recConfig = guildState.recordingConfig;
                const destId = recorder.targetLogChannelId || recConfig?.threadId || recConfig?.channelId;
                await interaction.reply({ content: tg(client, guildId, 'record.stopping'), flags: 'Ephemeral' });
                await recorder.stopRecording(destId);
                return interaction.editReply({
                    content: tg(client, guildId, 'record.stopped', { dest: destId ? `<#${destId}>` : '' })
                });
            }

            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'record.notRecording')
                )],
                flags: 'Ephemeral'
            });
        }

        if (sub === 'disable') {
            const dataStore = new DataStore(guildId);
            const data = await dataStore.load();
            data.recording = null;
            await dataStore.save(data);
            guildState.recordingConfig = null;

            return interaction.reply({
                embeds: [successEmbed(
                    tg(client, guildId, 'record.disabledTitle'),
                    tg(client, guildId, 'record.disabledDesc')
                )],
                flags: 'Ephemeral'
            });
        }

        if (sub === 'status') {
            const recorder = guildState.voiceRecorder;
            const recConfig = guildState.recordingConfig;
            const storage = guildState.recordingStorage || { mode: 'catbox', folder: null };
            const isRecording = recorder?.isRecording() || false;
            const isPaused = recorder?.isPaused() || false;

            if (!recConfig && !isRecording) {
                return interaction.reply({
                    content: tg(client, guildId, 'record.notConfigured'),
                    flags: 'Ephemeral'
                });
            }

            const activeVoiceId = isRecording ? recorder.getActiveChannelId() : recConfig?.voiceChannelId;
            const destId = (isRecording ? recorder.targetLogChannelId : null)
                || recConfig?.threadId
                || recConfig?.channelId;

            const statusLabel = isPaused
                ? tg(client, guildId, 'record.statusPaused')
                : isRecording
                    ? tg(client, guildId, 'record.statusRecording')
                    : tg(client, guildId, 'record.statusIdle');

            const embed = new EmbedBuilder()
                .setTitle(tg(client, guildId, 'record.statusTitle'))
                .setColor(isPaused ? 0xFBBF24 : isRecording ? 0xED4245 : 0x8baafc)
                .setTimestamp();

            embed.addFields(
                {
                    name: tg(client, guildId, 'record.statusField'),
                    value: `\`${statusLabel}\``,
                    inline: true
                },
                {
                    name: tg(client, guildId, 'record.voiceField'),
                    value: activeVoiceId ? `<#${activeVoiceId}>` : tg(client, guildId, 'common.none'),
                    inline: true
                },
                {
                    name: tg(client, guildId, 'record.archiveField'),
                    value: destId ? `<#${destId}>` : tg(client, guildId, 'common.none'),
                    inline: true
                },
                {
                    name: tg(client, guildId, 'record.storageField'),
                    value: `\`${storage.mode}\`${storage.folder ? ` (${storage.folder})` : ''}`,
                    inline: true
                }
            );

            if (isRecording && recorder) {
                const modeLabel = recorder.getMode() === 'on-demand'
                    ? tg(client, guildId, 'record.modeOnDemand')
                    : tg(client, guildId, 'record.modeAuto');

                embed.addFields(
                    {
                        name: tg(client, guildId, 'record.modeField'),
                        value: `\`${modeLabel}\``,
                        inline: true
                    },
                    {
                        name: tg(client, guildId, 'record.durationField'),
                        value: `${recorder.getRecordingDuration()} / 2h 00m 00s`,
                        inline: true
                    }
                );

                const markers = recorder.getMarkers();
                if (markers.length > 0) {
                    embed.addFields({
                        name: `${tg(client, guildId, 'record.markersField')} (${markers.length})`,
                        value: markers.slice(-5).map(m => `\`${m.timestampStr}\` — ${m.label}`).join('\n'),
                        inline: false
                    });
                }

                const participants = recorder.getParticipants();
                embed.addFields({
                    name: tg(client, guildId, 'record.participantsField', { count: participants.length }),
                    value: participants.length > 0
                        ? participants.map(id => `<@${id}>`).join('\n')
                        : tg(client, guildId, 'record.participantsEmpty'),
                    inline: false
                });
            }

            return interaction.reply({ embeds: [embed], flags: 'Ephemeral' });
        }
    }
};
