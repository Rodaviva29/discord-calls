const crypto = require('crypto');
const { PermissionFlagsBits } = require('discord.js');
const db = require('../db/database');

let authInstance = null;
let nodeHandler = null;
let fromNodeHeadersFn = null;
let ephemeralSecret = null;

function isAuthDisabled() {
    return (process.env.WEB_PANEL_AUTH || '').toLowerCase() === 'none';
}

function isDiscordOAuthConfigured() {
    return Boolean(process.env.DISCORD_CLIENT_ID?.trim() && process.env.DISCORD_CLIENT_SECRET?.trim());
}

function getBaseUrl() {
    const raw = process.env.BETTER_AUTH_URL?.trim()
        || process.env.WEB_PANEL_URL?.trim()
        || `http://localhost:${process.env.WEB_PANEL_PORT || '3000'}`;
    return raw.replace(/\/+$/, '');
}

function getAuthSecret() {
    const configured = process.env.BETTER_AUTH_SECRET?.trim();
    if (configured && configured.length >= 32) return configured;
    if (configured) {
        // Stretch shorter configured secrets deterministically to 32+ bytes so Better Auth accepts them
        return crypto.createHash('sha256').update(configured).digest('hex');
    }
    if (!ephemeralSecret) {
        ephemeralSecret = crypto.randomBytes(32).toString('hex');
        console.warn('[Auth] BETTER_AUTH_SECRET is not set. Using an ephemeral secret (sessions will reset on restart).');
    }
    return ephemeralSecret;
}

function getAdminIds() {
    const raw = process.env.WEB_PANEL_ADMIN_IDS || '';
    const ids = new Set();
    for (const part of raw.split(',')) {
        const clean = part.trim();
        if (clean) ids.add(clean);
    }
    return ids;
}

