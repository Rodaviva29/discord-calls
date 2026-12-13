const { getSummaryConfig } = require('./aiProvider');

const LANGUAGE_LABELS = {
    en: 'English',
    pt: 'Portuguese',
    es: 'Spanish'
};

function buildStructuredPrompt(languageCode) {
    const targetLang = LANGUAGE_LABELS[languageCode] || languageCode || 'English';

    return `You are an executive call analyst. Analyze the transcript and return ONLY a valid JSON object (no markdown fences, no commentary outside JSON) written in ${targetLang}.

Use this exact JSON schema every time:
{
  "title": "Short descriptive title for the call (max 8 words)",
  "overview": "2-3 concise sentences summarizing the goal and outcome of the call.",
  "topics": [
    {
      "name": "Topic title",
      "timeRange": "MM:SS - MM:SS (or empty string if unavailable)",
      "summary": "1-2 concise sentences summarizing what was discussed",
      "tag": "Strategy | Technical | Operations | Planning | General"
    }
  ],
  "decisions": [
    {
      "decision": "Concrete decision made",
      "owner": "Person responsible or 'Team'",
      "context": "Brief rationale or detail",
      "timestamp": "MM:SS (or empty string)"
    }
  ],
  "actionItems": [
    {
      "task": "Actionable next step",
      "owner": "Person responsible or 'Unassigned'",
      "priority": "High | Medium | Low"
    }
  ],
  "openQuestions": ["Unresolved question or pending item"],
  "speakerInsights": [
    {
      "speaker": "Exact speaker display name from transcript",
      "role": "Short role label (e.g. Facilitator, Contributor, Technical Lead)",
      "summary": "1-2 sentences describing their key contributions and focus"
    }
  ],
  "emotions": {
    "overallTone": "Constructive | Collaborative | Focused | Energetic | Tense | Casual | Neutral",
    "sentimentScore": 75,
    "breakdown": {
      "positive": 55,
      "neutral": 35,
      "concerned": 10
    },
    "speakerTones": [
      {
        "speaker": "Exact speaker display name",
        "tone": "Calm | Enthusiastic | Analytical | Concerned | Collaborative | Neutral",
        "note": "Brief note on their tone during the call"
      }
    ],
    "keyMoments": [
      {
        "timestamp": "MM:SS",
        "emotion": "Agreement | Excitement | Concern | Debate | Clarity",
        "description": "Short description of the moment"
      }
    ]
  }
}

Rules:
- Return strict valid JSON only.
- breakdown values (positive + neutral + concerned) must sum to 100.
- sentimentScore must be an integer from 0 to 100.
- Never invent facts or speakers not present in the transcript.
- Use empty arrays [] for sections with no items (e.g. if no decisions were made).
- Incorporate any bookmarked timestamps if provided in the context.`;
}

function emptyAnalysis() {
    return {
        title: 'Voice Call Report',
        overview: '',
        topics: [],
        decisions: [],
        actionItems: [],
        openQuestions: [],
        speakerInsights: [],
        emotions: {
            overallTone: 'Neutral',
            sentimentScore: 50,
            breakdown: { positive: 34, neutral: 56, concerned: 10 },
            speakerTones: [],
            keyMoments: []
        }
    };
}

/**
 * Safely extract and normalize JSON from LLM output.
 */
function parseAnalysisJson(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;

    let cleaned = rawText.trim();
    // Strip markdown code fences if present
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();

    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace <= firstBrace) return null;

    try {
        const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
        const base = emptyAnalysis();

        const breakdown = parsed.emotions?.breakdown || base.emotions.breakdown;
        const pos = Math.max(0, Number(breakdown.positive) || 0);
        const neu = Math.max(0, Number(breakdown.neutral) || 0);
        const con = Math.max(0, Number(breakdown.concerned) || 0);
        const sum = pos + neu + con || 100;

        return {
            title: String(parsed.title || base.title).slice(0, 120),
            overview: String(parsed.overview || '').trim(),
            topics: Array.isArray(parsed.topics) ? parsed.topics : [],
            decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
            actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
            openQuestions: Array.isArray(parsed.openQuestions) ? parsed.openQuestions : [],
            speakerInsights: Array.isArray(parsed.speakerInsights) ? parsed.speakerInsights : [],
            emotions: {
                overallTone: String(parsed.emotions?.overallTone || base.emotions.overallTone),
                sentimentScore: Math.min(100, Math.max(0, Math.round(Number(parsed.emotions?.sentimentScore) || 50))),
                breakdown: {
                    positive: Math.round((pos / sum) * 100),
                    neutral: Math.round((neu / sum) * 100),
                    concerned: Math.max(0, 100 - Math.round((pos / sum) * 100) - Math.round((neu / sum) * 100))
                },
                speakerTones: Array.isArray(parsed.emotions?.speakerTones) ? parsed.emotions.speakerTones : [],
                keyMoments: Array.isArray(parsed.emotions?.keyMoments) ? parsed.emotions.keyMoments : []
            }
        };
    } catch {
        return null;
    }
}

