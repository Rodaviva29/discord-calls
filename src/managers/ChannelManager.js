const { ChannelType, PermissionFlagsBits } = require('discord.js');
const config = require('../config/bot');
const RateLimiter = require('../utils/RateLimiter');
const DataStore = require('../utils/DataStore');
const db = require('../db/database');
const { tg } = require('../utils/i18n');
const { setVoiceStatus } = require('../utils/officeHelpers');

class ChannelManager {
    constructor(client) {
        this.client = client;
        this.rateLimiter = new RateLimiter(client);
        this.pendingDeletions = new Map();
        this.creatingChannels = new Set();
        this.dataStores = new Map(); // guildId -> DataStore
    }

    log(...args) {
        if (config.debug) console.log(...args);
    }

    getDataStore(guildId) {
        let ds = this.dataStores.get(guildId);
        if (!ds) {
            ds = new DataStore(guildId);
            this.dataStores.set(guildId, ds);
        }
        return ds;
    }

    getState(guildId) {
        return this.client.getGuildState(guildId);
    }

    async initialize() {
        const guildIds = await DataStore.listGuildIds();
        this.log(`Configured guilds: ${guildIds.length}`);

        for (const guildId of guildIds) {
            await this.initializeGuild(guildId);
        }
    }

    async initializeGuild(guildId) {
        const ds = this.getDataStore(guildId);
        const savedData = await ds.load();
        const state = this.getState(guildId);

        this.log(`[${guildId}] Data:`, JSON.stringify(savedData, null, 2));

        if (savedData.language) {
            state.language = savedData.language;
        }
        if (savedData.settings) {
            state.settings = { ...state.settings, ...savedData.settings };
        }
        if (savedData.recordingStorage) {
            state.recordingStorage = savedData.recordingStorage;
        }

        state.officeTriggers.clear();
        if (Array.isArray(savedData.offices?.triggers)) {
            for (const trigger of savedData.offices.triggers) {
                if (trigger?.channelId) {
                    state.officeTriggers.set(trigger.channelId, {
                        channelId: trigger.channelId,
                        nameFormat: trigger.nameFormat || null
                    });
                    this.log(`[${guildId}] Office trigger loaded: ${trigger.channelId}`);
                }
            }
        }

        if (savedData.skeletons?.length > 0) {
            for (const skeleton of savedData.skeletons) {
                state.templates.set(skeleton.templateId, {
                    ...skeleton,
                    activeChannels: new Set()
                });
                this.log(`[${guildId}] Template loaded: ${skeleton.templateId}`);
            }
        }

        await this.cleanupOrphanChannels(guildId);
    }

    _getOfficePrefixes(state) {
        const prefixes = new Set();
        const defaultPrefix = config.offices.channelNameFormat.split('{username}')[0];
        if (defaultPrefix) prefixes.add(defaultPrefix);

        for (const trigger of state.officeTriggers.values()) {
            if (trigger.nameFormat && trigger.nameFormat.includes('{username}')) {
                const p = trigger.nameFormat.split('{username}')[0];
                if (p) prefixes.add(p);
            }
        }
        return [...prefixes];
    }

