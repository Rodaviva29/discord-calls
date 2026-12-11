const { PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const config = require('../config/bot');
const { tg } = require('./i18n');

const RENAME_COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Get the office metadata for whichever office the member is currently inside.
 */
function getMemberCurrentOffice(member, client) {
    if (!member?.voice?.channel) return null;
    const state = client.getGuildState(member.guild.id);
    return state.offices.get(member.voice.channel.id) || null;
}

/**
 * Get office metadata only if the member is currently inside their OWN office.
 */
function getUserOwnedOffice(member, client) {
    const office = getMemberCurrentOffice(member, client);
    if (office && office.ownerId === member.id) {
        return office;
    }
    return null;
}

/**
 * Determine which role overwrites govern locking/hiding for an office.
 * Falls back to @everyone when no custom role overwrites exist (Fixes B2).
 */
function getTargetLockRoleIds(channel) {
    const everyoneId = channel.guild.roles.everyone.id;
    const customRoles = channel.permissionOverwrites.cache.filter(
        perm => perm.type === 0 && perm.id !== everyoneId
    );

    if (customRoles.size > 0) {
        return {
            usesEveryoneFallback: false,
            roleIds: [...customRoles.keys()],
            overwrites: customRoles
        };
    }

    const everyoneOverwrite = channel.permissionOverwrites.cache.get(everyoneId);
    return {
        usesEveryoneFallback: true,
        roleIds: [everyoneId],
        overwrites: everyoneOverwrite ? new Map([[everyoneId, everyoneOverwrite]]) : new Map()
    };
}

/**
 * Compute lock & visibility state for an office channel.
 */
function getOfficeLockState(channel) {
    const { usesEveryoneFallback, overwrites } = getTargetLockRoleIds(channel);

    if (usesEveryoneFallback) {
        const everyonePerm = overwrites.get(channel.guild.roles.everyone.id);
        const isConnectLocked = Boolean(everyonePerm?.deny.has('Connect'));
        const isViewHidden = Boolean(everyonePerm?.deny.has('ViewChannel'));
        return { isConnectLocked, isViewHidden };
    }

    const list = [...overwrites.values()];
    const isConnectLocked = list.some(perm => perm.deny.has('Connect'));
    const isViewHidden = !list.some(perm => perm.allow.has('ViewChannel'));
    return { isConnectLocked, isViewHidden };
}

/**
 * Update Discord voice channel status text (best-effort, ignores missing permission).
 */
async function setVoiceStatus(client, channelId, status) {
    try {
        await client.rest.put(`/channels/${channelId}/voice-status`, {
            body: { status }
        });
    } catch {
        // Voice status requires SetVoiceChannelStatus — ignore silently if unavailable
    }
}

/**
 * Rename an office respecting the 10-minute cooldown and trigger format.
 */
async function renameOffice(client, guildId, channel, officeData, rawName) {
    const lastChange = client.rateLimits.channelRenames.get(channel.id);
    if (lastChange && Date.now() - lastChange < RENAME_COOLDOWN_MS) {
        const remaining = Math.ceil((RENAME_COOLDOWN_MS - (Date.now() - lastChange)) / 60000);
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.cooldown'),
            errorMessage: tg(client, guildId, 'office.renameCooldown', { minutes: remaining })
        };
    }

    const format = officeData?.nameFormat || config.offices.channelNameFormat;
    const formattedName = format.includes('{username}')
        ? format.replace('{username}', rawName).slice(0, 100)
        : rawName.slice(0, 100);

    try {
        await channel.setName(formattedName);
        client.rateLimits.channelRenames.set(channel.id, Date.now());
        return {
            ok: true,
            formattedName,
            title: tg(client, guildId, 'office.nameUpdatedTitle'),
            message: tg(client, guildId, 'office.nameUpdatedDesc', { name: formattedName })
        };
    } catch (error) {
        console.error('Error renaming office:', error);
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.nameError')
        };
    }
}

