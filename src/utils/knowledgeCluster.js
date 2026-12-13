const { getEmbeddingConfig } = require('./aiProvider');
const { embedTexts, cosineSimilarity } = require('./embeddings');

const TOPIC_FILLERS = new Set([
    'the', 'and', 'for', 'with', 'from', 'into', 'over', 'about', 'of', 'in', 'on', 'to', 'a', 'an',
    'overview', 'discussion', 'update', 'updates', 'review', 'plan', 'planning', 'sync', 'setup',
    'system', 'module', 'feature', 'support', 'integration', 'workflow', 'flow', 'design', 'ui',
    'de', 'do', 'da', 'dos', 'das', 'em', 'para', 'com', 'sobre', 'plano', 'revisao', 'sistema'
]);

const ALIAS_CANONICAL = {
    postgres: 'postgresql',
    psql: 'postgresql',
    pg: 'postgresql',
    auth: 'authentication',
    oauth: 'oauth2',
    k8s: 'kubernetes',
    js: 'javascript',
    ts: 'typescript',
    db: 'database',
    rag: 'retrieval',
    s3: 's3',
    r2: 'r2',
    ai: 'ai',
    ia: 'ai'
};

const topicVectorCache = new Map();

function normalizeLabel(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function extractConceptTokens(label) {
    const raw = normalizeLabel(label).split(/\s+/).filter(Boolean);
    const out = [];
    for (const tok of raw) {
        const mapped = ALIAS_CANONICAL[tok] || tok;
        if (mapped.length < 2) continue;
        if (TOPIC_FILLERS.has(mapped)) continue;
        out.push(mapped);
    }
    return new Set(out.length > 0 ? out : raw.filter(t => t.length >= 2));
}

function lexicalTopicSimilarity(labelA, labelB) {
    const normA = normalizeLabel(labelA);
    const normB = normalizeLabel(labelB);
    if (!normA || !normB) return 0;
    if (normA === normB) return 1;

    const tokA = extractConceptTokens(labelA);
    const tokB = extractConceptTokens(labelB);
    if (tokA.size === 0 || tokB.size === 0) return 0;

    let inter = 0;
    for (const t of tokA) {
        if (tokB.has(t)) {
            inter += 1;
        } else if (t.length >= 4) {
            for (const tb of tokB) {
                if (tb.length >= 4 && (tb.startsWith(t) || t.startsWith(tb))) {
                    inter += 0.85;
                    break;
                }
            }
        }
    }

    const union = tokA.size + tokB.size - inter;
    const jaccard = union > 0 ? inter / union : 0;
    const minSize = Math.min(tokA.size, tokB.size);
    const containment = minSize > 0 ? inter / minSize : 0;

    // Strong overlap when one topic is a concise subset of the other (e.g. "Cloudflare R2" vs "Cloudflare R2 Storage")
    if (minSize >= 2 && containment >= 0.85) return Math.max(jaccard, 0.84);
    return jaccard;
}

/**
 * Cluster semantically similar / near-duplicate topic nodes in a Knowledge Graph
 * so related concepts (e.g. "PostgreSQL Schema" + "Postgres Database Schema" or PT/EN equivalents)
 * merge cleanly into one canonical node with preserved aliases and edges.
 */
async function clusterKnowledgeGraph(graph) {
    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
        return graph;
    }

    const topicNodes = graph.nodes.filter(n => n.type === 'topic');
    if (topicNodes.length < 2) {
        return { ...graph, clusteringMode: 'none' };
    }

    // Optional semantic embeddings when any embedding provider is configured (Voyage, Cohere, Jina, OpenAI, Gemini, Ollama, Custom)
    let vectorById = null;
    let clusteringMode = 'smart-lexical';
    const embCfg = getEmbeddingConfig();
    if (embCfg && topicNodes.length <= 80) {
        try {
            const modelKey = `${embCfg.provider}:${embCfg.model}`;
            const vecs = new Map();
            const missing = [];
            for (const n of topicNodes) {
                const key = `${modelKey}:${normalizeLabel(n.label)}`;
                if (topicVectorCache.has(key)) {
                    vecs.set(n.id, topicVectorCache.get(key));
                } else {
                    missing.push({ node: n, key });
                }
            }
            if (missing.length > 0) {
                const fresh = await embedTexts(
                    missing.map(m => `${m.node.label}${m.node.summary ? ` — ${m.node.summary}` : ''}`),
                    { inputType: 'document', config: embCfg, timeoutMs: 8000 }
                );
                for (let i = 0; i < missing.length; i++) {
                    if (Array.isArray(fresh?.[i])) {
                        topicVectorCache.set(missing[i].key, fresh[i]);
                        vecs.set(missing[i].node.id, fresh[i]);
                    }
                }
            }
            if (vecs.size === topicNodes.length) {
                vectorById = vecs;
                clusteringMode = `semantic (${embCfg.displayName})`;
            }
        } catch (err) {
            console.warn('[KnowledgeCluster] Embedding clustering skipped, using lexical clustering:', err.message);
        }
    }

    // Union-Find clustering across topic nodes
    const parent = new Map(topicNodes.map(n => [n.id, n.id]));
    const find = (x) => {
        while (parent.get(x) !== x) {
            parent.set(x, parent.get(parent.get(x)));
            x = parent.get(x);
        }
        return x;
    };
    const unite = (a, b) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent.set(rb, ra);
    };

    for (let i = 0; i < topicNodes.length; i++) {
        for (let j = i + 1; j < topicNodes.length; j++) {
            const a = topicNodes[i];
            const b = topicNodes[j];
            const lexSim = lexicalTopicSimilarity(a.label, b.label);
            let semSim = 0;
            if (vectorById) {
                semSim = cosineSimilarity(vectorById.get(a.id), vectorById.get(b.id));
            }
            if (lexSim >= 0.62 || semSim >= 0.82) {
                unite(a.id, b.id);
            }
        }
    }

    // Group clusters
    const clusters = new Map();
    for (const n of topicNodes) {
        const root = find(n.id);
        if (!clusters.has(root)) clusters.set(root, []);
        clusters.get(root).push(n);
    }

    const idRemap = new Map();
    const mergedTopics = [];
    let mergedCount = 0;

    for (const group of clusters.values()) {
        if (group.length === 1) {
            idRemap.set(group[0].id, group[0].id);
            mergedTopics.push(group[0]);
            continue;
        }
        // Choose canonical representative: highest weight / most calls / cleanest label
        group.sort((a, b) => (b.calls?.length || 0) - (a.calls?.length || 0) || (b.weight || 0) - (a.weight || 0) || a.label.length - b.label.length);
        const canon = {
            ...group[0],
            calls: [...(group[0].calls || [])],
            aliases: []
        };
        for (let k = 1; k < group.length; k++) {
            const other = group[k];
            idRemap.set(other.id, canon.id);
            canon.weight = (canon.weight || 1) + (other.weight || 1);
            if (other.label && other.label.toLowerCase() !== canon.label.toLowerCase()) {
                canon.aliases.push(other.label);
            }
            if (!canon.summary && other.summary) canon.summary = other.summary;
            for (const c of other.calls || []) {
                if (!canon.calls.some(x => x.id === c.id)) canon.calls.push(c);
            }
            mergedCount += 1;
        }
        idRemap.set(canon.id, canon.id);
        if (canon.aliases.length > 0) {
            canon.meta = `${canon.meta || 'Topic'} · +${canon.aliases.length} merged`;
        }
        mergedTopics.push(canon);
    }

    const nextNodes = [
        ...graph.nodes.filter(n => n.type !== 'topic'),
        ...mergedTopics
    ];

    const seenEdges = new Set();
    const nextEdges = [];
    for (const e of graph.edges) {
        const src = idRemap.get(e.source) || e.source;
        const dst = idRemap.get(e.target) || e.target;
        if (src === dst) continue;
        const key = `${src}->${dst}:${e.relation}`;
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);
        nextEdges.push({ ...e, source: src, target: dst });
    }

    return {
        ...graph,
        nodes: nextNodes,
        edges: nextEdges,
        clusteringMode,
        stats: {
            ...(graph.stats || {}),
            topics: mergedTopics.length,
            mergedTopics: mergedCount
        }
    };
}

module.exports = {
    clusterKnowledgeGraph,
    lexicalTopicSimilarity
};
