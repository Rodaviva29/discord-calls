const { mkdirSync, existsSync } = require('fs');
const { join, resolve, sep } = require('path');

const DEFAULT_RECORDINGS_DIR = join(__dirname, '..', '..', 'recordings');

/**
 * Resolve the base recordings directory from RECORDINGS_DIR env var or default ./recordings.
 */
function getBaseRecordingsDir() {
    const custom = process.env.RECORDINGS_DIR?.trim();
    const base = custom ? resolve(custom) : DEFAULT_RECORDINGS_DIR;
    if (!existsSync(base)) {
        mkdirSync(base, { recursive: true });
    }
    return base;
}

/**
 * Sanitize a per-guild subfolder name to prevent path traversal or invalid filesystem characters.
 * Returns null if empty/invalid.
 */
function sanitizeFolderName(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw
        .trim()
        .replace(/\\/g, '/')
        .split('/')
        .map(seg => seg.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+$/, ''))
        .filter(Boolean)
        .join(sep);

    if (!cleaned || cleaned.length > 80) return null;
    return cleaned;
}

/**
 * Resolve the recordings directory for a guild (with optional sanitized subfolder).
 * Strictly enforces that the resolved path stays inside the base recordings directory.
 */
function getGuildRecordingsDir(guildId, customFolder = null) {
    const base = getBaseRecordingsDir();
    const safeSub = sanitizeFolderName(customFolder);
    const target = safeSub ? resolve(base, safeSub) : resolve(base, String(guildId));

    // Guard against path traversal
    if (target !== base && !target.startsWith(`${base}${sep}`)) {
        throw new Error('Invalid recording storage folder path');
    }

    if (!existsSync(target)) {
        mkdirSync(target, { recursive: true });
    }
    return target;
}

module.exports = {
    getBaseRecordingsDir,
    getGuildRecordingsDir,
    sanitizeFolderName
};