    async cleanupOrphanChannels(guildId) {
        let guild = this.client.guilds.cache.get(guildId);
        if (!guild) {
            try {
                guild = await this.client.guilds.fetch(guildId);
            } catch {
                this.log(`Guild ${guildId} unreachable`);
                return;
            }
        }

        const state = this.getState(guildId);
        this.log(`[${guildId}] Checking orphan channels in: ${guild.name}`);

        await guild.channels.fetch();
        const channels = guild.channels.cache.filter(c => c.type === ChannelType.GuildVoice);

        // ========== OFFICES ==========
        const officePrefixes = this._getOfficePrefixes(state);

        for (const [, channel] of channels) {
            if (state.officeTriggers.has(channel.id) || state.templates.has(channel.id)) continue;

            const matchesPrefix = officePrefixes.some(prefix => prefix && channel.name.startsWith(prefix));
            if (matchesPrefix) {
                if (channel.members.size === 0) {
                    try {
                        await channel.delete('Orphan office cleanup on startup');
                        this.log(`Orphan office removed: ${channel.name}`);
                    } catch (error) {
                        console.error(`Error removing orphan office: ${error.message}`);
                    }
                } else {
                    const ownerId = channel.members.first()?.id;
                    if (ownerId) {
                        state.offices.set(channel.id, {
                            ownerId,
                            channelId: channel.id,
                            triggerChannelId: null,
                            nameFormat: config.offices.channelNameFormat,
                            createdAt: Date.now()
                        });
                        this.log(`Office recovered: ${channel.name} (owner: ${ownerId})`);
                    }
                }
            }
        }

        // ========== SKELETONS ==========
        for (const [templateId, template] of state.templates) {
            const templateChannel = guild.channels.cache.get(templateId);

            if (!templateChannel) {
                this.log(`Template ${templateId} not found, removing`);
                state.templates.delete(templateId);
                continue;
            }

            const baseName = this.extractBaseName(templateChannel.name, guildId);
            template.activeChannels = new Set();

            const regex = this.buildSkeletonRegex(baseName, guildId);

            const generatedChannels = [];
            for (const [, channel] of channels) {
                if (channel.id === templateId) continue;
                const match = channel.name.match(regex);
                if (match) {
                    const number = this.parseSkeletonNumber(match[1]);
                    if (number >= 2) {
                        generatedChannels.push({
                            channel,
                            number,
                            isEmpty: channel.members.size === 0
                        });
                    }
                }
            }

            generatedChannels.sort((a, b) => a.number - b.number);

            for (const { channel, number, isEmpty } of generatedChannels) {
                if (!isEmpty) {
                    template.activeChannels.add(channel.id);
                    state.skeletons.set(channel.id, {
                        channelId: channel.id,
                        templateId,
                        number,
                        createdAt: Date.now()
                    });
                }
            }

            const templateIsEmpty = templateChannel.members.size === 0;
            const emptyGeneratedChannels = generatedChannels.filter(c => c.isEmpty);
            const totalEmpty = (templateIsEmpty ? 1 : 0) + emptyGeneratedChannels.length;

            if (totalEmpty > config.skeleton.minAvailableChannels) {
                const toRemoveCount = totalEmpty - config.skeleton.minAvailableChannels;
                const emptyToDelete = emptyGeneratedChannels
                    .sort((a, b) => b.number - a.number)
                    .slice(0, toRemoveCount);

                for (const { channel } of emptyToDelete) {
                    try {
                        await channel.delete('Empty skeleton channel cleanup on startup');
                    } catch (error) {
                        console.error(`Error removing channel: ${error.message}`);
                    }
                }

                const remainingEmpty = emptyGeneratedChannels.filter(c => !emptyToDelete.includes(c));
                for (const { channel, number } of remainingEmpty) {
                    template.activeChannels.add(channel.id);
                    state.skeletons.set(channel.id, {
                        channelId: channel.id,
                        templateId,
                        number,
                        createdAt: Date.now()
                    });
                }
            } else {
                for (const { channel, number } of emptyGeneratedChannels) {
                    template.activeChannels.add(channel.id);
                    state.skeletons.set(channel.id, {
                        channelId: channel.id,
                        templateId,
                        number,
                        createdAt: Date.now()
                    });
                }
            }

            if (template.activeChannels.size > 0) {
                await this.renumberSkeletonChannels(guild, template);
            }
        }

        this.log(`[${guildId}] Startup check complete`);
    }

    // ==================== HANDLERS ====================

