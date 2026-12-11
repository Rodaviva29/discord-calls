const path = require('path');
const db = require('../db/database');

const GUILDS_DIR = path.join(__dirname, '..', 'config', 'guilds');

/**
 * PostgreSQL-backed async per-guild DataStore.
 */
class DataStore {
    constructor(guildId) {
        if (!guildId) {
            throw new Error('DataStore requires a guildId');
        }
        this.guildId = guildId;
    }

    async load() {
        return db.loadGuildConfig(this.guildId);
    }

    async save(data) {
        return db.saveGuildConfig(this.guildId, data);
    }

    async update(updates) {
        const currentData = await this.load();
        const newData = { ...currentData, ...updates };
        return this.save(newData);
    }

    static async listGuildIds() {
        return db.listGuildIds();
    }

    static guildsDir() {
        return GUILDS_DIR;
    }
}

module.exports = DataStore;
