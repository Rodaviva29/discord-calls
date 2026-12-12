const http = require('http');
const fs = require('fs');
const path = require('path');
const { handleApiRequest } = require('./api');
const auth = require('./auth');

const PUBLIC_DIR = path.join(__dirname, 'public');
const JIGGICONS_DIR = path.resolve(__dirname, '../../node_modules/jiggicons');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon'
};

function serveStaticFile(res, filePath, rootDir = PUBLIC_DIR) {
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith(rootDir) || !fs.existsSync(resolved)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
    }

    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': rootDir === JIGGICONS_DIR ? 'public, max-age=86400, immutable' : 'no-cache'
    });
    fs.createReadStream(resolved).pipe(res);
}

function createWebServer(client) {
    return http.createServer(async (req, res) => {
        try {
            const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

            // Delegate Better Auth routes (/api/auth/sign-in/*, /api/auth/callback/*, /api/auth/sign-out, etc.)
            // Keep /api/auth/me on our API handler so it returns Discord RBAC + panel status metadata.
            if (urlObj.pathname.startsWith('/api/auth/') && urlObj.pathname !== '/api/auth/me') {
                return await auth.handleBetterAuthRequest(req, res);
            }

            if (urlObj.pathname.startsWith('/api/')) {
                return await handleApiRequest(req, res, urlObj, client);
            }

            // Serve bundled jiggicons runtime & icons locally for zero-CDN animated SVGs
            if (urlObj.pathname.startsWith('/vendor/jiggicons/')) {
                const subRel = urlObj.pathname.slice('/vendor/jiggicons/'.length);
                const candidate = path.resolve(JIGGICONS_DIR, subRel);
                if (candidate.startsWith(JIGGICONS_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
                    return serveStaticFile(res, candidate, JIGGICONS_DIR);
                }
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                return res.end('Not Found');
            }

            if (urlObj.pathname === '/' || urlObj.pathname === '/index.html') {
                return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
            }

            const rel = urlObj.pathname.replace(/^\/+/, '');
            const candidate = path.join(PUBLIC_DIR, rel);
            if (candidate.startsWith(PUBLIC_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
                return serveStaticFile(res, candidate);
            }

            // SPA fallback
            return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
        } catch (err) {
            console.error('[WebPanel] Request error:', err);
            if (!res.headersSent) {
                res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ error: 'Internal server error' }));
            }
        }
    });
}

async function startWebServer(client, options = {}) {
    const rawPort = options.port !== undefined ? options.port : (process.env.WEB_PANEL_PORT ?? '3000');
    const parsedPort = Number.parseInt(String(rawPort), 10);
    const port = Number.isNaN(parsedPort) ? 3000 : parsedPort;
    const host = options.host ?? process.env.WEB_PANEL_HOST ?? '0.0.0.0';

    if (!options.skipAuthInit) {
        await auth.initAuth({ skipMigrations: Boolean(options.skipAuthMigrations) });
    }

    const server = createWebServer(client);
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
            server.removeListener('error', reject);
            console.log(`[WebPanel] Listening on http://${host}:${port}`);
            resolve();
        });
    });

    server.on('error', (err) => {
        console.error('[WebPanel] Server error:', err.message);
    });

    return server;
}

module.exports = {
    createWebServer,
    startWebServer
};
