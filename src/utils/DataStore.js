const path = require('path');
const db = require('../db/database');

const GUILDS_DIR = path.join(__dirname, '..', 'config', 'guilds');

/**
 * SQLite-backed per-guild DataStore (preserves 100% API compatibility with v2.x commands).
 */
class DataStore {
    constructor(guildId) {
        if (!guildId) {
            throw new Error('DataStore requires a guildId');
        }
        this.guildId = guildId;
    }

    load() {
        return db.loadGuildConfig(this.guildId);
    }

    save(data) {
        return db.saveGuildConfig(this.guildId, data);
    }

    update(updates) {
        const currentData = this.load();
        const newData = { ...currentData, ...updates };
        return this.save(newData);
    }

    static listGuildIds() {
        return db.listGuildIds();
    }

    static guildsDir() {
        return GUILDS_DIR;
    }
}

module.exports = DataStore;
