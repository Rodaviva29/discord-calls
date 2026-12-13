const crypto = require('crypto');
const { getEmbeddingConfig, getRerankConfig } = require('./aiProvider');

const MEMORY_CACHE_LIMIT = 4000;
const memoryCache = new Map();

function rememberVector(cacheKey, vector) {
    if (!Array.isArray(vector) || vector.length === 0) return;
    if (memoryCache.size >= MEMORY_CACHE_LIMIT) {
        const oldestKey = memoryCache.keys().next().value;
        if (oldestKey !== undefined) memoryCache.delete(oldestKey);
    }
    memoryCache.set(cacheKey, vector);
}

function hashText(text) {
    return crypto.createHash('sha1').update(String(text || '')).digest('hex').slice(0, 16);
}

function cosineSimilarity(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
        return 0;
    }
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        const va = Number(a[i]) || 0;
        const vb = Number(b[i]) || 0;
        dot += va * vb;
        normA += va * va;
        normB += vb * vb;
    }
    const denom = Math.sqrt(normA) * Math.sqrt(normB);
    return denom > 0 ? dot / denom : 0;
}

/**
 * Call the configured embeddings endpoint (Voyage AI, OpenAI, Gemini, Ollama, Custom)
 * in safe batches with timeout protection.
 */
async function embedTexts(texts, { inputType = 'document', config = null, timeoutMs = 15000 } = {}) {
    const cfg = config || getEmbeddingConfig();
    if (!cfg || !Array.isArray(texts) || texts.length === 0) return null;

    const cleanInputs = texts.map(t => String(t || '').trim().slice(0, 2000) || ' ');
    const batchSize = cfg.provider === 'voyage' ? 64 : 48;
    const allVectors = new Array(cleanInputs.length);

    for (let start = 0; start < cleanInputs.length; start += batchSize) {
        const slice = cleanInputs.slice(start, start + batchSize);
        const body = {
            model: cfg.model,
            input: slice
        };
        // Voyage AI achieves significantly higher retrieval accuracy when document vs query input_type is specified
        if (cfg.supportsInputType) {
            body.input_type = inputType === 'query' ? 'query' : 'document';
        }

        const headers = { 'Content-Type': 'application/json' };
        if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

        const res = await fetch(`${cfg.baseUrl}/embeddings`, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs)
        });

        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new Error(`${cfg.displayName} embeddings ${res.status}: ${errText.slice(0, 180)}`);
        }

        const payload = await res.json();
        const rows = Array.isArray(payload?.data) ? payload.data : [];
        if (rows.length !== slice.length) {
            throw new Error(`${cfg.displayName} embeddings returned ${rows.length} vectors for ${slice.length} inputs`);
        }

        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const idx = Number.isInteger(row?.index) ? row.index : i;
            allVectors[start + idx] = Array.isArray(row?.embedding) ? row.embedding : null;
        }
    }

    return allVectors;
}

/**
 * Call any configured reranker (Voyage AI, Cohere, Jina AI, or Custom /rerank endpoint)
 * to reorder candidate excerpts by deep semantic relevance.
 * Returns array of { index, score } sorted by score desc, or null if unavailable.
 */
async function rerankDocuments(query, documents, { topK = 24, config = null, timeoutMs = 15000 } = {}) {
    const cfg = config || getRerankConfig();
    if (!cfg || !query || !Array.isArray(documents) || documents.length === 0) return null;

    const cleanDocs = documents.map(d => String(d || '').trim().slice(0, 2000) || ' ');
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

    const endpoint = cfg.endpoint || '/rerank';
    const url = cfg.baseUrl.endsWith('/rerank') ? cfg.baseUrl : `${cfg.baseUrl}${endpoint}`;
    const body = {
        model: cfg.model,
        query: String(query).trim().slice(0, 1000),
        documents: cleanDocs
    };
    if (cfg.provider === 'cohere' || cfg.provider === 'jina') {
        body.top_n = Math.min(topK, cleanDocs.length);
    } else {
        body.top_k = Math.min(topK, cleanDocs.length);
    }

    const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs)
    });

    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`${cfg.displayName} rerank ${res.status}: ${errText.slice(0, 180)}`);
    }

    const payload = await res.json();
    const rows = Array.isArray(payload?.data)
        ? payload.data
        : Array.isArray(payload?.results)
            ? payload.results
            : [];
    return rows
        .filter(r => Number.isInteger(r?.index))
        .map(r => ({ index: r.index, score: Number(r.relevance_score ?? r.score) || 0 }))
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
}

/**
 * Load cached vectors from memory + PostgreSQL, embed only missing chunks, and persist new vectors.
 */
async function getOrCreateChunkVectors(chunks, db, { config = null } = {}) {
    const cfg = config || getEmbeddingConfig();
    if (!cfg || !Array.isArray(chunks) || chunks.length === 0) return null;

    const modelKey = `${cfg.provider}:${cfg.model}`;
    const vectorsByChunkKey = new Map();
    const missingForDb = [];

    for (const c of chunks) {
        const chunkKey = c.chunkKey || `${c.recordingId}:${c.kind}:${c.timestampSec}:${hashText(c.text)}`;
        c.chunkKey = chunkKey;
        const memKey = `${modelKey}:${chunkKey}`;
        const cached = memoryCache.get(memKey);
        if (cached) {
            vectorsByChunkKey.set(chunkKey, cached);
        } else {
            missingForDb.push(c);
        }
    }

    // Check PostgreSQL cache if available
    if (missingForDb.length > 0 && typeof db?.getRecordingEmbeddings === 'function') {
        const recIds = [...new Set(missingForDb.map(c => c.recordingId).filter(Boolean))];
        try {
            const dbMap = await db.getRecordingEmbeddings(recIds, modelKey);
            for (const c of missingForDb) {
                const vec = dbMap.get(c.chunkKey);
                if (Array.isArray(vec) && vec.length > 0) {
                    vectorsByChunkKey.set(c.chunkKey, vec);
                    rememberVector(`${modelKey}:${c.chunkKey}`, vec);
                }
            }
        } catch {}
    }

    const toEmbed = chunks.filter(c => !vectorsByChunkKey.has(c.chunkKey));
    if (toEmbed.length > 0) {
        const inputs = toEmbed.map(c =>
            `Call: ${c.recordingTitle} | ${c.kind} | ${c.speaker} [${c.timestampStr}]: ${c.text}`
        );
        const freshVectors = await embedTexts(inputs, { inputType: 'document', config: cfg });
        const dbRows = [];

        for (let i = 0; i < toEmbed.length; i++) {
            const vec = freshVectors?.[i];
            if (!Array.isArray(vec) || vec.length === 0) continue;
            const c = toEmbed[i];
            vectorsByChunkKey.set(c.chunkKey, vec);
            rememberVector(`${modelKey}:${c.chunkKey}`, vec);
            dbRows.push({
                chunkKey: c.chunkKey,
                recordingId: c.recordingId,
                model: modelKey,
                vector: vec
            });
        }

        if (dbRows.length > 0 && typeof db?.saveRecordingEmbeddings === 'function') {
            Promise.resolve(db.saveRecordingEmbeddings(dbRows)).catch(() => {});
        }
    }

    return vectorsByChunkKey;
}

module.exports = {
    cosineSimilarity,
    embedTexts,
    rerankDocuments,
    getOrCreateChunkVectors,
    hashText
};
