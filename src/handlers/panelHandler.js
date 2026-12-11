const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    UserSelectMenuBuilder
} = require('discord.js');
const { tg } = require('../utils/i18n');
const { successEmbed, errorEmbed } = require('../utils/embeds');
const {
    getOfficeLockState,
    renameOffice,
    setOfficeLimit,
    toggleOfficeLock,
    toggleOfficeAccess,
    kickFromOffice,
    transferOfficeOwnership,
    claimOfficeOwnership,
    buildOfficeEmbed
} = require('../utils/officeHelpers');

/**
 * Build the clean interactive panel payload (embed + two clean button rows, no emoji clutter).
 */
function buildPanelMessage(client, guildId, channel, officeData) {
    const { isConnectLocked, isViewHidden } = getOfficeLockState(channel);
    const ownerPresent = channel.members.has(officeData.ownerId);

    const row1 = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`panel_rename_${channel.id}`)
            .setLabel(tg(client, guildId, 'panel.btnRename'))
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`panel_limit_${channel.id}`)
            .setLabel(tg(client, guildId, 'panel.btnLimit'))
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`panel_lock_${channel.id}`)
            .setLabel(tg(client, guildId, isConnectLocked ? 'panel.btnUnlock' : 'panel.btnLock'))
            .setStyle(isConnectLocked ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`panel_hide_${channel.id}`)
            .setLabel(tg(client, guildId, isViewHidden ? 'panel.btnUnhide' : 'panel.btnHide'))
            .setStyle(isViewHidden ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );

    const row2Buttons = [
        new ButtonBuilder()
            .setCustomId(`panel_access_${channel.id}`)
            .setLabel(tg(client, guildId, 'panel.btnAccess'))
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`panel_kick_${channel.id}`)
            .setLabel(tg(client, guildId, 'panel.btnKick'))
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId(`panel_transfer_${channel.id}`)
            .setLabel(tg(client, guildId, 'panel.btnTransfer'))
            .setStyle(ButtonStyle.Secondary)
    ];

    if (!ownerPresent) {
        row2Buttons.push(
            new ButtonBuilder()
                .setCustomId(`panel_claim_${channel.id}`)
                .setLabel(tg(client, guildId, 'panel.btnClaim'))
                .setStyle(ButtonStyle.Success)
        );
    }

    row2Buttons.push(
        new ButtonBuilder()
            .setCustomId(`panel_refresh_${channel.id}`)
            .setLabel(tg(client, guildId, 'panel.btnRefresh'))
            .setStyle(ButtonStyle.Secondary)
    );

    const row2 = new ActionRowBuilder().addComponents(row2Buttons);

    return {
        embeds: [buildOfficeEmbed(client, guildId, channel, officeData, { isPanel: true })],
        components: [row1, row2]
    };
}

function parsePanelCustomId(customId) {
    // Format: panel_<action>_<channelId>
    const match = customId.match(/^panel_([a-z_]+)_(\d+)$/);
    if (!match) return null;
    return { action: match[1], channelId: match[2] };
}

