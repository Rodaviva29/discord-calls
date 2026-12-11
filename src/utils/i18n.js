const fs = require('fs');
const path = require('path');

const LOCALES_DIR = path.join(__dirname, '..', 'locales');
const SUPPORTED_LOCALES = ['en', 'pt', 'es'];
const DEFAULT_LOCALE = SUPPORTED_LOCALES.includes((process.env.DEFAULT_LANGUAGE || '').toLowerCase())
    ? process.env.DEFAULT_LANGUAGE.toLowerCase()
    : 'en';

const locales = {};

for (const code of SUPPORTED_LOCALES) {
    const filePath = path.join(LOCALES_DIR, `${code}.json`);
    if (fs.existsSync(filePath)) {
        locales[code] = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
}

/**
 * Resolve a dot-separated key from an object
 */
function resolveKey(obj, key) {
    return key.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
}

/**
 * Resolve the active locale for a guild (guild setting > env default > 'en')
 * @param {import('discord.js').Client|null} client
 * @param {string|null} guildId
 * @returns {string}
 */
function getGuildLocale(client, guildId) {
    if (client && guildId) {
        const state = client.guildState?.get(guildId);
        if (state?.language && locales[state.language]) {
            return state.language;
        }
    }
    return DEFAULT_LOCALE;
}

/**
 * Translate a key into the given locale with optional placeholder interpolation.
 * @param {string} locale - Locale code ('en', 'pt', 'es')
 * @param {string} key - Dot-notation key (e.g. 'common.error')
 * @param {Record<string, string|number>} [vars] - Interpolation variables
 * @returns {string}
 */
function t(locale, key, vars = {}) {
    const lang = locales[locale] ? locale : DEFAULT_LOCALE;
    let template = resolveKey(locales[lang], key);

    if (template === undefined && lang !== 'en') {
        template = resolveKey(locales.en, key);
    }

    if (typeof template !== 'string') {
        return key;
    }

    return template.replace(/\{(\w+)\}/g, (_, name) => (
        vars[name] !== undefined ? String(vars[name]) : `{${name}}`
    ));
}

/**
 * Convenience helper bound to a client + guildId
 */
function tg(client, guildId, key, vars = {}) {
    return t(getGuildLocale(client, guildId), key, vars);
}

module.exports = {
    t,
    tg,
    getGuildLocale,
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
    locales
};
