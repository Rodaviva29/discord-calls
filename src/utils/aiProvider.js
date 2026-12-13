const PROVIDER_PRESETS = {
    groq: {
        name: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKeyEnv: 'GROQ_API_KEY',
        defaultChatModel: 'llama-3.3-70b-versatile',
        defaultTranscribeModel: 'whisper-large-v3-turbo',
        transcribeMode: 'whisper'
    },
    openai: {
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        apiKeyEnv: 'OPENAI_API_KEY',
        defaultChatModel: 'gpt-4o-mini',
        defaultTranscribeModel: 'whisper-1',
        transcribeMode: 'whisper'
    },
    gemini: {
        name: 'Google Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        nativeBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        apiKeyEnv: 'GEMINI_API_KEY',
        defaultChatModel: 'gemini-2.5-flash',
        defaultTranscribeModel: 'gemini-2.5-flash',
        transcribeMode: 'gemini'
    },
    openrouter: {
        name: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKeyEnv: 'OPENROUTER_API_KEY',
        defaultChatModel: 'google/gemini-2.5-flash',
        defaultTranscribeModel: null,
        transcribeMode: null
    },
    ollama: {
        name: 'Ollama',
        baseUrl: 'http://localhost:11434/v1',
        apiKeyEnv: null,
        defaultChatModel: 'llama3.2',
        defaultTranscribeModel: null,
        transcribeMode: null
    },
    custom: {
        name: 'Custom AI',
        baseUrl: '',
        apiKeyEnv: 'AI_API_KEY',
        defaultChatModel: 'gpt-4o-mini',
        defaultTranscribeModel: 'whisper-1',
        transcribeMode: 'whisper'
    }
};

function detectDefaultProvider(forTranscription = false) {
    if (process.env.GROQ_API_KEY) return 'groq';
    if (process.env.OPENAI_API_KEY) return 'openai';
    if (process.env.GEMINI_API_KEY) return 'gemini';
    if (!forTranscription && process.env.OPENROUTER_API_KEY) return 'openrouter';
    if (!forTranscription && process.env.OLLAMA_BASE_URL) return 'ollama';
    if (process.env.AI_BASE_URL) return 'custom';
    return null;
}

/**
 * Resolve configuration for audio transcription.
 * Priority: TRANSCRIPTION_PROVIDER > AI_PROVIDER > auto-detected key.
 */
function getTranscriptionConfig() {
    const rawProvider = (
        process.env.TRANSCRIPTION_PROVIDER ||
        process.env.AI_PROVIDER ||
        detectDefaultProvider(true) ||
        ''
    ).toLowerCase().trim();

    if (!rawProvider) return null;

    const preset = PROVIDER_PRESETS[rawProvider] || PROVIDER_PRESETS.custom;
    if (!preset.transcribeMode && !process.env.TRANSCRIPTION_BASE_URL) {
        // Provider (e.g. openrouter/ollama) does not support transcription directly — fallback to auto-detected
        const fallback = detectDefaultProvider(true);
        if (!fallback || fallback === rawProvider) return null;
        return buildTranscriptionConfig(fallback);
    }

    return buildTranscriptionConfig(rawProvider);
}

function buildTranscriptionConfig(providerKey) {
    const preset = PROVIDER_PRESETS[providerKey] || PROVIDER_PRESETS.custom;
    const apiKey = (
        process.env.TRANSCRIPTION_API_KEY ||
        (preset.apiKeyEnv ? process.env[preset.apiKeyEnv] : null) ||
        process.env.AI_API_KEY ||
        (providerKey === 'ollama' ? 'ollama' : '')
    ).trim();

    if (!apiKey && providerKey !== 'custom') return null;

    const baseUrl = (
        process.env.TRANSCRIPTION_BASE_URL ||
        (providerKey === 'custom' ? process.env.AI_BASE_URL : null) ||
        preset.baseUrl
    ).replace(/\/+$/, '');

    const model = (
        process.env.TRANSCRIPTION_MODEL ||
        preset.defaultTranscribeModel ||
        'whisper-1'
    ).trim();

    return {
        provider: providerKey,
        displayName: preset.name,
        mode: preset.transcribeMode || 'whisper',
        baseUrl,
        nativeBaseUrl: preset.nativeBaseUrl || baseUrl,
        apiKey,
        model
    };
}

/**
 * Resolve configuration for LLM meeting summarization.
 * Priority: SUMMARY_PROVIDER > AI_PROVIDER > auto-detected key.
 */