/**
 * Update office member limit (0..99).
 */
async function setOfficeLimit(client, guildId, channel, limit) {
    try {
        await channel.setUserLimit(limit);
        const limitLabel = limit === 0 ? tg(client, guildId, 'common.unlimited') : String(limit);
        return {
            ok: true,
            title: tg(client, guildId, 'office.limitUpdatedTitle'),
            message: tg(client, guildId, 'office.limitUpdatedDesc', { limit: limitLabel })
        };
    } catch (error) {
        console.error('Error setting office limit:', error);
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.limitError')
        };
    }
}

/**
 * Toggle Connect or ViewChannel lock for an office (supports both custom role overwrites and @everyone fallback).
 */
async function toggleOfficeLock(client, guildId, channel, type) {
    const permission = type === 'connect' ? 'Connect' : 'ViewChannel';
    const permissionName = type === 'connect'
        ? tg(client, guildId, 'office.permissionConnect')
        : tg(client, guildId, 'office.permissionView');

    const { usesEveryoneFallback, roleIds, overwrites } = getTargetLockRoleIds(channel);
    const { isConnectLocked, isViewHidden } = getOfficeLockState(channel);

    if (type === 'view' && isConnectLocked) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.unlockConnectFirst')
        };
    }

    if (type === 'connect' && isViewHidden) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.unlockViewFirst')
        };
    }

    const isCurrentlyLocked = type === 'connect' ? isConnectLocked : isViewHidden;

    try {
        if (isCurrentlyLocked) {
            // Unlock
            for (const roleId of roleIds) {
                if (usesEveryoneFallback) {
                    // Reset @everyone overwrite back to neutral (null)
                    await channel.permissionOverwrites.edit(roleId, { [permission]: null });
                } else {
                    const perm = overwrites.get(roleId);
                    if (perm?.deny.has(permission) || !perm?.allow.has(permission)) {
                        await channel.permissionOverwrites.edit(roleId, { [permission]: true });
                    }
                }
            }

            await setVoiceStatus(client, channel.id, tg(client, guildId, 'office.statusOpen'));

            return {
                ok: true,
                locked: false,
                title: tg(client, guildId, 'office.unlockedTitle', { permission: permissionName }),
                message: tg(client, guildId, 'office.unlockedDesc', { permission: permissionName })
            };
        }

        // Lock
        for (const roleId of roleIds) {
            await channel.permissionOverwrites.edit(roleId, { [permission]: false });
        }

        const statusKey = type === 'connect' ? 'office.statusLocked' : 'office.statusHidden';
        await setVoiceStatus(client, channel.id, tg(client, guildId, statusKey));

        return {
            ok: true,
            locked: true,
            title: tg(client, guildId, 'office.lockedTitle', { permission: permissionName }),
            message: tg(client, guildId, 'office.lockedDesc', { permission: permissionName })
        };
    } catch (error) {
        console.error('Error toggling office lock:', error);
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.permissionError')
        };
    }
}

/**
 * Grant or revoke explicit Connect + ViewChannel access for a user or role.
 */