    async handleJoin(voiceState) {
        const channel = voiceState.channel;
        const member = voiceState.member;
        const state = this.getState(voiceState.guild.id);

        this.log(`${member.user.tag} joined: ${channel.name} (${channel.id})`);

        const officeTrigger = state.officeTriggers.get(channel.id);
        if (officeTrigger) {
            await this.handleOfficeJoin(voiceState, officeTrigger);
            return;
        }

        const templateData = state.templates.get(channel.id);
        if (templateData) {
            await this.handleSkeletonJoin(voiceState, templateData);
            return;
        }

        for (const [, template] of state.templates) {
            if (template.activeChannels?.has(channel.id)) {
                await this.handleSkeletonChannelJoin(voiceState, template);
                return;
            }
        }
    }

    async handleLeave(voiceState) {
        const channel = voiceState.channel;
        if (!channel) return;
        const state = this.getState(voiceState.guild.id);

        if (state.offices.has(channel.id)) {
            await this.handleOfficeLeave(voiceState);
            return;
        }

        const templateData = state.templates.get(channel.id);
        if (templateData) {
            await this.handleSkeletonTemplateLeave(voiceState, templateData);
            return;
        }

        for (const [, template] of state.templates) {
            if (template.activeChannels?.has(channel.id)) {
                await this.handleSkeletonChannelLeave(voiceState, template);
                return;
            }
        }
    }

    // ==================== OFFICES ====================

    async handleOfficeJoin(voiceState, triggerConfig) {
        const member = voiceState.member;
        const guildId = voiceState.guild.id;
        const state = this.getState(guildId);

        const existingOffice = [...state.offices.values()]
            .find(office => office.ownerId === member.id);

        if (existingOffice) {
            try {
                const channel = voiceState.guild.channels.cache.get(existingOffice.channelId);
                if (channel) {
                    await member.voice.setChannel(channel);
                    return;
                }
            } catch (error) {
                console.error('Error moving user to existing office:', error);
            }
        }

        if (!this.rateLimiter.canCreateChannel(member.id, guildId)) {
            const waitTime = this.rateLimiter.getTimeUntilCanCreate(member.id, guildId);

            if (this.rateLimiter.isBlacklisted(member.id, guildId)) {
                this.log(`${member.user.tag} is temporarily blacklisted`);
                return;
            }

            if (waitTime > 0 && waitTime < 30000) {
                const pendingKey = `office-pending-${guildId}-${member.id}`;

                if (this.pendingDeletions.has(pendingKey)) {
                    clearTimeout(this.pendingDeletions.get(pendingKey));
                }

                const timeout = setTimeout(async () => {
                    this.pendingDeletions.delete(pendingKey);
                    const currentMember = voiceState.guild.members.cache.get(member.id);
                    if (currentMember?.voice?.channelId === triggerConfig.channelId) {
                        await this.createOffice(voiceState, triggerConfig);
                    }
                }, waitTime + 100);

                this.pendingDeletions.set(pendingKey, timeout);
            }
            return;
        }

        await this.createOffice(voiceState, triggerConfig);
    }

