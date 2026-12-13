const db = require('../db/database');
const { getSummaryConfig, getEmbeddingConfig, getRerankConfig } = require('./aiProvider');
const { cosineSimilarity, embedTexts, rerankDocuments, getOrCreateChunkVectors, hashText } = require('./embeddings');

const STOPWORDS = new Set([
    // English
    'a', 'an', 'the', 'and', 'or', 'but', 'if', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by',
    'from', 'up', 'about', 'into', 'over', 'after', 'is', 'am', 'are', 'was', 'were', 'be', 'been',
    'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can',
    'could', 'may', 'might', 'must', 'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why',
    'how', 'that', 'this', 'these', 'those', 'it', 'its', 'they', 'them', 'their', 'we', 'us', 'our',
    'you', 'your', 'i', 'me', 'my', 'he', 'him', 'his', 'she', 'her', 'there', 'here', 'then', 'than',
    'so', 'very', 'just', 'not', 'no', 'yes', 'any', 'some', 'all', 'more', 'most', 'other', 'tell',
    'explain', 'give', 'say', 'said', 'talk', 'talked', 'mention', 'mentioned', 'please',
    // Portuguese
    'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das', 'em', 'no',
    'na', 'nos', 'nas', 'por', 'pelo', 'pela', 'para', 'com', 'sem', 'sob', 'sobre', 'entre', 'ate',
    'que', 'qual', 'quais', 'quem', 'quando', 'onde', 'como', 'porque', 'porquê', 'e', 'ou', 'mas',
    'se', 'foi', 'foram', 'era', 'eram', 'ser', 'estar', 'esta', 'estao', 'este', 'esta', 'isso',
    'isto', 'aquele', 'aquela', 'ele', 'ela', 'eles', 'elas', 'nos', 'vos', 'voce', 'voces', 'meu',
    'minha', 'seu', 'sua', 'disse', 'falar', 'falou', 'falaram', 'dizer', 'me', 'te', 'mais', 'muito',
    // Spanish
    'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'del', 'al', 'en', 'con', 'sin', 'sobre',
    'por', 'para', 'que', 'cual', 'cuales', 'quien', 'quienes', 'cuando', 'donde', 'como', 'porque',
    'fue', 'fueron', 'son', 'esta', 'estan', 'este', 'esto', 'eso', 'dijo', 'hablo', 'hablaron'
]);

const REFUSAL_SENTINEL = '[[NO_GROUNDED_ANSWER]]';
const MAX_CONTEXT_CHARS = 38000;
const MAX_FULL_CONTEXT_CHUNKS = 260;
const LLM_TIMEOUT_MS = 25000;

