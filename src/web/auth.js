const crypto = require('crypto');

const COOKIE_NAME = 'dc_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

let ephemeralSecret = null;

function isAuthDisabled() {
    return (process.env.WEB_PANEL_AUTH || '').toLowerCase() === 'none';
}

function getPanelSecret() {
    const configured = process.env.WEB_PANEL_SECRET?.trim();
    if (configured) return configured;
    if (!ephemeralSecret) {
        ephemeralSecret = crypto.randomBytes(18).toString('base64url');
        console.log(`[WebPanel] WEB_PANEL_SECRET not set. Generated one-time access token: ${ephemeralSecret}`);
    }
    return ephemeralSecret;
}

function timingSafeEqualStr(a, b) {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function signToken(payloadStr, secret) {
    return crypto.createHmac('sha256', secret).update(payloadStr).digest('base64url');
}

function createSessionCookie(secret) {
    const exp = Date.now() + SESSION_TTL_MS;
    const payload = `admin:${exp}`;
    const sig = signToken(payload, secret);
    const value = `${payload}.${sig}`;
    return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
}

function clearSessionCookie() {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function parseCookies(header) {
    const out = {};
    if (!header) return out;
    for (const part of header.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (k) out[k] = decodeURIComponent(v);
    }
    return out;
}

function isAuthenticated(req) {
    if (isAuthDisabled()) return true;

    const secret = getPanelSecret();

    // 1. Check Authorization: Bearer <secret>
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        if (timingSafeEqualStr(token, secret)) return true;
    }

    // 2. Check signed session cookie
    const cookies = parseCookies(req.headers.cookie);
    const raw = cookies[COOKIE_NAME];
    if (!raw) return false;

    const dotIdx = raw.lastIndexOf('.');
    if (dotIdx === -1) return false;

    const payload = raw.slice(0, dotIdx);
    const sig = raw.slice(dotIdx + 1);
    const expectedSig = signToken(payload, secret);
    if (!timingSafeEqualStr(sig, expectedSig)) return false;

    const [, expStr] = payload.split(':');
    const exp = Number(expStr);
    return Number.isFinite(exp) && exp > Date.now();
}

function verifySecret(candidate) {
    if (isAuthDisabled()) return true;
    return timingSafeEqualStr(candidate, getPanelSecret());
}

module.exports = {
    isAuthDisabled,
    getPanelSecret,
    createSessionCookie,
    clearSessionCookie,
    isAuthenticated,
    verifySecret
};
