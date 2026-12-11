const http = require('http');
const fs = require('fs');
const path = require('path');
const { handleApiRequest } = require('./api');
const { getPanelSecret, isAuthDisabled } = require('./auth');

const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon'
};

function serveStaticFile(res, filePath) {
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not Found');
    }

    const ext = path.extname(resolved).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    fs.createReadStream(resolved).pipe(res);
}

function createWebServer(client) {
    return http.createServer(async (req, res) => {
        try {
            const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

            if (urlObj.pathname.startsWith('/api/')) {
                return await handleApiRequest(req, res, urlObj, client);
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

function startWebServer(client, options = {}) {
    const port = Number.parseInt(options.port ?? process.env.WEB_PANEL_PORT ?? '3000', 10) || 3000;
    const host = options.host ?? process.env.WEB_PANEL_HOST ?? '0.0.0.0';

    if (!isAuthDisabled()) {
        getPanelSecret();
    }

    const server = createWebServer(client);
    server.listen(port, host, () => {
        console.log(`[WebPanel] Listening on http://${host}:${port}`);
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
