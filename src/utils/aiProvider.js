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
        defaultRerankModel: 'rerank-2-lite',
        supportsInputType: true,
        supportsRerank: true
    },
    openai: {
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        apiKeyEnv: 'OPENAI_API_KEY',
        defaultEmbeddingModel: 'text-embedding-3-small',
        supportsInputType: false,
        supportsRerank: false
    },
    gemini: {
        name: 'Google Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKeyEnv: 'GEMINI_API_KEY',
        defaultEmbeddingModel: 'gemini-embedding-001',
        supportsInputType: false,
        supportsRerank: false
    },
    ollama: {
        name: 'Ollama',
        baseUrl: 'http://localhost:11434/v1',
        apiKeyEnv: null,
        defaultEmbeddingModel: 'nomic-embed-text',
        supportsInputType: false,
        supportsRerank: false
    },
    custom: {
        name: 'Custom Embeddings',
        baseUrl: '',
        apiKeyEnv: 'EMBEDDING_API_KEY',
        defaultEmbeddingModel: 'text-embedding-3-small',
        supportsInputType: false,
        supportsRerank: false
    }
};

function detectDefaultEmbeddingProvider() {
    if (process.env.VOYAGE_API_KEY) return 'voyage';
    if (process.env.OPENAI_API_KEY) return 'openai';
    if (process.env.GEMINI_API_KEY) return 'gemini';
    if (process.env.OLLAMA_EMBEDDING_MODEL && process.env.OLLAMA_BASE_URL) return 'ollama';
    if (process.env.EMBEDDING_BASE_URL) return 'custom';
    return null;
}

/**
 * Resolve configuration for semantic vector embeddings (used by Ask calls RAG).
 * Priority: EMBEDDING_PROVIDER > auto-detected (Voyage AI > OpenAI > Gemini > Ollama > Custom).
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
        supportsInputType: Boolean(preset.supportsInputType)
    };
}

/**
 * Resolve configuration for semantic reranking (Voyage AI /v1/rerank).
 * Automatically enabled whenever VOYAGE_API_KEY is set unless VOYAGE_RERANK_ENABLED=false.
 */
function getRerankConfig() {
    if (String(process.env.VOYAGE_RERANK_ENABLED || '').toLowerCase() === 'false') return null;
    const apiKey = (process.env.VOYAGE_API_KEY || '').trim();
    if (!apiKey) return null;

    const preset = EMBEDDING_PRESETS.voyage;
    const baseUrl = (process.env.VOYAGE_BASE_URL || preset.baseUrl).replace(/\/+$/, '');
    const model = (process.env.VOYAGE_RERANK_MODEL || preset.defaultRerankModel).trim();

    return {
        provider: 'voyage',
        displayName: preset.name,
        baseUrl,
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

module.exports = {
    PROVIDER_PRESETS,
    EMBEDDING_PRESETS,
    getTranscriptionConfig,
    getSummaryConfig,
    getEmbeddingConfig,
    getRerankConfig,
    isTranscriptionEnabled,
    isSummaryEnabled,
    isEmbeddingEnabled
};
