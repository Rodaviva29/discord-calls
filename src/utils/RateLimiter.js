const config = require('../config/bot');
const db = require('../db/database');

class RateLimiter {
    constructor(client) {
        this.client = client;
        this.blacklist = new Map();       // key -> expiration timestamp
        this.lastGlobalAction = new Map(); // guildId -> last action timestamp
    }

    _userKey(guildId, userId) {
        return guildId ? `${guildId}:${userId}` : userId;
    }

    _getGuildLimits(guildId) {
        const s = guildId ? this.client?.guildState?.get(guildId)?.settings : null;
        return {
            globalCooldownMs: s?.rateGlobalCooldownMs ?? config.rateLimit.globalCooldownMs,
            userCooldownMs: s?.rateUserCooldownMs ?? config.rateLimit.userCooldownMs,
            maxPerMin: s?.rateMaxPerMin ?? config.rateLimit.maxChannelCreationsPerMinute,
            blacklistDurationMs: s?.antiAbuseBlacklistMs ?? config.antiAbuse.blacklistDurationMs
        };
    }

    /**
     * Check whether a user is allowed to create a channel
     */
    canCreateChannel(userId, guildId = null) {
        const now = Date.now();
        const key = this._userKey(guildId, userId);
        const limits = this._getGuildLimits(guildId);

        if (this.isBlacklisted(userId, guildId)) {
            return false;
        }

        // Per-guild cooldown (protects against Discord API rate limits without blocking other guilds)
        const guildLastAction = this.lastGlobalAction.get(guildId || 'global') || 0;
        if (now - guildLastAction < limits.globalCooldownMs) {
            return false;
        }

        // Per-user cooldown
        const userData = this.client.rateLimits.userActions.get(key);
        if (userData) {
            if (now - userData.lastAction < limits.userCooldownMs) {
                return false;
            }

            if (userData.actionsThisMinute >= config.antiAbuse.maxActionsPerMinute) {
                this.addToBlacklist(userId, guildId);
                return false;
            }
        }

        // Per-guild channel creation limit per minute
        const prefix = guildId ? `${guildId}:` : '';
        const recentCreations = [...this.client.rateLimits.channelCreations.entries()]
            .filter(([k, timestamp]) => (!prefix || k.startsWith(prefix)) && (now - timestamp < 60000)).length;

        if (recentCreations >= limits.maxPerMin) {
            console.log(`Rate limit reached for channel creations${guildId ? ` in guild ${guildId}` : ''}`);
            if (guildId) {
                db.logVoiceEvent(guildId, 'rate_limit_hit', {
                    userId,
                    meta: { reason: 'guild_max_per_min', recentCreations, limit: limits.maxPerMin }
                });
            }
            return false;
        }

        return true;
    }

    /**
     * Calculate remaining wait time until the user can create a channel
     * @returns {number} Remaining time in ms, or 0 if ready now
     */
    getTimeUntilCanCreate(userId, guildId = null) {
        const now = Date.now();
        const key = this._userKey(guildId, userId);
        const limits = this._getGuildLimits(guildId);

        if (this.isBlacklisted(userId, guildId)) {
            return this.getBlacklistTimeRemaining(userId, guildId);
        }

        let maxWait = 0;

        const guildLastAction = this.lastGlobalAction.get(guildId || 'global') || 0;
        const globalWait = limits.globalCooldownMs - (now - guildLastAction);
        if (globalWait > 0) {
            maxWait = Math.max(maxWait, globalWait);
        }

        const userData = this.client.rateLimits.userActions.get(key);
        if (userData) {
            const userWait = limits.userCooldownMs - (now - userData.lastAction);
            if (userWait > 0) {
                maxWait = Math.max(maxWait, userWait);
            }
        }

        return maxWait;
    }

    /**
     * Record a user action
     */
    recordAction(userId, actionType, guildId = null) {
        const now = Date.now();
        const key = this._userKey(guildId, userId);

        const userData = this.client.rateLimits.userActions.get(key) || {
            lastAction: 0,
            actionsThisMinute: 0,
            minuteStart: now
        };

        if (now - userData.minuteStart > 60000) {
            userData.actionsThisMinute = 0;
            userData.minuteStart = now;
        }

        userData.lastAction = now;
        userData.actionsThisMinute++;

        this.client.rateLimits.userActions.set(key, userData);

        if (actionType === 'channelCreate') {
            this.client.rateLimits.channelCreations.set(`${guildId || 'global'}:${userId}-${now}`, now);
            this.lastGlobalAction.set(guildId || 'global', now);
        }
    }

    addToBlacklist(userId, guildId = null) {
        const key = this._userKey(guildId, userId);
        const { blacklistDurationMs } = this._getGuildLimits(guildId);
        const expiration = Date.now() + blacklistDurationMs;
        this.blacklist.set(key, expiration);
        console.log(`User ${userId} temporarily blacklisted for abuse${guildId ? ` in guild ${guildId}` : ''}`);
        if (guildId) {
            db.logVoiceEvent(guildId, 'user_blacklisted', {
                userId,
                meta: { durationMs: blacklistDurationMs, expiresAt: expiration, reason: 'anti_abuse_threshold' }
            });
        }
    }

    isBlacklisted(userId, guildId = null) {
        const key = this._userKey(guildId, userId);
        if (!this.blacklist.has(key)) return false;

        const expiration = this.blacklist.get(key);
        if (Date.now() > expiration) {
            this.blacklist.delete(key);
            return false;
        }

        return true;
    }

    removeFromBlacklist(userId, guildId = null) {
        this.blacklist.delete(this._userKey(guildId, userId));
    }

    getBlacklistTimeRemaining(userId, guildId = null) {
        const key = this._userKey(guildId, userId);
        if (!this.blacklist.has(key)) return 0;

        const remaining = this.blacklist.get(key) - Date.now();
        return remaining > 0 ? remaining : 0;
    }

    getUserChannelCount(userId) {
        let count = 0;
        for (const [, state] of this.client.guildState) {
            for (const [, data] of state.offices) {
                if (data.ownerId === userId) count++;
            }
        }
        return count;
    }
}

module.exports = RateLimiter;
