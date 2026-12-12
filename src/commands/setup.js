const { SlashCommandBuilder, PermissionFlagsBits, ChannelType, EmbedBuilder } = require('discord.js');
const { successEmbed, errorEmbed, infoEmbed } = require('../utils/embeds');
const DataStore = require('../utils/DataStore');
const config = require('../config/bot');
const { tg, getGuildLocale, locales } = require('../utils/i18n');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('voice-setup')
        .setDescription('Configure the dynamic voice channel system.')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(subcommand =>
            subcommand
                .setName('channel')
                .setDescription('Add or remove a skeleton template or office trigger channel.')
                .addChannelOption(option =>
                    option
                        .setName('channel')
                        .setDescription('Voice channel to configure.')
                        .addChannelTypes(ChannelType.GuildVoice)
                        .setRequired(true)
                )
                .addStringOption(option =>
                    option
                        .setName('mode')
                        .setDescription('Configuration mode for the channel.')
                        .setRequired(false)
                        .addChoices(
                            { name: 'Template (Default)', value: 'template' },
                            { name: 'Office Trigger', value: 'office' }
                        )
                )
                .addStringOption(option =>
                    option
                        .setName('name-format')
                        .setDescription('Custom office name format using {username} (Office Trigger mode only).')
                        .setRequired(false)
                        .setMaxLength(80)
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('list')
                .setDescription('View all configured office triggers, templates, recording, and language.')
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('language')
                .setDescription('Set the bot language for this server.')
                .addStringOption(option =>
                    option
                        .setName('locale')
                        .setDescription('Language to use in this server.')
                        .setRequired(true)
                        .addChoices(
                            { name: 'English (en)', value: 'en' },
                            { name: 'Português (pt)', value: 'pt' },
                            { name: 'Español (es)', value: 'es' }
                        )
                )
        )
        .addSubcommand(subcommand =>
            subcommand
                .setName('purge')
                .setDescription('Remove channels from config that no longer exist in the server.')
        ),

    cooldown: 3,

    async execute(interaction, client) {
        const subcommand = interaction.options.getSubcommand();

        switch (subcommand) {
            case 'channel': {
                const mode = interaction.options.getString('mode') || 'template';
                if (mode === 'office') {
                    await setupOffice(interaction, client);
                } else {
                    await setupSkeleton(interaction, client);
                }
                break;
            }
            case 'list':
                await listConfig(interaction, client);
                break;
            case 'language':
                await setLanguage(interaction, client);
                break;
            case 'purge':
                await purgeInexistentChannels(interaction, client);
                break;
        }
    }
};

async function setupOffice(interaction, client) {
    const channel = interaction.options.getChannel('channel');
    const customFormat = interaction.options.getString('name-format')?.trim() || null;
    const guildId = interaction.guild.id;
    const state = client.getGuildState(guildId);

    if (state.offices.has(channel.id)) {
        return interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'setup.cannotUseDynamicOffice'))],
            flags: 'Ephemeral'
        });
    }

    if (state.skeletons.has(channel.id)) {
        return interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'setup.cannotUseSkeletonClone'))],
            flags: 'Ephemeral'
        });
    }

    if (state.templates.has(channel.id)) {
        return interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'setup.cannotUseSkeletonAsOffice'))],
            flags: 'Ephemeral'
        });
    }

    // Toggle removal if already registered as an office trigger
    if (state.officeTriggers.has(channel.id)) {
        const activeFromTrigger = [...state.offices.values()].filter(o => o.triggerChannelId === channel.id).length;
        if (activeFromTrigger > 0) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'setup.cannotRemoveOfficeActive', { count: activeFromTrigger })
                )],
                flags: 'Ephemeral'
            });
        }

        await client.channelManager.removeOfficeTrigger(channel.id, guildId);
        return interaction.reply({
            embeds: [successEmbed(
                tg(client, guildId, 'setup.officeRemovedTitle'),
                tg(client, guildId, 'setup.officeRemovedDesc', { channel: `${channel}` })
            )],
            flags: 'Ephemeral'
        });
    }

    if (!channel.parent) {
        return interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'setup.needCategory'))],
            flags: 'Ephemeral'
        });
    }

    await interaction.deferReply({ flags: 'Ephemeral' });

    await client.channelManager.addOfficeTrigger(channel.id, guildId, customFormat);
    const effectiveFormat = customFormat || config.offices.channelNameFormat;

    await interaction.editReply({
        embeds: [successEmbed(
            tg(client, guildId, 'setup.officeAddedTitle'),
            tg(client, guildId, 'setup.officeAddedDesc', {
                channel: `${channel}`,
                category: `${channel.parent}`,
                format: effectiveFormat
            })
        )]
    });
}

