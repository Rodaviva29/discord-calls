const fs = require('fs');
const path = require('path');

const GUILDS_DIR = path.join(__dirname, '..', 'config', 'guilds');

function ensureGuildsDir() {
    if (!fs.existsSync(GUILDS_DIR)) {
        fs.mkdirSync(GUILDS_DIR, { recursive: true });
    }
}

function defaultData() {
    return {
        language: null,
        offices: { triggers: [] },
        skeletons: [],
        recording: null,
        recordingStorage: { mode: 'catbox', folder: null },
        pendingUploads: {}
    };
}

/**
 * Normalize legacy v1/v2 guild configs into the current schema.
 * Supports migrating single `offices.triggerChannelId` -> `offices.triggers[]`.
 */
function normalizeData(raw) {
    const data = { ...defaultData(), ...raw };

    if (!data.offices || typeof data.offices !== 'object') {
        data.offices = { triggers: [] };
    }

    if (!Array.isArray(data.offices.triggers)) {
        data.offices.triggers = [];
        if (data.offices.triggerChannelId) {
            data.offices.triggers.push({
                channelId: data.offices.triggerChannelId,
                nameFormat: null
            });
        }
    }

    if (!Array.isArray(data.skeletons)) {
        data.skeletons = [];
    }

    if (!data.recordingStorage || typeof data.recordingStorage !== 'object') {
        data.recordingStorage = { mode: 'catbox', folder: null };
    }

    if (!data.pendingUploads || typeof data.pendingUploads !== 'object') {
        data.pendingUploads = {};
    }

    return data;
}

class DataStore {
    constructor(guildId) {
        if (!guildId) {
            throw new Error('DataStore requires a guildId');
        }
        this.guildId = guildId;
        this.filePath = path.join(GUILDS_DIR, `${guildId}.json`);
    }

    load() {
        try {
            ensureGuildsDir();
            if (fs.existsSync(this.filePath)) {
                const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
                return normalizeData(raw);
            }
        } catch (error) {
            console.error(`Error loading data for guild ${this.guildId}:`, error);
        }
        return defaultData();
    }

    save(data) {
        try {
            ensureGuildsDir();
            const normalized = normalizeData(data);
            // Atomic-ish write via temp file to avoid corruption on crash
            const tmpPath = `${this.filePath}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(normalized, null, 4), 'utf8');
            fs.renameSync(tmpPath, this.filePath);
            return true;
        } catch (error) {
            console.error(`Error saving data for guild ${this.guildId}:`, error);
            return false;
        }
    }

    update(updates) {
        const currentData = this.load();
        const newData = { ...currentData, ...updates };
        return this.save(newData);
    }

    static listGuildIds() {
        ensureGuildsDir();
        try {
            return fs.readdirSync(GUILDS_DIR)
                .filter(f => f.endsWith('.json'))
                .map(f => f.replace(/\.json$/, ''));
        } catch (error) {
            console.error('Error listing guilds:', error);
            return [];
        }
    }

    static guildsDir() {
        return GUILDS_DIR;
    }
}

module.exports = DataStore;