    async createOffice(voiceState, triggerConfig) {
        const member = voiceState.member;
        const guildId = voiceState.guild.id;
        const state = this.getState(guildId);

        const existingOffice = [...state.offices.values()]
            .find(office => office.ownerId === member.id);

        if (existingOffice) {
            try {
                const channel = voiceState.guild.channels.cache.get(existingOffice.channelId);
                if (channel) {
                    await member.voice.setChannel(channel);
                    return;
                }
            } catch (error) {
                console.error('Error moving user to existing office:', error);
            }
        }

        if (!this.rateLimiter.canCreateChannel(member.id, guildId)) return;
        if (member.voice?.channelId !== triggerConfig.channelId) return;

        try {
            const nameFormat = triggerConfig.nameFormat
                || state.settings?.officeNameFormat
                || config.offices.channelNameFormat;
            const channelName = nameFormat.replace('{username}', member.displayName).slice(0, 100);

            const triggerChannel = voiceState.guild.channels.cache.get(triggerConfig.channelId);
            const permissionOverwrites = [];

            if (triggerChannel) {
                for (const [id, overwrite] of triggerChannel.permissionOverwrites.cache) {
                    const permissions = {
                        id,
                        type: overwrite.type,
                        allow: overwrite.allow.toArray(),
                        deny: overwrite.deny.toArray()
                    };

                    if (id !== voiceState.guild.id) {
                        if (!permissions.allow.includes(PermissionFlagsBits.ViewChannel)) {
                            permissions.allow.push(PermissionFlagsBits.ViewChannel);
                        }
                        permissions.deny = permissions.deny.filter(p => p !== PermissionFlagsBits.ViewChannel);
                    }

                    permissionOverwrites.push(permissions);
                }
            }

            permissionOverwrites.push({
                id: member.id,
                type: 1,
                allow: [
                    PermissionFlagsBits.ManageChannels,
                    PermissionFlagsBits.MoveMembers,
                    PermissionFlagsBits.MuteMembers,
                    PermissionFlagsBits.DeafenMembers,
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.Connect
                ]
            });

            const triggerPosition = triggerChannel ? triggerChannel.position : 0;

            const newChannel = await voiceState.guild.channels.create({
                name: channelName,
                type: ChannelType.GuildVoice,
                parent: triggerChannel?.parentId,
                userLimit: triggerChannel?.userLimit || config.offices.userLimit,
                bitrate: triggerChannel?.bitrate,
                permissionOverwrites
            });

            try {
                await newChannel.setPosition(triggerPosition + 1);
            } catch (posError) {
                console.error('Error positioning channel:', posError.message);
            }

            await setVoiceStatus(this.client, newChannel.id, tg(this.client, guildId, 'office.statusOpen'));

            state.offices.set(newChannel.id, {
                channelId: newChannel.id,
                ownerId: member.id,
                triggerChannelId: triggerConfig.channelId,
                nameFormat,
                createdAt: Date.now()
            });

            if (!member.voice?.channelId) {
                await newChannel.delete().catch(() => {});
                state.offices.delete(newChannel.id);
                return;
            }

            await member.voice.setChannel(newChannel);
            this.rateLimiter.recordAction(member.id, 'channelCreate', guildId);
            db.logVoiceEvent(guildId, 'office_created', { userId: member.id, channelId: newChannel.id });

            this.log(`Office created for ${member.user.tag} in guild ${guildId}`);
        } catch (error) {
            console.error('Error creating office:', error);
        }
    }

    async handleOfficeLeave(voiceState) {
        const channel = voiceState.channel;
        const state = this.getState(voiceState.guild.id);
        const officeData = state.offices.get(channel.id);

        if (!officeData) return;

        if (channel.members.size > 0) {
            if (this.pendingDeletions.has(channel.id)) {
                clearTimeout(this.pendingDeletions.get(channel.id));
                this.pendingDeletions.delete(channel.id);
            }
            return;
        }

        if (config.offices.deleteWhenEmpty) {
            const deleteDelay = state.settings?.officeDeleteDelayMs ?? config.offices.deleteDelayMs;
            const timeout = setTimeout(async () => {
                try {
                    const currentChannel = voiceState.guild.channels.cache.get(channel.id);
                    if (currentChannel && currentChannel.members.size === 0) {
                        await currentChannel.delete('Empty personal office');
                        state.offices.delete(channel.id);
                        db.logVoiceEvent(voiceState.guild.id, 'office_deleted', { channelId: channel.id });
                        this.log(`Office deleted: ${channel.name}`);
                    }
                } catch (error) {
                    if (error.code !== 10003) {
                        console.error('Error deleting office:', error);
                    }
                }
                this.pendingDeletions.delete(channel.id);
            }, deleteDelay);

            this.pendingDeletions.set(channel.id, timeout);
        }
    }

    // ==================== SKELETON CHANNELS ====================

    async handleSkeletonJoin(voiceState, templateData) {
        const guild = voiceState.guild;
        const emptyCount = this.countEmptySkeletonChannels(guild, templateData, true);

        if (emptyCount === 0) {
            if ((templateData.activeChannels?.size || 0) >= config.skeleton.maxChannelsPerTemplate) return;
            await this.createSkeletonChannel(voiceState, templateData);
        }
    }

