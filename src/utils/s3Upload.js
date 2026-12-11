const crypto = require('crypto');
const { readFileSync } = require('fs');

function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
    return crypto.createHmac('sha256', key).update(data).digest();
}

function encodeRfc3986(str) {
    return encodeURIComponent(str).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectKey(key) {
    return key
        .split('/')
        .filter(Boolean)
        .map(encodeRfc3986)
        .join('/');
}

function formatAmzDate(date = new Date()) {
    const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
    return {
        amzDate: iso,            // YYYYMMDDTHHMMSSZ
        dateStamp: iso.slice(0, 8) // YYYYMMDD
    };
}

function getSigningKey(secretKey, dateStamp, region, service = 's3') {
    const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, region);
    const kService = hmacSha256(kRegion, service);
    return hmacSha256(kService, 'aws4_request');
}

/**
 * Resolve S3-compatible storage configuration from environment variables.
 * Compatible with AWS S3, Cloudflare R2, MinIO, Backblaze B2, DigitalOcean Spaces, Wasabi, etc.
 */
function getS3Config() {
    const bucket = process.env.S3_BUCKET?.trim();
    const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();

    if (!bucket || !accessKeyId || !secretAccessKey) return null;

    const region = (process.env.S3_REGION || 'auto').trim();
    const rawEndpoint = process.env.S3_ENDPOINT?.trim()
        || `https://s3.${region === 'auto' ? 'us-east-1' : region}.amazonaws.com`;
    const endpoint = rawEndpoint.replace(/\/+$/, '');
    const forcePathStyle = (process.env.S3_FORCE_PATH_STYLE || 'true').toLowerCase() !== 'false';
    const prefix = (process.env.S3_PREFIX || 'recordings').replace(/^\/+|\/+$/g, '');
    const publicUrl = (process.env.S3_PUBLIC_URL || '').replace(/\/+$/, '');
    const presignedExpirySec = Math.min(
        604800,
        Math.max(60, Number.parseInt(process.env.S3_PRESIGNED_EXPIRY_SEC || '604800', 10) || 604800)
    );

    return {
        bucket,
        accessKeyId,
        secretAccessKey,
        region,
        endpoint,
        forcePathStyle,
        prefix,
        publicUrl,
        presignedExpirySec
    };
}

function isS3Configured() {
    return getS3Config() !== null;
}

/**
 * Compute target URL & host/canonical URI for an S3 object key.
 */
function buildS3Target(cfg, objectKey) {
    const encodedKey = encodeObjectKey(objectKey);
    const parsed = new URL(cfg.endpoint);

    if (cfg.forcePathStyle) {
        const basePath = parsed.pathname.replace(/\/+$/, '');
        const canonicalUri = `${basePath}/${encodeRfc3986(cfg.bucket)}/${encodedKey}`;
        return {
            url: `${parsed.origin}${canonicalUri}`,
            host: parsed.host,
            canonicalUri
        };
    }

    const virtualHost = `${cfg.bucket}.${parsed.host}`;
    const canonicalUri = `/${encodedKey}`;
    return {
        url: `${parsed.protocol}//${virtualHost}${canonicalUri}`,
        host: virtualHost,
        canonicalUri
    };
}

/**
 * Generate an AWS SigV4 presigned GET URL for private S3/R2/MinIO buckets.
 */