async function setupSkeleton(interaction, client) {
    const channel = interaction.options.getChannel('channel');
    const guildId = interaction.guild.id;
    const state = client.getGuildState(guildId);

    if (state.offices.has(channel.id)) {
        return interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'setup.cannotUseDynamicOffice'))],
            flags: 'Ephemeral'
        });
    }

    if (state.skeletons.has(channel.id)) {
        return interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'setup.cannotUseSkeletonClone'))],
            flags: 'Ephemeral'
        });
    }

    if (state.officeTriggers.has(channel.id)) {
        return interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'setup.cannotUseOfficeAsSkeleton'))],
            flags: 'Ephemeral'
        });
    }

    if (state.templates.has(channel.id)) {
        const template = state.templates.get(channel.id);

        if (channel.members.size > 0) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'setup.cannotRemoveTemplateOccupied', { count: channel.members.size })
                )],
                flags: 'Ephemeral'
            });
        }

        const activeClones = template.activeChannels?.size || 0;
        if (activeClones > 0) {
            return interaction.reply({
                embeds: [errorEmbed(
                    tg(client, guildId, 'common.error'),
                    tg(client, guildId, 'setup.cannotRemoveTemplateActive', { count: activeClones })
                )],
                flags: 'Ephemeral'
            });
        }

        await client.channelManager.removeSkeletonTemplate(channel.id, guildId);

        return interaction.reply({
            embeds: [successEmbed(
                tg(client, guildId, 'setup.templateRemovedTitle'),
                tg(client, guildId, 'setup.templateRemovedDesc', { channel: `${channel}` })
            )],
            flags: 'Ephemeral'
        });
    }

    const baseName = channel.name.replace(/\s*#\d+$/, '').trim();
    if (!baseName) {
        return interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'setup.invalidBaseName'))],
            flags: 'Ephemeral'
        });
    }

    await interaction.deferReply({ flags: 'Ephemeral' });

    await client.channelManager.addSkeletonTemplate(channel.id, guildId);

    try {
        const newName = client.channelManager.formatSkeletonName(guildId, baseName, 1);
        if (channel.name !== newName) {
            await channel.setName(newName);
        }
    } catch (error) {
        console.error('Error renaming template channel:', error);
    }

    await interaction.editReply({
        embeds: [successEmbed(
            tg(client, guildId, 'setup.templateAddedTitle'),
            tg(client, guildId, 'setup.templateAddedDesc', {
                channel: `${channel}`,
                baseName
            })
        )]
    });
}