    async handleSkeletonChannelJoin(voiceState, template) {
        const guild = voiceState.guild;
        const currentChannelId = voiceState.channel.id;
        const emptyCount = this.countEmptySkeletonChannels(guild, template, false, currentChannelId);

        if (emptyCount === 0) {
            if ((template.activeChannels?.size || 0) >= config.skeleton.maxChannelsPerTemplate) return;
            await this.createSkeletonChannel(voiceState, template);
        }
    }

    async handleSkeletonChannelLeave(voiceState, template) {
        const channel = voiceState.channel;
        const guild = voiceState.guild;

        if (channel.members.size > 0) return;
        if (channel.id === template.templateId) return;

        const pendingKey = `skeleton-${channel.id}`;
        if (this.pendingDeletions.has(pendingKey)) {
            clearTimeout(this.pendingDeletions.get(pendingKey));
        }

        const timeout = setTimeout(async () => {
            this.pendingDeletions.delete(pendingKey);
            await this.cleanupSkeletonChannels(guild, template);
        }, config.skeleton.deleteDelayMs);

        this.pendingDeletions.set(pendingKey, timeout);
    }

    async handleSkeletonTemplateLeave(voiceState, template) {
        const guild = voiceState.guild;
        const pendingKey = `skeleton-template-${template.templateId}`;

        if (this.pendingDeletions.has(pendingKey)) {
            clearTimeout(this.pendingDeletions.get(pendingKey));
        }

        const timeout = setTimeout(async () => {
            this.pendingDeletions.delete(pendingKey);
            await this.cleanupSkeletonChannels(guild, template);
        }, config.skeleton.deleteDelayMs);

        this.pendingDeletions.set(pendingKey, timeout);
    }

    countEmptySkeletonChannels(guild, template, excludeTemplate = false, excludeChannelId = null) {
        let count = 0;

        if (!excludeTemplate) {
            const templateChannel = guild.channels.cache.get(template.templateId);
            if (templateChannel && templateChannel.members.size === 0) count++;
        }

        if (template.activeChannels) {
            for (const channelId of template.activeChannels) {
                if (channelId === excludeChannelId) continue;
                const channel = guild.channels.cache.get(channelId);
                if (channel && channel.members.size === 0) count++;
            }
        }

        return count;
    }

    async createSkeletonChannel(voiceState, templateData) {
        if (this.creatingChannels.has(templateData.templateId)) return null;
        this.creatingChannels.add(templateData.templateId);

        const guild = voiceState.guild;
        const state = this.getState(guild.id);
        const templateChannel = guild.channels.cache.get(templateData.templateId);

        if (!templateChannel) {
            this.creatingChannels.delete(templateData.templateId);
            return null;
        }

        const baseName = this.extractBaseName(templateChannel.name, guild.id);
        const nextNumber = (templateData.activeChannels?.size || 0) + 2;

        const maxPerTemplate = this.getState(guild.id).settings?.skeletonMaxPerTemplate ?? config.skeleton.maxChannelsPerTemplate;
        if (nextNumber > maxPerTemplate + 1) {
            this.creatingChannels.delete(templateData.templateId);
            return null;
        }

        try {
            const channelName = this.formatSkeletonName(guild.id, baseName, nextNumber);

            let previousChannel = templateChannel;

            if (nextNumber > 2) {
                for (const channelId of templateData.activeChannels) {
                    const skeletonData = state.skeletons.get(channelId);
                    if (skeletonData && skeletonData.number === nextNumber - 1) {
                        const prevChannel = guild.channels.cache.get(channelId);
                        if (prevChannel) previousChannel = prevChannel;
                        break;
                    }
                }
            }

            const newChannel = await guild.channels.create({
                name: channelName,
                type: ChannelType.GuildVoice,
                parent: templateChannel.parentId,
                userLimit: templateChannel.userLimit || 0,
                bitrate: templateChannel.bitrate,
                permissionOverwrites: templateChannel.permissionOverwrites.cache.map(overwrite => ({
                    id: overwrite.id,
                    type: overwrite.type,
                    allow: overwrite.allow.toArray(),
                    deny: overwrite.deny.toArray()
                }))
            });

            try {
                await newChannel.setPosition(previousChannel.position + 1, { relative: false });
            } catch (posError) {
                this.log('Error positioning skeleton channel:', posError.message);
            }

            if (!templateData.activeChannels) templateData.activeChannels = new Set();
            templateData.activeChannels.add(newChannel.id);

            state.skeletons.set(newChannel.id, {
                channelId: newChannel.id,
                templateId: templateData.templateId,
                number: nextNumber,
                createdAt: Date.now()
            });

            db.logVoiceEvent(guild.id, 'skeleton_created', { channelId: newChannel.id, meta: { templateId: templateData.templateId } });
            this.log(`Skeleton channel created: ${channelName}`);
            return newChannel;

        } catch (error) {
            console.error('Error creating skeleton channel:', error);
            return null;
        } finally {
            this.creatingChannels.delete(templateData.templateId);
        }
    }