function timingSafeEqualStr(a, b) {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Initialize Better Auth backed by the shared PostgreSQL pool and Discord OAuth2.
 */
async function initAuth({ skipMigrations = false, forceReinit = false } = {}) {
    if (authInstance && !forceReinit) return authInstance;

    const [{ betterAuth }, { toNodeHandler, fromNodeHeaders }, { getMigrations }] = await Promise.all([
        import('better-auth'),
        import('better-auth/node'),
        import('better-auth/db/migration')
    ]);

    fromNodeHeadersFn = fromNodeHeaders;

    const baseURL = getBaseUrl();
    const extraOrigins = (process.env.BETTER_AUTH_TRUSTED_ORIGINS || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    const trustedOrigins = [...new Set([baseURL, ...extraOrigins])];

    const discordConfigured = isDiscordOAuthConfigured();
    const socialProviders = discordConfigured
        ? {
            discord: {
                clientId: process.env.DISCORD_CLIENT_ID.trim(),
                clientSecret: process.env.DISCORD_CLIENT_SECRET.trim(),
                scope: ['identify', 'guilds']
            }
        }
        : {};

    const pool = db.getPool();

    authInstance = betterAuth({
        database: pool,
        baseURL,
        basePath: '/api/auth',
        secret: getAuthSecret(),
        trustedOrigins,
        socialProviders
    });

    nodeHandler = toNodeHandler(authInstance);

    const shouldMigrate = !skipMigrations && (process.env.SKIP_AUTH_MIGRATIONS || '').toLowerCase() !== 'true';
    if (shouldMigrate) {
        try {
            const { runMigrations } = await getMigrations(authInstance.options);
            await runMigrations();
            console.log('[Auth] Better Auth PostgreSQL tables ready');
        } catch (err) {
            console.error('[Auth] Better Auth migration failed:', err.message);
        }
    }

    if (!discordConfigured && !isAuthDisabled()) {
        console.warn('[Auth] DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET not configured. Discord OAuth2 sign-in is disabled.');
    }

    return authInstance;
}

function getAuth() {
    return authInstance;
}

function resetAuthForTests() {
    authInstance = null;
    nodeHandler = null;
}

/**
 * Forward /api/auth/* requests (sign-in, callback, sign-out, session) to Better Auth.
 */
async function handleBetterAuthRequest(req, res) {
    if (!nodeHandler) {
        await initAuth();
    }
    return nodeHandler(req, res);
}

/**
 * Resolve the authenticated user for an incoming HTTP request.
 * Supports:
 * 1. WEB_PANEL_AUTH=none (local development bypass)
 * 2. Authorization: Bearer <WEB_PANEL_API_KEY> (headless/automation API key)
 * 3. Better Auth Discord OAuth2 session cookie
 */
async function getRequestSession(req) {
    if (isAuthDisabled()) {
        return {
            authenticated: true,
            user: { id: 'local-dev', name: 'Local Admin', email: null, image: null },
            discordUserId: null,
            isSuperAdmin: true,
            method: 'none'
        };
    }

    // Optional Bearer or x-api-key header for scripts / CI / external REST API access
    const envApiKey = process.env.WEB_PANEL_API_KEY?.trim();
    const authHeader = req.headers.authorization || '';
    const xApiKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : '';
    const candidateToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : xApiKey;

    if (candidateToken) {
        if (envApiKey && timingSafeEqualStr(candidateToken, envApiKey)) {
            return {
                authenticated: true,
                user: { id: 'api-key', name: 'API Key', email: null, image: null },
                discordUserId: null,
                isSuperAdmin: true,
                method: 'api_key'
            };
        }
        const dbKey = await db.verifyApiKey(candidateToken);
        if (dbKey) {
            return {
                authenticated: true,
                user: { id: dbKey.id, name: dbKey.name, email: null, image: null },
                discordUserId: null,
                isSuperAdmin: !dbKey.guild_id,
                scopedGuildId: dbKey.guild_id || null,
                scopes: dbKey.scopes || 'read',
                method: 'db_api_key'
            };
        }
    }

    if (!authInstance || !fromNodeHeadersFn) {
        return { authenticated: false, user: null, discordUserId: null, isSuperAdmin: false, method: null };
    }

    try {
        const result = await authInstance.api.getSession({
            headers: fromNodeHeadersFn(req.headers)
        });

        if (result?.user) {
            const discordUserId = await db.getDiscordAccountIdByUserId(result.user.id);
            const isSuperAdmin = Boolean(discordUserId && getAdminIds().has(discordUserId));
            return {
                authenticated: true,
                user: {
                    id: result.user.id,
                    name: result.user.name || 'Discord User',
                    email: result.user.email || null,
                    image: result.user.image || null
                },
                discordUserId,
                isSuperAdmin,
                method: 'discord'
            };
        }
    } catch (err) {
        console.error('[Auth] Failed resolving session:', err.message);
    }

    return { authenticated: false, user: null, discordUserId: null, isSuperAdmin: false, method: null };
}

/**
 * Determine which guilds the current session is authorized to view & manage.
 * Returns null if the user is a global super-admin (unrestricted), or string[] of guild IDs.
 */
async function getAccessibleGuildIds(client, session) {
    if (!session?.authenticated) return [];
    if (session.scopedGuildId) return [session.scopedGuildId];
    if (session.isSuperAdmin) return null;
    if (!session.discordUserId || !client?.guilds?.cache) return [];

    const allowed = [];
    for (const [guildId, guild] of client.guilds.cache) {
        try {
            let member = guild.members.cache.get(session.discordUserId);
            if (!member) {
                member = await guild.members.fetch(session.discordUserId).catch(() => null);
            }
            if (!member) continue;

            const isAdmin = guild.ownerId === session.discordUserId
                || member.permissions.has(PermissionFlagsBits.Administrator)
                || member.permissions.has(PermissionFlagsBits.ManageGuild);

            if (isAdmin) allowed.push(guildId);
        } catch {}
    }
    return allowed;
}

function canAccessGuild(allowedGuildIds, guildId) {
    if (allowedGuildIds === null) return true;
    return Array.isArray(allowedGuildIds) && allowedGuildIds.includes(guildId);
}

module.exports = {
    isAuthDisabled,
    isDiscordOAuthConfigured,
    getBaseUrl,
    initAuth,
    getAuth,
    resetAuthForTests,
    handleBetterAuthRequest,
    getRequestSession,
    getAccessibleGuildIds,
    canAccessGuild
};