async function listConfig(interaction, client) {
    const guildId = interaction.guild.id;
    const state = client.getGuildState(guildId);
    const activeLocale = getGuildLocale(client, guildId);
    const localeLabel = locales[activeLocale]?.localeName || activeLocale;

    const officesLines = [];
    for (const [channelId, tr] of state.officeTriggers) {
        const fmt = tr.nameFormat || config.offices.channelNameFormat;
        officesLines.push(`- <#${channelId}> • \`${fmt}\``);
    }

    const templateLines = [];
    for (const [templateId, data] of state.templates) {
        const activeCount = data.activeChannels?.size || 0;
        templateLines.push(`- <#${templateId}> • \`${activeCount}\` active`);
    }

    let recValue = tg(client, guildId, 'setup.listNoRecording');
    if (state.recordingConfig?.voiceChannelId) {
        const destId = state.recordingConfig.threadId || state.recordingConfig.channelId;
        recValue = tg(client, guildId, 'setup.listRecordingValue', {
            voice: `<#${state.recordingConfig.voiceChannelId}>`,
            archive: destId ? `<#${destId}>` : tg(client, guildId, 'common.none')
        });
    }

    const storage = state.recordingStorage || { mode: 'catbox', folder: null };
    const storageValue = tg(client, guildId, 'setup.listStorageValue', {
        mode: storage.mode || 'catbox',
        folder: storage.folder || `recordings/${guildId}`
    });

    const embed = new EmbedBuilder()
        .setColor('#8baafc')
        .setTitle(tg(client, guildId, 'setup.listTitle'))
        .addFields(
            {
                name: tg(client, guildId, 'setup.listOfficesField'),
                value: officesLines.length > 0 ? officesLines.join('\n') : tg(client, guildId, 'setup.listNoOffices'),
                inline: false
            },
            {
                name: tg(client, guildId, 'setup.listTemplatesField'),
                value: templateLines.length > 0 ? templateLines.join('\n') : tg(client, guildId, 'setup.listNoTemplates'),
                inline: false
            },
            {
                name: tg(client, guildId, 'setup.listRecordingField'),
                value: recValue,
                inline: true
            },
            {
                name: tg(client, guildId, 'setup.listStorageField'),
                value: storageValue,
                inline: true
            },
            {
                name: tg(client, guildId, 'setup.listLanguageField'),
                value: `${localeLabel} (\`${activeLocale}\`)`,
                inline: true
            }
        )
        .setTimestamp();

    await interaction.reply({ embeds: [embed], flags: 'Ephemeral' });
}

async function setLanguage(interaction, client) {
    const guildId = interaction.guild.id;
    const code = interaction.options.getString('locale');

    await client.channelManager.setGuildLanguage(code, guildId);
    const languageName = locales[code]?.localeName || code;

    await interaction.reply({
        embeds: [successEmbed(
            tg(client, guildId, 'setup.languageUpdatedTitle'),
            tg(client, guildId, 'setup.languageUpdatedDesc', { language: languageName, code })
        )],
        flags: 'Ephemeral'
    });
}

async function purgeInexistentChannels(interaction, client) {
    await interaction.deferReply({ flags: 'Ephemeral' });

    const removed = [];
    const guild = interaction.guild;
    const guildId = guild.id;
    const dataStore = new DataStore(guildId);
    const savedData = await dataStore.load();

    if (Array.isArray(savedData.offices?.triggers)) {
        for (const trigger of savedData.offices.triggers) {
            if (!guild.channels.cache.has(trigger.channelId)) {
                await client.channelManager.removeOfficeTrigger(trigger.channelId, guildId);
                removed.push(`- **Office Trigger** (ID: \`${trigger.channelId}\`)`);
            }
        }
    }

    if (Array.isArray(savedData.skeletons)) {
        for (const skeleton of savedData.skeletons) {
            if (!guild.channels.cache.has(skeleton.templateId)) {
                await client.channelManager.removeSkeletonTemplate(skeleton.templateId, guildId);
                removed.push(`- **Template** (ID: \`${skeleton.templateId}\`)`);
            }
        }
    }

    if (removed.length === 0) {
        return interaction.editReply({
            embeds: [infoEmbed(
                tg(client, guildId, 'setup.purgeNothingTitle'),
                tg(client, guildId, 'setup.purgeNothingDesc')
            )]
        });
    }

    await interaction.editReply({
        embeds: [successEmbed(
            tg(client, guildId, 'setup.purgeDoneTitle'),
            tg(client, guildId, 'setup.purgeDoneDesc', { removed: removed.join('\n') })
        )]
    });
}