    toRoman(num) {
        const table = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
        let n = Math.max(1, Math.floor(Number(num) || 1));
        let out = '';
        for (const [v, sym] of table) {
            while (n >= v) { out += sym; n -= v; }
        }
        return out;
    }

    parseSkeletonNumber(raw) {
        if (!raw) return 0;
        if (/^\d+$/.test(raw)) return parseInt(raw, 10);
        const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
        let total = 0;
        const s = String(raw).toUpperCase();
        for (let i = 0; i < s.length; i++) {
            const curr = map[s[i]] || 0;
            const next = map[s[i + 1]] || 0;
            total += curr < next ? -curr : curr;
        }
        return total;
    }

    getSkeletonFormat(guildId) {
        const fmt = guildId ? this.getState(guildId)?.settings?.skeletonNameFormat : null;
        return (fmt && fmt.includes('{baseName}')) ? fmt : config.skeleton.channelNameFormat;
    }

    formatSkeletonName(guildId, baseName, number) {
        const fmt = this.getSkeletonFormat(guildId);
        return fmt
            .replace(/\{baseName\}/g, baseName)
            .replace(/\{number:02\}/g, String(number).padStart(2, '0'))
            .replace(/\{number\}/g, String(number))
            .replace(/\{roman\}/g, this.toRoman(number))
            .slice(0, 100);
    }