async function toggleOfficeAccess(client, guildId, channel, ownerId, targetType, targetId) {
    let targetMention;

    if (targetType === 'role') {
        const role = channel.guild.roles.cache.get(targetId);
        if (!role) {
            return {
                ok: false,
                errorTitle: tg(client, guildId, 'common.error'),
                errorMessage: tg(client, guildId, 'office.roleNotFound')
            };
        }
        targetMention = `<@&${targetId}>`;
    } else {
        if (targetId === ownerId) {
            return {
                ok: false,
                errorTitle: tg(client, guildId, 'common.error'),
                errorMessage: tg(client, guildId, 'office.cannotModifySelf')
            };
        }
        const member = await channel.guild.members.fetch(targetId).catch(() => null);
        if (!member) {
            return {
                ok: false,
                errorTitle: tg(client, guildId, 'common.error'),
                errorMessage: tg(client, guildId, 'office.memberNotFound')
            };
        }
        targetMention = `<@${targetId}>`;
    }

    const perms = channel.permissionOverwrites.cache.get(targetId);
    const hasAccess = Boolean(perms?.allow.has('Connect') && perms?.allow.has('ViewChannel'));

    try {
        if (hasAccess) {
            await channel.permissionOverwrites.edit(targetId, {
                Connect: false,
                ViewChannel: false
            });
            return {
                ok: true,
                granted: false,
                title: tg(client, guildId, 'office.accessRevokedTitle'),
                message: tg(client, guildId, 'office.accessRevokedDesc', { target: targetMention })
            };
        }

        await channel.permissionOverwrites.edit(targetId, {
            Connect: true,
            ViewChannel: true
        });
        return {
            ok: true,
            granted: true,
            title: tg(client, guildId, 'office.accessGrantedTitle'),
            message: tg(client, guildId, 'office.accessGrantedDesc', { target: targetMention })
        };
    } catch (error) {
        console.error('Error toggling office access:', error);
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.permissionError')
        };
    }
}

/**
 * Disconnect a member from the office.
 */
async function kickFromOffice(client, guildId, channel, ownerId, targetMember) {
    if (!targetMember) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.memberNotFound')
        };
    }

    if (targetMember.id === ownerId) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.kickSelf')
        };
    }

    if (targetMember.voice?.channelId !== channel.id) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.kickNotInChannel', { target: `<@${targetMember.id}>` })
        };
    }

    try {
        await targetMember.voice.disconnect('Removed by office owner');
        return {
            ok: true,
            title: tg(client, guildId, 'office.kickSuccessTitle'),
            message: tg(client, guildId, 'office.kickSuccessDesc', { target: `<@${targetMember.id}>` })
        };
    } catch (error) {
        console.error('Error kicking member from office:', error);
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.kickError')
        };
    }
}

/**
 * Transfer ownership of an office to another member currently in the channel.
 */
async function transferOfficeOwnership(client, guildId, channel, officeData, currentOwnerId, targetMember) {
    if (!targetMember) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.memberNotFound')
        };
    }

    if (targetMember.user.bot) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.transferBot')
        };
    }

    if (targetMember.id === currentOwnerId) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.transferSelf')
        };
    }

    if (targetMember.voice?.channelId !== channel.id) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.transferNotInChannel', { target: `<@${targetMember.id}>` })
        };
    }

    try {
        // Demote previous owner's management permissions while preserving basic access
        await channel.permissionOverwrites.edit(currentOwnerId, {
            ManageChannels: null,
            MoveMembers: null,
            MuteMembers: null,
            DeafenMembers: null,
            Connect: true,
            ViewChannel: true
        }).catch(() => {});

        // Grant full owner permissions to the new owner
        await channel.permissionOverwrites.edit(targetMember.id, {
            ManageChannels: true,
            MoveMembers: true,
            MuteMembers: true,
            DeafenMembers: true,
            ViewChannel: true,
            Connect: true
        });

        officeData.ownerId = targetMember.id;

        return {
            ok: true,
            title: tg(client, guildId, 'office.transferSuccessTitle'),
            message: tg(client, guildId, 'office.transferSuccessDesc', { target: `<@${targetMember.id}>` })
        };
    } catch (error) {
        console.error('Error transferring office ownership:', error);
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.transferError')
        };
    }
}

/**
 * Claim ownership of an office when the current owner is no longer in the channel.
 */