function getSummaryConfig() {
    const rawProvider = (
        process.env.SUMMARY_PROVIDER ||
        process.env.AI_PROVIDER ||
        detectDefaultProvider(false) ||
        ''
    ).toLowerCase().trim();

    if (!rawProvider) return null;

    const preset = PROVIDER_PRESETS[rawProvider] || PROVIDER_PRESETS.custom;
    const apiKey = (
        process.env.SUMMARY_API_KEY ||
        (preset.apiKeyEnv ? process.env[preset.apiKeyEnv] : null) ||
        process.env.AI_API_KEY ||
        (rawProvider === 'ollama' ? 'ollama' : '')
    ).trim();

    if (!apiKey && rawProvider !== 'ollama' && rawProvider !== 'custom') return null;

    const baseUrl = (
        process.env.SUMMARY_BASE_URL ||
        process.env.AI_BASE_URL ||
        (rawProvider === 'ollama' && process.env.OLLAMA_BASE_URL
            ? `${process.env.OLLAMA_BASE_URL.replace(/\/+$/, '')}/v1`
            : preset.baseUrl)
    ).replace(/\/+$/, '');

    if (!baseUrl) return null;

    const model = (
        process.env.SUMMARY_MODEL ||
        process.env.AI_MODEL ||
        preset.defaultChatModel
    ).trim();

    return {
        provider: rawProvider,
        displayName: preset.name,
        baseUrl,
        apiKey,
        model
    };
}

const EMBEDDING_PRESETS = {
    voyage: {
        name: 'Voyage AI',
        baseUrl: 'https://api.voyageai.com/v1',
        apiKeyEnv: 'VOYAGE_API_KEY',
        defaultEmbeddingModel: 'voyage-3.5-lite',
        inputTypeMode: 'voyage'
    },
    openai: {
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        apiKeyEnv: 'OPENAI_API_KEY',
        defaultEmbeddingModel: 'text-embedding-3-small',
        inputTypeMode: null
    },
    gemini: {
        name: 'Google Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKeyEnv: 'GEMINI_API_KEY',
        defaultEmbeddingModel: 'gemini-embedding-001',
        inputTypeMode: null
    },
    cohere: {
        name: 'Cohere',
        baseUrl: 'https://api.cohere.com/compatibility/v1',
        apiKeyEnv: 'COHERE_API_KEY',
        defaultEmbeddingModel: 'embed-multilingual-v3.0',
        inputTypeMode: null
    },
    jina: {
        name: 'Jina AI',
        baseUrl: 'https://api.jina.ai/v1',
        apiKeyEnv: 'JINA_API_KEY',
        defaultEmbeddingModel: 'jina-embeddings-v3',
        inputTypeMode: null
    },
    ollama: {
        name: 'Ollama',
        baseUrl: 'http://localhost:11434/v1',
        apiKeyEnv: null,
        defaultEmbeddingModel: 'nomic-embed-text',
        inputTypeMode: null
    },
    custom: {
        name: 'Custom Embeddings',
        baseUrl: '',
        apiKeyEnv: 'EMBEDDING_API_KEY',
        defaultEmbeddingModel: 'text-embedding-3-small',
        inputTypeMode: null
    }
};

const RERANK_PRESETS = {
    voyage: {
        name: 'Voyage AI',
        baseUrl: 'https://api.voyageai.com/v1',
        endpoint: '/rerank',
        apiKeyEnv: 'VOYAGE_API_KEY',
        defaultRerankModel: 'rerank-2-lite'
    },
    cohere: {
        name: 'Cohere',
        baseUrl: 'https://api.cohere.com/v2',
        endpoint: '/rerank',
        apiKeyEnv: 'COHERE_API_KEY',
        defaultRerankModel: 'rerank-v3.5'
    },
    jina: {
        name: 'Jina AI',
        baseUrl: 'https://api.jina.ai/v1',
        endpoint: '/rerank',
        apiKeyEnv: 'JINA_API_KEY',
        defaultRerankModel: 'jina-reranker-v2-base-multilingual'
    },
    custom: {
        name: 'Custom Reranker',
        baseUrl: '',
        endpoint: '/rerank',
        apiKeyEnv: 'RERANK_API_KEY',
        defaultRerankModel: 'rerank-2-lite'
    }
};

function detectDefaultEmbeddingProvider() {
    if (process.env.VOYAGE_API_KEY) return 'voyage';
    if (process.env.COHERE_API_KEY) return 'cohere';
    if (process.env.JINA_API_KEY) return 'jina';
    if (process.env.OPENAI_API_KEY) return 'openai';
    if (process.env.GEMINI_API_KEY) return 'gemini';
    if (process.env.OLLAMA_EMBEDDING_MODEL && process.env.OLLAMA_BASE_URL) return 'ollama';
    if (process.env.EMBEDDING_BASE_URL) return 'custom';
    return null;
}