    buildSkeletonRegex(baseName, guildId = null) {
        const fmt = this.getSkeletonFormat(guildId);
        const escaped = fmt
            .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            .replace(/\\\{baseName\\\}/g, baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .replace(/\\\{number:02\\\}/g, '(\\d+)')
            .replace(/\\\{number\\\}/g, '(\\d+)')
            .replace(/\\\{roman\\\}/g, '([IVXLCDM]+)');
        return new RegExp(`^${escaped}$`, 'i');
    }

    extractBaseName(channelName, guildId = null) {
        if (guildId) {
            const fmt = this.getSkeletonFormat(guildId);
            const pattern = fmt
                .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                .replace(/\\\{baseName\\\}/g, '(.+?)')
                .replace(/\\\{number:02\\\}/g, '\\d+')
                .replace(/\\\{number\\\}/g, '\\d+')
                .replace(/\\\{roman\\\}/g, '[IVXLCDM]+');
            const m = channelName.match(new RegExp(`^${pattern}$`, 'i'));
            if (m && m[1]) return m[1].trim();
        }
        return channelName.replace(/\s*(?:#|[-—·]\s*)?(?:\d+|[IVXLCDM]+)$/i, '').trim() || channelName.trim();
    }

    async cleanupSkeletonChannels(guild, template) {
        if (!template.activeChannels || template.activeChannels.size === 0) return;
        const state = this.getState(guild.id);

        const templateChannel = guild.channels.cache.get(template.templateId);
        const templateIsEmpty = templateChannel && templateChannel.members.size === 0;

        const channels = [...template.activeChannels]
            .map(id => {
                const channel = guild.channels.cache.get(id);
                const data = state.skeletons.get(id);
                return { channel, data, id };
            })
            .filter(c => c.channel && c.data)
            .sort((a, b) => b.data.number - a.data.number);

        if (channels.length === 0) return;

        const emptyGeneratedChannels = channels.filter(c => c.channel.members.size === 0);
        const totalEmpty = emptyGeneratedChannels.length + (templateIsEmpty ? 1 : 0);

        const minAvailable = state.settings?.skeletonMinAvailable ?? config.skeleton.minAvailableChannels;
        let toDelete = totalEmpty - minAvailable;

        for (const { channel, id } of channels) {
            if (toDelete <= 0) break;

            if (channel.members.size === 0) {
                try {
                    await channel.delete('Empty skeleton channel cleanup');
                    template.activeChannels.delete(id);
                    state.skeletons.delete(id);
                    toDelete--;
                } catch (error) {
                    if (error.code !== 10003) {
                        console.error('Error deleting skeleton channel:', error);
                    }
                }
            }
        }

        await this.renumberSkeletonChannels(guild, template);
    }

    async renumberSkeletonChannels(guild, template) {
        const state = this.getState(guild.id);
        const templateChannel = guild.channels.cache.get(template.templateId);
        const baseName = templateChannel ? this.extractBaseName(templateChannel.name, guild.id) : 'Channel';

        const channels = [...template.activeChannels]
            .map(id => {
                const channel = guild.channels.cache.get(id);
                const data = state.skeletons.get(id);
                return { channel, data, id };
            })
            .filter(c => c.channel && c.data)
            .sort((a, b) => a.data.number - b.data.number);

        for (let i = 0; i < channels.length; i++) {
            const { channel, data, id } = channels[i];
            const correctNumber = i + 2;

            if (data.number !== correctNumber) {
                const newName = this.formatSkeletonName(guild.id, baseName, correctNumber);

                try {
                    await channel.setName(newName);
                    data.number = correctNumber;
                    state.skeletons.set(id, data);
                } catch (error) {
                    console.error('Error renumbering channel:', error);
                }
            }
        }
    }

    // ==================== CONFIGURATION ====================

    async addOfficeTrigger(channelId, guildId, nameFormat = null) {
        const state = this.getState(guildId);
        state.officeTriggers.set(channelId, {
            channelId,
            nameFormat: nameFormat || null
        });
        await this.saveConfig(guildId);
    }

    async removeOfficeTrigger(channelId, guildId) {
        const state = this.getState(guildId);
        state.officeTriggers.delete(channelId);
        await this.saveConfig(guildId);
    }

    async addSkeletonTemplate(templateId, guildId) {
        const state = this.getState(guildId);
        state.templates.set(templateId, {
            templateId,
            activeChannels: new Set()
        });
        await this.saveConfig(guildId);
    }

    async removeSkeletonTemplate(templateId, guildId) {
        const state = this.getState(guildId);
        state.templates.delete(templateId);
        await this.saveConfig(guildId);
    }

    async setGuildLanguage(language, guildId) {
        const state = this.getState(guildId);
        state.language = language;
        await this.saveConfig(guildId);
    }

    async saveConfig(guildId) {
        const state = this.getState(guildId);
        const ds = this.getDataStore(guildId);
        const current = await ds.load();
        await ds.save({
            ...current,
            language: state.language,
            offices: {
                triggers: [...state.officeTriggers.values()].map(tr => ({
                    channelId: tr.channelId,
                    nameFormat: tr.nameFormat || null
                }))
            },
            skeletons: [...state.templates.values()].map(t => ({
                templateId: t.templateId
            }))
        });
    }
}

module.exports = ChannelManager;