/**
 * Convert structured analysis JSON into clean Markdown for Discord & meeting-notes.md.
 */
function formatAnalysisAsMarkdown(analysis) {
    const sections = [];

    if (analysis.overview) {
        sections.push(`## Overview\n${analysis.overview}`);
    }

    if (analysis.topics.length > 0) {
        const lines = analysis.topics.map(tp => {
            const range = tp.timeRange ? ` (${tp.timeRange})` : '';
            return `- **${tp.name}**${range} — ${tp.summary}`;
        });
        sections.push(`## Topics\n${lines.join('\n')}`);
    }

    if (analysis.decisions.length > 0) {
        const lines = analysis.decisions.map(d => {
            const owner = d.owner ? ` _(${d.owner})_` : '';
            const ctx = d.context ? ` — ${d.context}` : '';
            return `- **${d.decision}**${owner}${ctx}`;
        });
        sections.push(`## Decisions\n${lines.join('\n')}`);
    }

    if (analysis.actionItems.length > 0) {
        const lines = analysis.actionItems.map(a => {
            const owner = a.owner ? ` **${a.owner}**` : '';
            const prio = a.priority ? ` [${a.priority}]` : '';
            return `- ${a.task}${owner}${prio}`;
        });
        sections.push(`## Action Items\n${lines.join('\n')}`);
    }

    if (analysis.openQuestions.length > 0) {
        const lines = analysis.openQuestions.map(q => `- ${q}`);
        sections.push(`## Open Questions\n${lines.join('\n')}`);
    }

    if (analysis.emotions?.overallTone) {
        const b = analysis.emotions.breakdown;
        sections.push(
            `## Tone & Sentiment\n` +
            `Overall tone: **${analysis.emotions.overallTone}** (Score: ${analysis.emotions.sentimentScore}/100 — Positive ${b.positive}% / Neutral ${b.neutral}% / Concerned ${b.concerned}%)`
        );
    }

    return sections.join('\n\n') || analysis.overview || 'Summary generated.';
}

/**
 * Generate structured call analysis + formatted Markdown summary using the configured AI provider.
 */
async function generateCallAnalysis(
    transcription,
    { participantNames = [], durationStr = '', markers = [], locale = 'en' } = {}
) {
    const cfg = getSummaryConfig();
    if (!cfg) {
        throw new Error('No AI summary provider configured.');
    }

    const summaryLang = (process.env.SUMMARY_LANGUAGE || locale || 'en').trim().toLowerCase();
    const systemPrompt = buildStructuredPrompt(summaryLang);

    const contextLines = [];
    if (participantNames.length > 0) {
        contextLines.push(`Participants: ${participantNames.join(', ')}`);
    }
    if (durationStr) {
        contextLines.push(`Duration: ${durationStr}`);
    }
    if (markers.length > 0) {
        const markerLines = markers.map(m => `- [${m.timestampStr}] ${m.label} (marked by ${m.markedBy})`);
        contextLines.push(`Bookmarked Timestamps:\n${markerLines.join('\n')}`);
    }

    const header = contextLines.length > 0 ? `${contextLines.join('\n')}\n\n` : '';
    const userMessage = `${header}Transcript:\n\n${transcription}`;

    const MAX_CHARS = 80000;
    const truncated = userMessage.length > MAX_CHARS
        ? userMessage.slice(0, MAX_CHARS) + '\n\n[... transcript truncated due to length ...]'
        : userMessage;

    const headers = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    if (cfg.provider === 'openrouter') {
        headers['HTTP-Referer'] = 'https://github.com/Rodaviva29/discord-calls';
        headers['X-Title'] = 'Discord Calls';
    }

    const response = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            model: cfg.model,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: truncated }
            ],
            temperature: 0.25,
            max_tokens: 3000
        }),
        signal: AbortSignal.timeout(45000)
    });

    if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`${cfg.displayName} summary failed (${response.status}): ${body.slice(0, 200)}`);
    }

    const data = await response.json();
    const rawContent = data.choices?.[0]?.message?.content?.trim() || '';
    const parsed = parseAnalysisJson(rawContent);

    if (parsed) {
        return {
            analysis: parsed,
            summary: formatAnalysisAsMarkdown(parsed),
            providerName: cfg.displayName
        };
    }

    // Graceful fallback when a smaller/local model returns plain text instead of strict JSON
    const fallback = emptyAnalysis();
    fallback.overview = rawContent || 'Could not generate a summary.';
    return {
        analysis: fallback,
        summary: rawContent || 'Could not generate a summary.',
        providerName: cfg.displayName
    };
}

// Keep backwards-compatible alias
const generateSummary = generateCallAnalysis;

module.exports = {
    generateCallAnalysis,
    generateSummary,
    parseAnalysisJson,
    formatAnalysisAsMarkdown,
    emptyAnalysis
};
