const { EmbedBuilder } = require('discord.js');
const config = require('../config/bot');

function successEmbed(title, description) {
    return new EmbedBuilder()
        .setColor(config.colors.success)
        .setTitle(title)
        .setDescription(description)
        .setTimestamp();
}

function errorEmbed(title, description) {
    return new EmbedBuilder()
        .setColor(config.colors.error)
        .setTitle(title)
        .setDescription(description)
        .setTimestamp();
}

function warningEmbed(title, description) {
    return new EmbedBuilder()
        .setColor(config.colors.warning)
        .setTitle(title)
        .setDescription(description)
        .setTimestamp();
}

function infoEmbed(title, description) {
    return new EmbedBuilder()
        .setColor(config.colors.info)
        .setTitle(title)
        .setDescription(description)
        .setTimestamp();
}

function configEmbed(title, fields) {
    const embed = new EmbedBuilder()
        .setColor(config.colors.info)
        .setTitle(title)
        .setTimestamp();

    for (const field of fields) {
        embed.addFields(field);
    }

    return embed;
}

module.exports = {
    successEmbed,
    errorEmbed,
    warningEmbed,
    infoEmbed,
    configEmbed
};