function createPresignedGetUrl(cfg, objectKey, now = new Date()) {
    const { amzDate, dateStamp } = formatAmzDate(now);
    const target = buildS3Target(cfg, objectKey);
    const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;

    const queryParams = [
        ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
        ['X-Amz-Credential', `${cfg.accessKeyId}/${credentialScope}`],
        ['X-Amz-Date', amzDate],
        ['X-Amz-Expires', String(cfg.presignedExpirySec)],
        ['X-Amz-SignedHeaders', 'host']
    ].sort((a, b) => a[0].localeCompare(b[0]));

    const canonicalQueryString = queryParams
        .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
        .join('&');

    const canonicalHeaders = `host:${target.host}\n`;
    const canonicalRequest = [
        'GET',
        target.canonicalUri,
        canonicalQueryString,
        canonicalHeaders,
        'host',
        'UNSIGNED-PAYLOAD'
    ].join('\n');

    const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        credentialScope,
        sha256Hex(canonicalRequest)
    ].join('\n');

    const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp, cfg.region, 's3');
    const signature = hmacSha256(signingKey, stringToSign).toString('hex');

    return `${target.url}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

/**
 * Build the public or presigned download URL for an uploaded object.
 */
function resolveDownloadUrl(cfg, objectKey) {
    if (cfg.publicUrl) {
        return `${cfg.publicUrl}/${encodeObjectKey(objectKey)}`;
    }
    return createPresignedGetUrl(cfg, objectKey);
}

/**
 * Upload a Buffer or file to an S3-compatible bucket using AWS Signature Version 4.
 *
 * @param {object} params
 * @param {string} params.objectKey - Object key inside bucket (without leading slash)
 * @param {Buffer|string} [params.body] - Raw buffer or string content
 * @param {string} [params.filePath] - Path on disk to read if body is omitted
 * @param {string} [params.contentType] - MIME type
 * @returns {Promise<{ url: string|null, key: string|null, error: string|null }>}
 */
async function uploadToS3({ objectKey, body = null, filePath = null, contentType = 'application/octet-stream' }) {
    const cfg = getS3Config();
    if (!cfg) {
        return { url: null, key: null, error: 'S3 storage is not configured in .env' };
    }

    try {
        const payload = body !== null
            ? (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'))
            : readFileSync(filePath);

        const fullKey = cfg.prefix ? `${cfg.prefix}/${objectKey.replace(/^\/+/, '')}` : objectKey.replace(/^\/+/, '');
        const target = buildS3Target(cfg, fullKey);
        const { amzDate, dateStamp } = formatAmzDate();
        const payloadHash = sha256Hex(payload);
        const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;

        const headersToSign = {
            'content-type': contentType,
            host: target.host,
            'x-amz-content-sha256': payloadHash,
            'x-amz-date': amzDate
        };

        const sortedHeaderNames = Object.keys(headersToSign).sort();
        const canonicalHeaders = sortedHeaderNames
            .map(name => `${name}:${headersToSign[name]}\n`)
            .join('');
        const signedHeaders = sortedHeaderNames.join(';');

        const canonicalRequest = [
            'PUT',
            target.canonicalUri,
            '',
            canonicalHeaders,
            signedHeaders,
            payloadHash
        ].join('\n');

        const stringToSign = [
            'AWS4-HMAC-SHA256',
            amzDate,
            credentialScope,
            sha256Hex(canonicalRequest)
        ].join('\n');

        const signingKey = getSigningKey(cfg.secretAccessKey, dateStamp, cfg.region, 's3');
        const signature = hmacSha256(signingKey, stringToSign).toString('hex');

        const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

        const response = await fetch(target.url, {
            method: 'PUT',
            headers: {
                'Content-Type': contentType,
                'x-amz-content-sha256': payloadHash,
                'x-amz-date': amzDate,
                Authorization: authorization
            },
            body: payload
        });

        if (!response.ok) {
            const errBody = await response.text().catch(() => '');
            return {
                url: null,
                key: null,
                error: `S3 HTTP ${response.status}: ${errBody.slice(0, 180)}`
            };
        }

        const downloadUrl = resolveDownloadUrl(cfg, fullKey);
        return { url: downloadUrl, key: fullKey, error: null };
    } catch (err) {
        console.error('[S3] Upload failed:', err);
        return { url: null, key: null, error: err?.message || String(err) };
    }
}

module.exports = {
    getS3Config,
    isS3Configured,
    buildS3Target,
    createPresignedGetUrl,
    resolveDownloadUrl,
    uploadToS3
};