function normalizeText(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function tokenize(str) {
    return normalizeText(str)
        .replace(/[^a-z0-9_]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(tok => tok.length >= 2 && !STOPWORDS.has(tok));
}

function formatTs(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function parseTimestampStr(str) {
    const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return 0;
    if (m[3] !== undefined) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    return Number(m[1]) * 60 + Number(m[2]);
}

function detectLanguage(question, fallback = 'en') {
    const q = normalizeText(question);
    if (/\b(quais|qual|decisoes|gravac|gravado|chamada|resumo|falaram|disse|topicos|marcadores|sobre o que|quem falou|na call|combinaram|respondeu|sentimentos?|emocoes|emocao|humor|tarefas?|acoes|duvidas|questoes|duracao|pausas?)\b/.test(q)) {
        return 'pt';
    }
    if (/\b(cuales|grabacion|llamada|resumen|hablaron|dijo|temas|decisiones|marcadores|quien hablo|acordaron|sentimientos?|emociones|tareas?|duracion)\b/.test(q)) {
        return 'es';
    }
    return fallback || 'en';
}

function getRefusalMessage(reason, lang = 'en') {
    const copy = {
        en: {
            empty: 'I can only answer questions based on recorded calls in this server, and there are no recorded calls indexed yet.',
            ungrounded: 'I can only answer questions based on recorded calls in this server. I could not find any information about that in the recorded call transcripts, bookmarks, or summaries.'
        },
        pt: {
            empty: 'Só posso responder a perguntas com base nos áudios gravados neste servidor, e ainda não existem gravações indexadas.',
            ungrounded: 'Só posso responder a perguntas com base nos áudios gravados neste servidor. Não encontrei nenhuma informação sobre isso nas transcrições, bookmarks ou resumos das gravações.'
        },
        es: {
            empty: 'Solo puedo responder preguntas basadas en los audios grabados en este servidor, y todavía no hay grabaciones indexadas.',
            ungrounded: 'Solo puedo responder preguntas basadas en los audios grabados en este servidor. No encontré ninguna información sobre eso en las transcripciones, marcadores o resúmenes.'
        }
    };
    const pack = copy[lang] || copy.en;
    return reason === 'empty' ? pack.empty : pack.ungrounded;
}

/**
 * Detect explicit meta-intents asking about the recorded calls themselves
 * (e.g. "summarize the calls", "what decisions were made", "who spoke").
 */
function detectCallMetaIntent(question) {
    const q = normalizeText(question);
    if (/\b(sentiment|sentiments|emotion|emotions|tone|tones|mood|feeling|feelings|vibe|sentimento|sentimentos|emocao|emocoes|tom|humor|clima|sentimiento|emociones)\b/.test(q)) {
        return 'emotions';
    }
    if (/\b(action items?|next steps?|tasks?|todo|to-do|acoes|acao|tarefas?|proximos passos|pendencias|tareas?)\b/.test(q)) {
        return 'actions';
    }
    if (/\b(open questions?|unresolved|pending questions?|questoes em aberto|duvidas|perguntas em aberto|preguntas abiertas)\b/.test(q)) {
        return 'questions';
    }
    if (/\b(duration|how long|wpm|pace|pauses?|word count|stats|statistics|duracao|quanto tempo|pausas?|palavras|estatisticas|duracion)\b/.test(q)) {
        return 'stats';
    }
    if (/\b(decision|decisions|decided|decisao|decisoes|decidiram|decidio|decisiones|acordaram|aprovado|approved)\b/.test(q)) {
        return 'decisions';
    }
    if (/\b(bookmark|bookmarks|marker|markers|marcad|pinned|salvos|guardados|timestamps?)\b/.test(q)) {
        return 'bookmarks';
    }
    if (/\b(topic|topics|topico|topicos|assunto|assuntos|tema|temas|agenda)\b/.test(q)) {
        return 'topics';
    }
    if (/\b(who spoke|speakers?|participants?|participantes|quem falou|quem participou|quien hablo)\b/.test(q)) {
        return 'speakers';
    }
    if (/\b(summar|resum|overview|what happened|what was discussed|o que foi falado|o que falaram|que se hablo|latest call|ultima call|ultima gravacao|all calls|todas as calls|recordings?|gravacoes|grabaciones)\b/.test(q)) {
        return 'overview';
    }
    return null;
}

/**
 * Detect obvious out-of-scope general assistant prompts (math, code generation,
 * weather, general trivia, jokes) that must NEVER be answered unless directly
 * grounded in a call transcript.
 */
function looksLikeOffTopicPrompt(question) {
    const q = normalizeText(question);
    return /\b(write code|python script|javascript function|html page|weather in|capital of|capital de|capital da|tell me a joke|conta uma piada|recipe for|receita de|translate to|traduz|solve \d|calculate|quanto e \d|who won the world cup|president of|presidente d[oae]|bitcoin price|stock price)\b/.test(q);
}

/**
 * Combine recent user turns from conversation history into the retrieval query
 * when the current turn looks like a conversational follow-up ("and what did she say about it?").
 */
function buildRetrievalQuery(question, history = []) {
    const clean = String(question || '').trim();
    if (!Array.isArray(history) || history.length === 0) return clean;
    if (looksLikeOffTopicPrompt(clean)) return clean;

    const qNorm = normalizeText(clean);
    const qTokens = tokenize(clean);
    const hasFollowUpCue = /\b(it|that|this|they|them|he|she|more|details?|elaborate|why|when|isso|disso|nisso|ele|ela|eles|elas|sobre isso|mais detalhes|como assim|por que|porque|quando|eso|esto|ellos|ellas)\b/.test(qNorm);

    if (!hasFollowUpCue && qTokens.length >= 5) return clean;

    const recentUserTurns = history
        .filter(h => h?.role === 'user' && typeof h.content === 'string' && h.content.trim())
        .slice(-2)
        .map(h => h.content.trim().slice(0, 220));

    if (recentUserTurns.length === 0) return clean;
    return `${recentUserTurns.join(' | ')} | ${clean}`;
}

function formatChunkLine(c, idx) {
    return `[${idx + 1}] Call: "${c.recordingTitle}" (#${c.channelName}) | Type: ${c.kind} | Time: ${c.timestampStr} | Speaker: ${c.speaker}\n${c.text}`;
}

function buildEvidenceChunks(recordings) {
    const chunks = [];

    for (const rec of recordings) {
        const base = {
            recordingId: rec.id,
            recordingTitle: rec.title || 'Voice Call',
            channelName: rec.channel_name || 'Voice',
            recordedAt: Number(rec.recorded_at) || 0
        };

        const pushItem = (item) => {
            item.chunkKey = `${item.recordingId}:${item.kind}:${item.timestampSec}:${hashText(item.text)}`;
            chunks.push(item);
        };

        // 1. Transcript segments (highest fidelity to recorded audio)
        const segments = Array.isArray(rec.segments) ? rec.segments : [];
        for (const seg of segments) {
            const text = String(seg.text || '').trim();
            if (!text) continue;
            const start = Math.max(0, Number(seg.start) || 0);
            const speaker = String(seg.speaker || 'Speaker').trim();
            pushItem({
                ...base,
                kind: 'transcript',
                speaker,
                timestampSec: start,
                timestampStr: formatTs(start),
                text,
                searchText: normalizeText(`${speaker} ${text} ${rec.title || ''}`),
                tokens: new Set(tokenize(`${speaker} ${text} ${rec.title || ''}`))
            });
        }

        // 2. Bookmarks & notes
        const markers = Array.isArray(rec.markers) ? rec.markers : [];
        for (const m of markers) {
            const label = String(m.label || '').trim();
            const note = String(m.note || '').trim();
            const combined = note ? `${label} — ${note}` : label;
            if (!combined) continue;
            const sec = Math.max(0, Number(m.timestamp_sec) || 0);
            pushItem({
                ...base,
                kind: 'bookmark',
                speaker: m.marked_by || 'Bookmark',
                timestampSec: sec,
                timestampStr: m.timestamp_str || formatTs(sec),
                text: combined,
                searchText: normalizeText(`bookmark ${label} ${note} ${m.marked_by || ''} ${rec.title || ''}`),
                tokens: new Set(tokenize(`${label} ${note} ${m.marked_by || ''} ${rec.title || ''}`))
            });
        }

        // 3. Decisions
        const analysis = rec.analysis || {};
        for (const d of analysis.decisions || []) {
            if (!d?.decision) continue;
            const text = `${d.decision}${d.context ? ` (${d.context})` : ''}${d.owner ? ` [Owner: ${d.owner}]` : ''}`;
            const sec = parseTimestampStr(d.timestamp);
            pushItem({
                ...base,
                kind: 'decision',
                speaker: d.owner || 'Team',
                timestampSec: sec,
                timestampStr: d.timestamp || formatTs(sec),
                text,
                searchText: normalizeText(`decision ${d.decision} ${d.context || ''} ${d.owner || ''} ${rec.title || ''}`),
                tokens: new Set(tokenize(`${d.decision} ${d.context || ''} ${d.owner || ''} ${rec.title || ''}`))
            });
        }

        // 4. Topics
        for (const tp of analysis.topics || []) {
            if (!tp?.name) continue;
            const text = `${tp.name}${tp.summary ? `: ${tp.summary}` : ''}`;
            const sec = parseTimestampStr((tp.timeRange || '').split('-')[0]);
            pushItem({
                ...base,
                kind: 'topic',
                speaker: tp.tag || 'Topic',
                timestampSec: sec,
                timestampStr: tp.timeRange || formatTs(sec),
                text,
                searchText: normalizeText(`topic ${tp.name} ${tp.summary || ''} ${tp.tag || ''} ${rec.title || ''}`),
                tokens: new Set(tokenize(`${tp.name} ${tp.summary || ''} ${tp.tag || ''} ${rec.title || ''}`))
            });
        }

        // 5. Recording overview
        if (rec.overview) {
            pushItem({
                ...base,
                kind: 'overview',
                speaker: 'Summary',
                timestampSec: 0,
                timestampStr: '00:00',
                text: rec.overview,
                searchText: normalizeText(`${rec.title || ''} ${rec.overview}`),
                tokens: new Set(tokenize(`${rec.title || ''} ${rec.overview}`))
            });
        }

        // 6. Speaker insights & speaking metrics (talk time, share, turns, WPM, tone, role)
        for (const p of rec.participants || []) {
            const pacePart = p.wpm ? `, ${p.wpm} wpm` : '';
            const turnsPart = p.turns ? `, ${p.turns} turns` : '';
            const tonePart = p.tone ? `, tone: ${p.tone}` : '';
            const summaryText = `${p.display_name} spoke for ${formatTs(p.talk_sec)} (${p.share_pct}% share${turnsPart}${pacePart}${p.role ? `, role: ${p.role}` : ''}${tonePart})${p.summary ? `: ${p.summary}` : ''}`;
            pushItem({
                ...base,
                kind: 'speaker',
                speaker: p.display_name,
                timestampSec: 0,
                timestampStr: '00:00',
                text: summaryText,
                searchText: normalizeText(`speaker participant stats pace wpm tone ${p.display_name} ${p.role || ''} ${p.tone || ''} ${p.summary || ''} ${rec.title || ''}`),
                tokens: new Set(tokenize(`speaker ${p.display_name} ${p.role || ''} ${p.tone || ''} ${p.summary || ''} ${rec.title || ''}`))
            });
        }

        // 7. Emotions, sentiment score, breakdown, per-speaker tones & key emotional moments
        const emo = analysis.emotions || {};
        const overallTone = emo.overallTone || rec.overall_tone;
        const sentScore = emo.sentimentScore ?? rec.sentiment_score;
        const bPos = emo.breakdown?.positive ?? rec.sentiment_positive;
        const bNeu = emo.breakdown?.neutral ?? rec.sentiment_neutral;
        const bCon = emo.breakdown?.concerned ?? rec.sentiment_concerned;
        if (overallTone || sentScore !== undefined) {
            const emoText = `Overall tone: ${overallTone || 'Neutral'} | Sentiment score: ${sentScore ?? 50}/100 (Positive ${bPos ?? 0}%, Neutral ${bNeu ?? 0}%, Concerned ${bCon ?? 0}%).`;
            pushItem({
                ...base,
                kind: 'emotion',
                speaker: 'Sentiment Analysis',
                timestampSec: 0,
                timestampStr: '00:00',
                text: emoText,
                searchText: normalizeText(`emotion emotions sentiment tone mood feeling humor sentimento emocoes ${overallTone || ''} ${emoText} ${rec.title || ''}`),
                tokens: new Set(tokenize(`emotion sentiment tone mood feeling positive neutral concerned ${overallTone || ''} ${rec.title || ''}`))
            });
        }
        for (const st of emo.speakerTones || []) {
            if (!st?.speaker) continue;
            const stText = `${st.speaker}'s emotional tone was ${st.tone || 'Neutral'}${st.note ? ` — ${st.note}` : ''}`;
            pushItem({
                ...base,
                kind: 'emotion',
                speaker: st.speaker,
                timestampSec: 0,
                timestampStr: '00:00',
                text: stText,
                searchText: normalizeText(`emotion sentiment speaker tone ${st.speaker} ${st.tone || ''} ${st.note || ''} ${rec.title || ''}`),
                tokens: new Set(tokenize(`emotion sentiment tone ${st.speaker} ${st.tone || ''} ${st.note || ''} ${rec.title || ''}`))
            });
        }
        for (const km of emo.keyMoments || []) {
            if (!km?.description) continue;
            const sec = parseTimestampStr(km.timestamp);
            const kmText = `Key emotional moment (${km.emotion || 'Highlight'}): ${km.description}`;
            pushItem({
                ...base,
                kind: 'emotion',
                speaker: km.emotion || 'Moment',
                timestampSec: sec,
                timestampStr: km.timestamp || formatTs(sec),
                text: kmText,
                searchText: normalizeText(`emotion sentiment key moment ${km.emotion || ''} ${km.description} ${rec.title || ''}`),
                tokens: new Set(tokenize(`emotion sentiment moment ${km.emotion || ''} ${km.description} ${rec.title || ''}`))
            });
        }

        // 8. Action items
        for (const ai of analysis.actionItems || []) {
            if (!ai?.task) continue;
            const text = `${ai.task}${ai.owner ? ` [Owner: ${ai.owner}]` : ''}${ai.priority ? ` [Priority: ${ai.priority}]` : ''}`;
            pushItem({
                ...base,
                kind: 'action',
                speaker: ai.owner || 'Unassigned',
                timestampSec: 0,
                timestampStr: '00:00',
                text,
                searchText: normalizeText(`action item task next step ${ai.task} ${ai.owner || ''} ${ai.priority || ''} ${rec.title || ''}`),
                tokens: new Set(tokenize(`action task ${ai.task} ${ai.owner || ''} ${ai.priority || ''} ${rec.title || ''}`))
            });
        }

        // 9. Open questions
        for (const oq of analysis.openQuestions || []) {
            const qText = String(oq || '').trim();
            if (!qText) continue;
            pushItem({
                ...base,
                kind: 'question',
                speaker: 'Open Question',
                timestampSec: 0,
                timestampStr: '00:00',
                text: qText,
                searchText: normalizeText(`open question unresolved pending ${qText} ${rec.title || ''}`),
                tokens: new Set(tokenize(`question unresolved ${qText} ${rec.title || ''}`))
            });
        }

        // 10. Call metadata & stats (duration, words, pauses, mode, date)
        const recordedIso = rec.recorded_at ? new Date(Number(rec.recorded_at)).toISOString().slice(0, 16).replace('T', ' ') : '';
        const statsText = `Call stats for "${rec.title || 'Voice Call'}" in #${rec.channel_name || 'voice'}: duration ${rec.duration_str || formatTs(rec.duration_sec)}, ${rec.participant_count || (rec.participants || []).length} participant(s), ${rec.word_count || 0} words spoken, ${rec.pause_count || 0} pause(s), mode: ${rec.mode || 'auto'}${recordedIso ? `, recorded at ${recordedIso} UTC` : ''}.`;
        pushItem({
            ...base,
            kind: 'stats',
            speaker: 'Call Metadata',
            timestampSec: 0,
            timestampStr: '00:00',
            text: statsText,
            searchText: normalizeText(`stats duration words pauses channel mode date ${statsText}`),
            tokens: new Set(tokenize(`stats duration words pauses mode ${rec.title || ''} ${rec.channel_name || ''}`))
        });
    }

    return chunks;
}

function scoreChunks(chunks, question, metaIntent) {
    const qNorm = normalizeText(question);
    const qTokens = tokenize(question);

    // Build bigrams for phrase boosting
    const bigrams = [];
    for (let i = 0; i < qTokens.length - 1; i++) {
        bigrams.push(`${qTokens[i]} ${qTokens[i + 1]}`);
    }

    const scored = [];
    for (const chunk of chunks) {
        let score = 0;
        let matchedTokens = 0;

        for (const qt of qTokens) {
            if (chunk.tokens.has(qt)) {
                score += 2.2;
                matchedTokens += 1;
            } else if (qt.length >= 4) {
                for (const ct of chunk.tokens) {
                    if (ct.startsWith(qt) || qt.startsWith(ct)) {
                        score += 1.25;
                        matchedTokens += 1;
                        break;
                    }
                }
            }
        }

        // Exact phrase / bigram bonus
        for (const bg of bigrams) {
            if (chunk.searchText.includes(bg)) score += 2.5;
        }
        if (qNorm.length >= 6 && chunk.searchText.includes(qNorm)) {
            score += 4.0;
        }

        // Speaker name explicitly mentioned in question
        if (chunk.speaker && chunk.speaker.length >= 3 && qNorm.includes(normalizeText(chunk.speaker))) {
            score += chunk.kind === 'transcript' ? 2.4 : 1.5;
            matchedTokens = Math.max(matchedTokens, 1);
        }

        // Slight priority to verbatim transcript audio segments & bookmarks
        if (score > 0) {
            if (chunk.kind === 'transcript') score += 0.6;
            else if (chunk.kind === 'decision' || chunk.kind === 'bookmark') score += 0.4;
        }

        // Meta-intent boost when user explicitly asks for emotions/actions/questions/stats/decisions/bookmarks/topics/overview/speakers
        if (metaIntent) {
            if (metaIntent === 'emotions' && chunk.kind === 'emotion') score += 4.0;
            else if (metaIntent === 'actions' && chunk.kind === 'action') score += 4.0;
            else if (metaIntent === 'questions' && chunk.kind === 'question') score += 4.0;
            else if (metaIntent === 'stats' && (chunk.kind === 'stats' || chunk.kind === 'speaker')) score += 3.8;
            else if (metaIntent === 'decisions' && chunk.kind === 'decision') score += 3.5;
            else if (metaIntent === 'bookmarks' && chunk.kind === 'bookmark') score += 3.5;
            else if (metaIntent === 'topics' && chunk.kind === 'topic') score += 3.5;
            else if (metaIntent === 'speakers' && chunk.kind === 'speaker') score += 3.5;
            else if (metaIntent === 'overview' && (chunk.kind === 'overview' || chunk.kind === 'decision' || chunk.kind === 'topic' || chunk.kind === 'emotion')) {
                score += chunk.kind === 'overview' ? 3.5 : 2.0;
            }
        }

        if (score > 0) {
            scored.push({ chunk, score, matchedTokens });
        }
    }

    scored.sort((a, b) => b.score - a.score || b.chunk.recordedAt - a.chunk.recordedAt);
    return { scored, qTokens };
}

/**
 * Select the optimal set of evidence chunks for LLM synthesis within MAX_CONTEXT_CHARS:
 * - Full-context mode when scoped to a single call or corpus fits cleanly in budget.
 * - Hybrid Semantic (Voyage AI / OpenAI / Gemini / Ollama embeddings) + Lexical RRF
 *   + optional Voyage AI Rerank when searching across many long calls.
 */
async function selectLlmContext({ chunks, lexicalScored, retrievalQuery, recordingId }) {
    const estimatedTotalChars = chunks.reduce((acc, c) => acc + c.text.length + 95, 0);

    // 1. Full-context path: send the full call(s) when within budget (zero missed details!)
    if (chunks.length <= MAX_FULL_CONTEXT_CHUNKS && estimatedTotalChars <= MAX_CONTEXT_CHARS) {
        const ordered = [...chunks].sort((a, b) =>
            (b.recordedAt - a.recordedAt) || (a.timestampSec - b.timestampSec)
        );
        return {
            selected: ordered,
            retrievalLabel: recordingId ? 'full-call context' : 'full-context'
        };
    }

    // 2. Large corpus path: Hybrid Semantic + Lexical RRF + optional Voyage AI Rerank
    let candidates = lexicalScored.map(e => e.chunk);
    const usedModes = [];
    const embCfg = getEmbeddingConfig();
    const rerankCfg = getRerankConfig();

    if (embCfg) {
        try {
            const [chunkVecs, queryVecs] = await Promise.all([
                getOrCreateChunkVectors(chunks, db, { config: embCfg }),
                embedTexts([retrievalQuery], { inputType: 'query', config: embCfg })
            ]);
            const qVec = queryVecs?.[0];
            if (chunkVecs && Array.isArray(qVec) && qVec.length > 0) {
                const semanticRanked = chunks
                    .map(chunk => ({
                        chunk,
                        sim: cosineSimilarity(qVec, chunkVecs.get(chunk.chunkKey))
                    }))
                    .filter(item => item.sim > 0.05)
                    .sort((a, b) => b.sim - a.sim);

                // Reciprocal Rank Fusion (semantic weighted 1.4x + lexical weighted 1.0x)
                const rrf = new Map();
                const addRrf = (chunk, weight, rank) => {
                    const prev = rrf.get(chunk.chunkKey) || { chunk, score: 0 };
                    prev.score += weight / (60 + rank + 1);
                    rrf.set(chunk.chunkKey, prev);
                };
                semanticRanked.slice(0, 80).forEach((item, rank) => addRrf(item.chunk, 1.4, rank));
                lexicalScored.slice(0, 60).forEach((item, rank) => addRrf(item.chunk, 1.0, rank));

                candidates = [...rrf.values()]
                    .sort((a, b) => b.score - a.score)
                    .map(v => v.chunk);
                usedModes.push(`${embCfg.displayName} embeddings`);
            }
        } catch (err) {
            console.warn('[CallQA] Embedding retrieval skipped, continuing with lexical/rerank:', err.message);
        }
    }

    // Ensure enough candidate diversity before optional reranking
    if (candidates.length < 40) {
        const seenCand = new Set(candidates.map(c => c.chunkKey));
        for (const kind of ['overview', 'decision', 'bookmark', 'topic', 'transcript', 'speaker']) {
            for (const c of chunks) {
                if (c.kind === kind && !seenCand.has(c.chunkKey)) {
                    seenCand.add(c.chunkKey);
                    candidates.push(c);
                }
                if (candidates.length >= 48) break;
            }
            if (candidates.length >= 48) break;
        }
    }

    if (rerankCfg && candidates.length > 6) {
        try {
            const pool = candidates.slice(0, 48);
            const docs = pool.map(c =>
                `Call: ${c.recordingTitle} | ${c.kind} | ${c.speaker} [${c.timestampStr}]: ${c.text}`
            );
            const reranked = await rerankDocuments(retrievalQuery, docs, { topK: 34, config: rerankCfg });
            if (Array.isArray(reranked) && reranked.length > 0) {
                candidates = reranked.map(r => pool[r.index]).filter(Boolean);
                usedModes.push(`${rerankCfg.displayName} rerank`);
            }
        } catch (err) {
            console.warn('[CallQA] Voyage rerank skipped:', err.message);
        }
    }

    // Pack selected excerpts within MAX_CONTEXT_CHARS budget
    const selected = [];
    const seen = new Set();
    let usedChars = 0;

    const pushBudget = (c) => {
        if (!c || seen.has(c.chunkKey)) return false;
        const size = c.text.length + 95;
        if (usedChars + size > MAX_CONTEXT_CHARS && selected.length >= 12) return false;
        seen.add(c.chunkKey);
        selected.push(c);
        usedChars += size;
        return true;
    };

    for (const c of candidates) {
        if (!pushBudget(c)) break;
        if (selected.length >= 42) break;
    }

    // Supplement with overviews/emotions/decisions/actions/bookmarks if budget remains
    for (const kind of ['overview', 'emotion', 'decision', 'action', 'bookmark', 'topic', 'stats']) {
        for (const c of chunks) {
            if (c.kind === kind) pushBudget(c);
            if (selected.length >= 64 || usedChars >= MAX_CONTEXT_CHARS) break;
        }
        if (selected.length >= 64 || usedChars >= MAX_CONTEXT_CHARS) break;
    }

    return {
        selected,
        retrievalLabel: usedModes.length > 0 ? usedModes.join(' + ') : 'hybrid RAG'
    };
}

function buildExtractiveAnswer(selectedChunks, metaIntent, lang) {
    if (selectedChunks.length === 0) {
        return getRefusalMessage('ungrounded', lang);
    }

    const intro = {
        en: {
            emotions: 'Here is the tone, sentiment, and emotional breakdown from the recorded calls:',
            actions: 'Here are the action items captured from the recorded calls:',
            questions: 'Here are the open questions raised in the recorded calls:',
            stats: 'Here are the duration, speaking pace, and call metrics:',
            decisions: 'Based on the recorded calls, here are the decisions captured:',
            bookmarks: 'Here are the relevant bookmarks saved from the recorded calls:',
            topics: 'Here are the topics discussed in the recorded calls:',
            speakers: 'Here is who spoke in the recorded calls:',
            overview: 'Here is what was discussed in the recorded calls:',
            default: 'Based strictly on the recorded call transcripts:'
        },
        pt: {
            emotions: 'Aqui está a análise de sentimentos, tom e momentos emocionais das chamadas gravadas:',
            actions: 'Estas são as ações e próximos passos registados nas chamadas gravadas:',
            questions: 'Estas são as questões em aberto levantadas nas chamadas gravadas:',
            stats: 'Aqui estão as métricas, duração e ritmo de fala das chamadas gravadas:',
            decisions: 'Com base nas chamadas gravadas, estas foram as decisões registadas:',
            bookmarks: 'Aqui estão os bookmarks relevantes das chamadas gravadas:',
            topics: 'Estes foram os tópicos discutidos nas chamadas gravadas:',
            speakers: 'Estes foram os participantes que falaram nas chamadas gravadas:',
            overview: 'Resumo baseado nas chamadas gravadas:',
            default: 'Com base apenas nas transcrições das chamadas gravadas:'
        },
        es: {
            emotions: 'Aquí está el análisis de sentimientos, tono y momentos clave de las llamadas grabadas:',
            actions: 'Estas son las acciones registradas en las llamadas grabadas:',
            questions: 'Estas son las preguntas abiertas de las llamadas grabadas:',
            stats: 'Aquí están las métricas, duración y ritmo de las llamadas grabadas:',
            decisions: 'Según las llamadas grabadas, estas fueron las decisiones registradas:',
            bookmarks: 'Estos son los marcadores relevantes de las llamadas grabadas:',
            topics: 'Estos fueron los temas tratados en las llamadas grabadas:',
            speakers: 'Estos fueron los participantes que hablaron en las llamadas grabadas:',
            overview: 'Resumen basado en las llamadas grabadas:',
            default: 'Basado únicamente en las transcripciones de las llamadas grabadas:'
        }
    };

    const header = (intro[lang] || intro.en)[metaIntent || 'default'];
    const bullets = selectedChunks.slice(0, 6).map(c => {
        const prefix = c.kind === 'transcript'
            ? `**${c.speaker}** (${c.recordingTitle} · \`${c.timestampStr}\`): "${c.text}"`
            : `**${c.recordingTitle}** (\`${c.timestampStr}\`): ${c.text}`;
        return `- ${prefix}`;
    });

    return `${header}\n\n${bullets.join('\n')}`;
}

async function synthesizeWithLlm(config, question, evidenceChunks, history = []) {
    const contextBlock = evidenceChunks.map((c, idx) => formatChunkLine(c, idx)).join('\n\n');

    const systemPrompt = `You are Discord Calls AI Agent. You operate in STRICT CLOSED-BOOK MODE.

ABSOLUTE RULES:
1. You MUST answer ONLY using the recorded call data provided below (verbatim transcripts, sentiment/emotions, key emotional moments, speaker metrics/pace, topics, decisions, action items, open questions, bookmarks/notes, and call metadata). You may understand paraphrases, synonyms, comparisons across calls, and cross-language queries (PT/EN/ES) as long as every fact is genuinely grounded in the provided excerpts.
2. NEVER use outside world knowledge, general trivia, coding assistance, math, weather, opinions, or assumptions not explicitly supported by the excerpts.
3. If the provided recorded call data does NOT contain the answer to the user's question, return strictly:
   {"answered": false, "answer": "", "citedIds": []}
4. When the data DOES contain the answer, return strictly valid JSON (no markdown fences):
   {"answered": true, "answer": "Concise, helpful answer in the same language as the user's question, citing speakers, metrics, and [MM:SS] timestamps when relevant.", "citedIds": [1, 2]}
5. citedIds must contain ONLY the integer excerpt numbers [N] from RECORDED CALL DATA that directly support your answer.

RECORDED CALL DATA:
${contextBlock}`;

    const messages = [{ role: 'system', content: systemPrompt }];
    if (Array.isArray(history)) {
        for (const h of history.slice(-8)) {
            if ((h?.role === 'user' || h?.role === 'assistant') && typeof h.content === 'string' && h.content.trim()) {
                messages.push({ role: h.role, content: h.content.trim().slice(0, 900) });
            }
        }
    }
    messages.push({ role: 'user', content: question });

    const headers = { 'Content-Type': 'application/json' };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    if (config.provider === 'openrouter') {
        headers['HTTP-Referer'] = 'https://github.com/Rodaviva29/discord-calls';
        headers['X-Title'] = 'Discord Calls Bot';
    }

    const res = await fetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            model: config.model,
            temperature: 0.1,
            max_tokens: 1000,
            messages
        }),
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS)
    });

    if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`${config.displayName} API ${res.status}: ${body.slice(0, 180)}`);
    }

    const data = await res.json();
    const raw = (data.choices?.[0]?.message?.content || '').trim();
    if (!raw || raw.includes(REFUSAL_SENTINEL)) {
        return { answered: false, answer: '', citedIds: [] };
    }

    // Parse structured JSON response from LLM
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first !== -1 && last > first) {
        try {
            const parsed = JSON.parse(cleaned.slice(first, last + 1));
            return {
                answered: Boolean(parsed.answered) && Boolean(String(parsed.answer || '').trim()),
                answer: String(parsed.answer || '').trim(),
                citedIds: Array.isArray(parsed.citedIds) ? parsed.citedIds.map(Number).filter(n => Number.isInteger(n) && n >= 1) : []
            };
        } catch {}
    }

    return { answered: true, answer: raw, citedIds: [] };
}