async function claimOfficeOwnership(client, guildId, channel, officeData, claimingMember) {
    if (officeData.ownerId === claimingMember.id) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.claimAlreadyOwner')
        };
    }

    if (channel.members.has(officeData.ownerId)) {
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.claimOwnerPresent', { owner: `<@${officeData.ownerId}>` })
        };
    }

    const oldOwnerId = officeData.ownerId;
    try {
        await channel.permissionOverwrites.delete(oldOwnerId).catch(() => {});
        await channel.permissionOverwrites.edit(claimingMember.id, {
            ManageChannels: true,
            MoveMembers: true,
            MuteMembers: true,
            DeafenMembers: true,
            ViewChannel: true,
            Connect: true
        });

        officeData.ownerId = claimingMember.id;

        return {
            ok: true,
            title: tg(client, guildId, 'office.claimSuccessTitle'),
            message: tg(client, guildId, 'office.claimSuccessDesc')
        };
    } catch (error) {
        console.error('Error claiming office ownership:', error);
        return {
            ok: false,
            errorTitle: tg(client, guildId, 'common.error'),
            errorMessage: tg(client, guildId, 'office.transferError')
        };
    }
}

/**
 * Build the clean, restrained Office info / panel embed (matching /voice-stats aesthetic).
 */
function buildOfficeEmbed(client, guildId, channel, officeData, { isPanel = false } = {}) {
    const { isConnectLocked, isViewHidden } = getOfficeLockState(channel);

    let statusText = tg(client, guildId, 'office.infoStatusOpen');
    if (isViewHidden) {
        statusText = tg(client, guildId, 'office.infoStatusHidden');
    } else if (isConnectLocked) {
        statusText = tg(client, guildId, 'office.infoStatusLocked');
    }

    const allowedRoles = [];
    const allowedMembers = [];
    const everyoneId = channel.guild.roles.everyone.id;

    for (const [id, perm] of channel.permissionOverwrites.cache) {
        if (id === everyoneId || id === officeData.ownerId) continue;
        if (perm.allow.has('Connect') && perm.allow.has('ViewChannel')) {
            if (perm.type === 0) {
                const role = channel.guild.roles.cache.get(id);
                if (role) allowedRoles.push(`- <@&${id}> (${role.name})`);
            } else if (perm.type === 1) {
                allowedMembers.push(`- <@${id}>`);
            }
        }
    }

    const limitLabel = channel.userLimit === 0
        ? tg(client, guildId, 'common.unlimited')
        : String(channel.userLimit);

    const embed = new EmbedBuilder()
        .setColor('#8baafc')
        .setTitle(tg(client, guildId, isPanel ? 'panel.title' : 'office.infoTitle'))
        .setDescription(tg(client, guildId, 'office.infoDescription', {
            name: channel.name,
            owner: `<@${officeData.ownerId}>`,
            limit: limitLabel,
            members: `${channel.members.size}${channel.userLimit > 0 ? `/${channel.userLimit}` : ''}`
        }))
        .addFields({
            name: tg(client, guildId, 'office.infoStatusField'),
            value: `\`${statusText}\``,
            inline: true
        });

    if (allowedRoles.length > 0) {
        embed.addFields({
            name: tg(client, guildId, 'office.infoRolesField'),
            value: allowedRoles.join('\n'),
            inline: false
        });
    }

    if (allowedMembers.length > 0) {
        embed.addFields({
            name: tg(client, guildId, 'office.infoMembersField'),
            value: allowedMembers.join('\n'),
            inline: false
        });
    }

    if (!isPanel && allowedRoles.length === 0 && allowedMembers.length === 0) {
        embed.addFields({
            name: tg(client, guildId, 'office.infoNoSpecialAccessField'),
            value: tg(client, guildId, 'office.infoNoSpecialAccess'),
            inline: false
        });
    }

    embed
        .setFooter({ text: tg(client, guildId, isPanel ? 'panel.footer' : 'office.infoFooter') })
        .setTimestamp();

    return embed;
}

module.exports = {
    RENAME_COOLDOWN_MS,
    getMemberCurrentOffice,
    getUserOwnedOffice,
    getTargetLockRoleIds,
    getOfficeLockState,
    setVoiceStatus,
    renameOffice,
    setOfficeLimit,
    toggleOfficeLock,
    toggleOfficeAccess,
    kickFromOffice,
    transferOfficeOwnership,
    claimOfficeOwnership,
    buildOfficeEmbed
};