async function handlePanelInteraction(interaction, client) {
    const parsed = parsePanelCustomId(interaction.customId);
    if (!parsed) return false;

    const { action, channelId } = parsed;
    const guild = interaction.guild;
    const guildId = guild.id;
    const state = client.getGuildState(guildId);
    const officeData = state.offices.get(channelId);
    const channel = guild.channels.cache.get(channelId);

    if (!officeData || !channel) {
        await interaction.reply({
            embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'office.notFound'))],
            flags: 'Ephemeral'
        });
        return true;
    }

    // Buttons
    if (interaction.isButton()) {
        if (action === 'refresh') {
            await interaction.update(buildPanelMessage(client, guildId, channel, officeData));
            return true;
        }

        if (action === 'claim') {
            if (interaction.member.voice?.channelId !== channel.id) {
                await interaction.reply({
                    embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'office.notInAnyOffice'))],
                    flags: 'Ephemeral'
                });
                return true;
            }
            const res = await claimOfficeOwnership(client, guildId, channel, officeData, interaction.member);
            if (!res.ok) {
                await interaction.reply({
                    embeds: [errorEmbed(res.errorTitle, res.errorMessage)],
                    flags: 'Ephemeral'
                });
                return true;
            }
            await interaction.update(buildPanelMessage(client, guildId, channel, officeData));
            await interaction.followUp({
                embeds: [successEmbed(res.title, res.message)],
                flags: 'Ephemeral'
            });
            return true;
        }

        // All other actions require being the current office owner
        if (officeData.ownerId !== interaction.user.id) {
            await interaction.reply({
                embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'panel.ownerOnly'))],
                flags: 'Ephemeral'
            });
            return true;
        }

        if (action === 'rename') {
            const modal = new ModalBuilder()
                .setCustomId(`panel_modal_rename_${channelId}`)
                .setTitle(tg(client, guildId, 'panel.modalRenameTitle'))
                .addComponents(
                    new ActionRowBuilder().addComponents(
                        new TextInputBuilder()
                            .setCustomId('office_name')
                            .setLabel(tg(client, guildId, 'panel.modalRenameLabel'))
                            .setPlaceholder(tg(client, guildId, 'panel.modalRenamePlaceholder'))
                            .setStyle(TextInputStyle.Short)
                            .setRequired(true)
                            .setMaxLength(100)
                    )
                );
            await interaction.showModal(modal);
            return true;
        }

        if (action === 'limit') {
            const modal = new ModalBuilder()
                .setCustomId(`panel_modal_limit_${channelId}`)
                .setTitle(tg(client, guildId, 'panel.modalLimitTitle'))
                .addComponents(
                    new ActionRowBuilder().addComponents(
                        new TextInputBuilder()
                            .setCustomId('office_limit')
                            .setLabel(tg(client, guildId, 'panel.modalLimitLabel'))
                            .setPlaceholder(tg(client, guildId, 'panel.modalLimitPlaceholder'))
                            .setValue(String(channel.userLimit || 0))
                            .setStyle(TextInputStyle.Short)
                            .setRequired(true)
                            .setMaxLength(2)
                    )
                );
            await interaction.showModal(modal);
            return true;
        }

        if (action === 'lock' || action === 'hide') {
            const type = action === 'lock' ? 'connect' : 'view';
            const res = await toggleOfficeLock(client, guildId, channel, type);
            if (!res.ok) {
                await interaction.reply({
                    embeds: [errorEmbed(res.errorTitle, res.errorMessage)],
                    flags: 'Ephemeral'
                });
                return true;
            }
            await interaction.update(buildPanelMessage(client, guildId, channel, officeData));
            return true;
        }

        if (action === 'access' || action === 'kick' || action === 'transfer') {
            const promptMap = {
                access: 'panel.selectAccessPrompt',
                kick: 'panel.selectKickPrompt',
                transfer: 'panel.selectTransferPrompt'
            };

            const select = new UserSelectMenuBuilder()
                .setCustomId(`panel_select_${action}_${channelId}`)
                .setPlaceholder(tg(client, guildId, 'panel.selectPlaceholder'))
                .setMinValues(1)
                .setMaxValues(1);

            await interaction.reply({
                content: tg(client, guildId, promptMap[action]),
                components: [new ActionRowBuilder().addComponents(select)],
                flags: 'Ephemeral'
            });
            return true;
        }
    }

    // Modal Submissions
    if (interaction.isModalSubmit()) {
        if (officeData.ownerId !== interaction.user.id) {
            await interaction.reply({
                embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'panel.ownerOnly'))],
                flags: 'Ephemeral'
            });
            return true;
        }

        if (action === 'modal_rename') {
            await interaction.deferReply({ flags: 'Ephemeral' });
            const rawName = interaction.fields.getTextInputValue('office_name').trim();
            const res = await renameOffice(client, guildId, channel, officeData, rawName);
            await interaction.editReply({
                embeds: [res.ok ? successEmbed(res.title, res.message) : errorEmbed(res.errorTitle, res.errorMessage)]
            });
            return true;
        }

        if (action === 'modal_limit') {
            await interaction.deferReply({ flags: 'Ephemeral' });
            const raw = interaction.fields.getTextInputValue('office_limit').trim();
            const parsedNum = Number.parseInt(raw, 10);
            if (Number.isNaN(parsedNum) || parsedNum < 0 || parsedNum > 99) {
                await interaction.editReply({
                    embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'panel.invalidLimit'))]
                });
                return true;
            }
            const res = await setOfficeLimit(client, guildId, channel, parsedNum);
            await interaction.editReply({
                embeds: [res.ok ? successEmbed(res.title, res.message) : errorEmbed(res.errorTitle, res.errorMessage)]
            });
            return true;
        }
    }

    // User Select Menus
    if (interaction.isUserSelectMenu()) {
        if (officeData.ownerId !== interaction.user.id) {
            await interaction.reply({
                embeds: [errorEmbed(tg(client, guildId, 'common.error'), tg(client, guildId, 'panel.ownerOnly'))],
                flags: 'Ephemeral'
            });
            return true;
        }

        await interaction.deferUpdate();
        const targetId = interaction.values[0];
        const targetMember = await guild.members.fetch(targetId).catch(() => null);

        let res;
        if (action === 'select_access') {
            res = await toggleOfficeAccess(client, guildId, channel, interaction.user.id, 'user', targetId);
        } else if (action === 'select_kick') {
            res = await kickFromOffice(client, guildId, channel, interaction.user.id, targetMember);
        } else if (action === 'select_transfer') {
            res = await transferOfficeOwnership(client, guildId, channel, officeData, interaction.user.id, targetMember);
        } else {
            return false;
        }

        await interaction.editReply({
            content: null,
            embeds: [res.ok ? successEmbed(res.title, res.message) : errorEmbed(res.errorTitle, res.errorMessage)],
            components: []
        });
        return true;
    }

    return false;
}

module.exports = {
    buildPanelMessage,
    handlePanelInteraction
};