/**
 * Answer a user question strictly from stored call recordings.
 * Never answers anything that is not grounded in the recorded calls.
 */
async function answerFromRecordings({
    guildIds = null,
    guildId = null,
    recordingId = null,
    question = '',
    history = [],
    language = null
} = {}) {
    const cleanQuestion = String(question || '').trim().slice(0, 800);
    const lang = detectLanguage(cleanQuestion, language || 'en');

    if (!cleanQuestion) {
        return {
            answered: false,
            groundedOnlyRefusal: true,
            answer: getRefusalMessage('ungrounded', lang),
            citations: [],
            recordingsSearched: 0,
            provider: 'strict-guardrail'
        };
    }

    // Load full recordings strictly within the caller's permitted guild(s)
    const recordings = [];
    if (recordingId) {
        const rec = await db.getRecordingById(recordingId);
        if (rec && (!guildId || rec.guild_id === guildId) && (!Array.isArray(guildIds) || guildIds.includes(rec.guild_id))) {
            recordings.push(rec);
        }
    } else {
        const listed = await db.listRecordings({ guildIds, guildId, limit: 40, offset: 0 });
        for (const item of listed.items || []) {
            const full = await db.getRecordingById(item.id);
            if (full) recordings.push(full);
        }
    }

    if (recordings.length === 0) {
        return {
            answered: false,
            groundedOnlyRefusal: true,
            answer: getRefusalMessage('empty', lang),
            citations: [],
            recordingsSearched: 0,
            provider: 'strict-guardrail'
        };
    }

    const chunks = buildEvidenceChunks(recordings);
    const retrievalQuery = buildRetrievalQuery(cleanQuestion, history);
    const metaIntent = detectCallMetaIntent(cleanQuestion) || detectCallMetaIntent(retrievalQuery);
    const offTopic = looksLikeOffTopicPrompt(cleanQuestion);
    const { scored, qTokens } = scoreChunks(chunks, retrievalQuery, offTopic ? null : metaIntent);
    const best = scored[0] || null;
    const aiCfg = getSummaryConfig();

    const toCitation = (c) => ({
        recordingId: c.recordingId,
        recordingTitle: c.recordingTitle,
        channelName: c.channelName,
        timestampSec: c.timestampSec,
        timestampStr: c.timestampStr,
        speaker: c.speaker,
        kind: c.kind,
        quote: c.text.length > 180 ? `${c.text.slice(0, 177)}...` : c.text
    });

    // When a real LLM provider IS configured: use dynamic full-context or Hybrid Semantic + Voyage Rerank RAG
    if (aiCfg) {
        if (offTopic && (!best || best.matchedTokens < 2 || best.score < 4.5)) {
            return {
                answered: false,
                groundedOnlyRefusal: true,
                answer: getRefusalMessage('ungrounded', lang),
                citations: [],
                recordingsSearched: recordings.length,
                provider: `${aiCfg.displayName} (strict-guardrail)`
            };
        }

        const { selected: llmContext, retrievalLabel } = await selectLlmContext({
            chunks,
            lexicalScored: scored,
            retrievalQuery,
            recordingId
        });

        try {
            const llmRes = await synthesizeWithLlm(aiCfg, cleanQuestion, llmContext, history);
            if (!llmRes.answered || !llmRes.answer) {
                return {
                    answered: false,
                    groundedOnlyRefusal: true,
                    answer: getRefusalMessage('ungrounded', lang),
                    citations: [],
                    recordingsSearched: recordings.length,
                    provider: `${aiCfg.displayName} (strict-guardrail)`
                };
            }
            const citedChunks = llmRes.citedIds.length > 0
                ? llmRes.citedIds.map(i => llmContext[i - 1]).filter(Boolean)
                : llmContext.slice(0, 5);
            return {
                answered: true,
                groundedOnlyRefusal: false,
                answer: llmRes.answer,
                citations: citedChunks.slice(0, 6).map(toCitation),
                recordingsSearched: recordings.length,
                provider: `${aiCfg.displayName} (${aiCfg.model}) · ${retrievalLabel}`
            };
        } catch (err) {
            console.warn('[CallQA] LLM synthesis failed, falling back to extractive grounded mode:', err.message);
        }
    }

    // Fallback when no AI provider key is configured: strict extractive lexical search (zero hallucination)
    const hasGroundedMatch = Boolean(
        best && (
            offTopic
                ? (best.matchedTokens >= 2 && best.score >= 4.5)
                : metaIntent
                    ? best.score >= 2.0
                    : (best.matchedTokens >= 1 && best.score >= 1.8 && qTokens.length > 0)
        )
    );

    if (!hasGroundedMatch) {
        return {
            answered: false,
            groundedOnlyRefusal: true,
            answer: getRefusalMessage('ungrounded', lang),
            citations: [],
            recordingsSearched: recordings.length,
            provider: 'strict-guardrail'
        };
    }

    const selected = [];
    const seen = new Set();
    for (const entry of scored) {
        if (seen.has(entry.chunk.chunkKey)) continue;
        seen.add(entry.chunk.chunkKey);
        selected.push(entry.chunk);
        if (selected.length >= 14) break;
    }

    return {
        answered: true,
        groundedOnlyRefusal: false,
        answer: buildExtractiveAnswer(selected, metaIntent, lang),
        citations: selected.slice(0, 6).map(toCitation),
        recordingsSearched: recordings.length,
        provider: 'Archive search fallback (no AI key)'
    };
}

module.exports = {
    answerFromRecordings,
    buildRetrievalQuery,
    REFUSAL_SENTINEL
};