function detectDefaultRerankProvider() {
    if (process.env.VOYAGE_API_KEY) return 'voyage';
    if (process.env.COHERE_API_KEY) return 'cohere';
    if (process.env.JINA_API_KEY) return 'jina';
    if (process.env.RERANK_BASE_URL) return 'custom';
    return null;
}

/**
 * Resolve configuration for semantic vector embeddings (used by Ask calls RAG & Knowledge Graph).
 * Priority: EMBEDDING_PROVIDER > auto-detected (Voyage > Cohere > Jina > OpenAI > Gemini > Ollama > Custom).
 */
function getEmbeddingConfig() {
    if (String(process.env.EMBEDDINGS_ENABLED || '').toLowerCase() === 'false') return null;

    const rawProvider = (
        process.env.EMBEDDING_PROVIDER ||
        detectDefaultEmbeddingProvider() ||
        ''
    ).toLowerCase().trim();

    if (!rawProvider) return null;

    const preset = EMBEDDING_PRESETS[rawProvider] || EMBEDDING_PRESETS.custom;
    const apiKey = (
        process.env.EMBEDDING_API_KEY ||
        (preset.apiKeyEnv ? process.env[preset.apiKeyEnv] : null) ||
        (rawProvider === 'custom' ? process.env.AI_API_KEY : null) ||
        (rawProvider === 'ollama' ? 'ollama' : '')
    ).trim();

    if (!apiKey && rawProvider !== 'ollama' && rawProvider !== 'custom') return null;

    const baseUrl = (
        process.env.EMBEDDING_BASE_URL ||
        (rawProvider === 'ollama' && process.env.OLLAMA_BASE_URL
            ? `${process.env.OLLAMA_BASE_URL.replace(/\/+$/, '')}/v1`
            : preset.baseUrl)
    ).replace(/\/+$/, '');

    if (!baseUrl) return null;

    const model = (
        process.env.EMBEDDING_MODEL ||
        (rawProvider === 'ollama' && process.env.OLLAMA_EMBEDDING_MODEL) ||
        preset.defaultEmbeddingModel
    ).trim();

    return {
        provider: rawProvider,
        displayName: preset.name,
        baseUrl,
        apiKey,
        model,
        supportsInputType: preset.inputTypeMode === 'voyage'
    };
}

/**
 * Resolve configuration for semantic reranking (provider-agnostic: Voyage AI, Cohere, Jina AI, or Custom).
 * Priority: RERANK_PROVIDER > auto-detected (Voyage > Cohere > Jina > Custom).
 */
function getRerankConfig() {
    if (
        String(process.env.RERANK_ENABLED || '').toLowerCase() === 'false' ||
        String(process.env.VOYAGE_RERANK_ENABLED || '').toLowerCase() === 'false'
    ) {
        return null;
    }

    const rawProvider = (
        process.env.RERANK_PROVIDER ||
        detectDefaultRerankProvider() ||
        ''
    ).toLowerCase().trim();

    if (!rawProvider) return null;

    const preset = RERANK_PRESETS[rawProvider] || RERANK_PRESETS.custom;
    const apiKey = (
        process.env.RERANK_API_KEY ||
        (preset.apiKeyEnv ? process.env[preset.apiKeyEnv] : null) ||
        (rawProvider === 'custom' ? process.env.AI_API_KEY : null) ||
        ''
    ).trim();

    if (!apiKey && rawProvider !== 'custom') return null;

    const baseUrl = (
        process.env.RERANK_BASE_URL ||
        (rawProvider === 'voyage' ? process.env.VOYAGE_BASE_URL : null) ||
        preset.baseUrl
    ).replace(/\/+$/, '');

    if (!baseUrl) return null;

    const model = (
        process.env.RERANK_MODEL ||
        (rawProvider === 'voyage' ? process.env.VOYAGE_RERANK_MODEL : null) ||
        preset.defaultRerankModel
    ).trim();

    return {
        provider: rawProvider,
        displayName: preset.name,
        baseUrl,
        endpoint: preset.endpoint || '/rerank',
        apiKey,
        model
    };
}

function isTranscriptionEnabled() {
    return getTranscriptionConfig() !== null;
}

function isSummaryEnabled() {
    return getSummaryConfig() !== null;
}

function isEmbeddingEnabled() {
    return getEmbeddingConfig() !== null;
}

function isRerankEnabled() {
    return getRerankConfig() !== null;
}

module.exports = {
    PROVIDER_PRESETS,
    EMBEDDING_PRESETS,
    RERANK_PRESETS,
    getTranscriptionConfig,
    getSummaryConfig,
    getEmbeddingConfig,
    getRerankConfig,
    isTranscriptionEnabled,
    isSummaryEnabled,
    isEmbeddingEnabled,
    isRerankEnabled
};
