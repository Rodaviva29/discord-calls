const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function collectJsFiles(dir, results = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) collectJsFiles(full, results);
        else if (entry.isFile() && entry.name.endsWith('.js')) results.push(full);
    }
    return results;
}

function flattenKeys(obj, prefix = '') {
    const keys = [];
    for (const [k, v] of Object.entries(obj)) {
        const next = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            keys.push(...flattenKeys(v, next));
        } else {
            keys.push(next);
        }
    }
    return keys.sort();
}

// 1. Syntax check every JS file
const jsFiles = collectJsFiles(ROOT);
for (const file of jsFiles) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
console.log(`Syntax check passed (${jsFiles.length} JS files).`);

// 2. Verify locale key parity across en, pt, es
const { SUPPORTED_LOCALES, locales, t } = require('../src/utils/i18n');
const baseKeys = flattenKeys(locales.en);
for (const code of SUPPORTED_LOCALES) {
    assert(locales[code], `Missing locale file: ${code}`);
    const keys = flattenKeys(locales[code]);
    const missing = baseKeys.filter(k => !keys.includes(k));
    const extra = keys.filter(k => !baseKeys.includes(k));
    assert.strictEqual(missing.length, 0, `Locale "${code}" missing keys: ${missing.join(', ')}`);
    assert.strictEqual(extra.length, 0, `Locale "${code}" has extra keys: ${extra.join(', ')}`);
}
assert.strictEqual(t('en', 'common.error'), 'Error');
assert.strictEqual(t('pt', 'common.error'), 'Erro');
assert.strictEqual(t('es', 'common.error'), 'Error');
console.log(`Locale parity check passed (${SUPPORTED_LOCALES.join(', ')}, ${baseKeys.length} keys each).`);

// 3. Verify speaker-aware segment merging
const { mergeSpeakerSegments, formatTimestamp } = require('../src/utils/transcriber');
assert.strictEqual(formatTimestamp(65), '01:05');
assert.strictEqual(formatTimestamp(3661), '1:01:01');
const merged = mergeSpeakerSegments([
    { speaker: 'Bob', start: 12, end: 15, text: 'Sounds good.' },
    { speaker: 'Alice', start: 2, end: 5, text: 'Hey everyone,' },
    { speaker: 'Alice', start: 6, end: 9, text: 'let us start.' }
]);
assert.strictEqual(merged, '[00:02] Alice: Hey everyone, let us start.\n[00:12] Bob: Sounds good.');
console.log('Speaker-aware transcript merge check passed.');

// 4. Verify AI provider resolution & mix-and-match
const { getTranscriptionConfig, getSummaryConfig } = require('../src/utils/aiProvider');
const savedEnv = { ...process.env };
try {
    for (const k of [
        'AI_PROVIDER', 'GROQ_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY',
        'OPENROUTER_API_KEY', 'OLLAMA_BASE_URL', 'TRANSCRIPTION_PROVIDER',
        'SUMMARY_PROVIDER', 'AI_BASE_URL', 'AI_API_KEY'
    ]) {
        delete process.env[k];
    }

    assert.strictEqual(getTranscriptionConfig(), null);
    assert.strictEqual(getSummaryConfig(), null);

    process.env.GROQ_API_KEY = 'test-groq-key';
    assert.strictEqual(getTranscriptionConfig().provider, 'groq');
    assert.strictEqual(getSummaryConfig().provider, 'groq');

    process.env.TRANSCRIPTION_PROVIDER = 'groq';
    process.env.SUMMARY_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    assert.strictEqual(getTranscriptionConfig().provider, 'groq');
    assert.strictEqual(getSummaryConfig().provider, 'gemini');
    assert.strictEqual(getSummaryConfig().model, 'gemini-2.5-flash');

    process.env.SUMMARY_PROVIDER = 'ollama';
    process.env.OLLAMA_BASE_URL = 'http://localhost:11434';
    assert.strictEqual(getSummaryConfig().provider, 'ollama');
    assert.strictEqual(getSummaryConfig().baseUrl, 'http://localhost:11434/v1');
} finally {
    process.env = savedEnv;
}
console.log('AI provider routing check passed.');

// 5. Verify storage folder sanitization & S3 SigV4 URL generation
const { sanitizeFolderName } = require('../src/utils/recordingStorage');
assert.strictEqual(sanitizeFolderName('staff-meetings'), 'staff-meetings');
assert.strictEqual(sanitizeFolderName('../../../etc/passwd'), path.join('etc', 'passwd'));
assert.strictEqual(sanitizeFolderName('   '), null);

const { buildS3Target, createPresignedGetUrl, resolveDownloadUrl } = require('../src/utils/s3Upload');
const mockS3Cfg = {
    bucket: 'my-bucket',
    accessKeyId: 'AKIAEXAMPLE',
    secretAccessKey: 'secret-example-key',
    region: 'auto',
    endpoint: 'https://account123.r2.cloudflarestorage.com',
    forcePathStyle: true,
    prefix: 'recordings',
    publicUrl: '',
    presignedExpirySec: 3600
};
const pathTarget = buildS3Target(mockS3Cfg, 'recordings/guild1/rec_1/recording.mp3');
assert.strictEqual(pathTarget.url, 'https://account123.r2.cloudflarestorage.com/my-bucket/recordings/guild1/rec_1/recording.mp3');
const vhTarget = buildS3Target({ ...mockS3Cfg, endpoint: 'https://s3.us-east-1.amazonaws.com', forcePathStyle: false }, 'recordings/test.mp3');
assert.strictEqual(vhTarget.url, 'https://my-bucket.s3.us-east-1.amazonaws.com/recordings/test.mp3');
const presigned = createPresignedGetUrl(mockS3Cfg, 'recordings/test.mp3', new Date('2026-01-01T00:00:00Z'));
assert(presigned.includes('X-Amz-Algorithm=AWS4-HMAC-SHA256') && presigned.includes('X-Amz-Signature='));
const cdnUrl = resolveDownloadUrl({ ...mockS3Cfg, publicUrl: 'https://cdn.example.com' }, 'recordings/test.mp3');
assert.strictEqual(cdnUrl, 'https://cdn.example.com/recordings/test.mp3');
console.log('Recording storage & S3 SigV4 checks passed.');

// 6. Verify structured AI JSON parser & HTML report generator sections
const { parseAnalysisJson } = require('../src/utils/summarizer');
const { generateHtmlReport } = require('../src/utils/reportGenerator');

const parsedAnalysis = parseAnalysisJson(JSON.stringify({
    title: 'Weekly Product Sync',
    overview: 'Aligned on the v2.1 launch milestones.',
    topics: [{ name: 'Launch Plan', timeRange: '00:00 - 01:30', summary: 'Reviewed release checklist.', tag: 'Planning' }],
    decisions: [{ decision: 'Ship on Friday', owner: 'Alice', context: 'All checks green', timestamp: '01:10' }],
    actionItems: [{ task: 'Publish Docker image', owner: 'Bob', priority: 'High' }],
    openQuestions: [],
    speakerInsights: [{ speaker: 'Alice', role: 'Facilitator', summary: 'Led agenda and release scope.' }],
    emotions: {
        overallTone: 'Collaborative',
        sentimentScore: 84,
        breakdown: { positive: 70, neutral: 25, concerned: 5 },
        speakerTones: [{ speaker: 'Alice', tone: 'Enthusiastic', note: 'Upbeat about launch' }],
        keyMoments: [{ timestamp: '01:10', emotion: 'Agreement', description: 'Team aligned on Friday launch' }]
    }
}));
assert(parsedAnalysis && parsedAnalysis.title === 'Weekly Product Sync');

const html = generateHtmlReport({
    analysis: parsedAnalysis,
    segments: [
        { speaker: 'Alice', start: 2, end: 25, text: 'Let us review the launch plan.' },
        { speaker: 'Bob', start: 26, end: 52, text: 'Everything is passing in CI.' }
    ],
    transcript: '[00:02] Alice: Let us review the launch plan.\n[00:26] Bob: Everything is passing in CI.',
    participantNames: ['Alice', 'Bob'],
    durationStr: '0h 01m 30s',
    durationSec: 90,
    channelName: 'General',
    guildName: 'Test Guild',
    markers: [{ timestampSec: 70, timestampStr: '01:10', label: 'Launch date locked', markedBy: 'Alice' }],
    pauseCount: 1,
    providerName: 'Groq'
});

for (const expectedSection of [
    'Graph — Speaking activity',
    'Speaker timeline',
    'Speaker insights',
    'Topics',
    'Decisions',
    'Emotions &amp; tone',
    'Bookmarked timestamps',
    'Launch date locked',
    'Weekly Product Sync',
    'ascii-footer',
    'audioScrubber',
    'trEmpty',
    'data-playhead'
]) {
    assert(html.includes(expectedSection), `HTML report missing section: ${expectedSection}`);
}
console.log('HTML call intelligence report check passed.');

// 7. Verify all slash & context menu commands load cleanly with zero key collisions
const { getCommandKey } = require('../src/handlers/commandHandler');
const commandsDir = path.join(ROOT, 'src', 'commands');
const cmdFiles = fs.readdirSync(commandsDir).filter(f => f.endsWith('.js'));
const cmdKeys = new Set();
for (const f of cmdFiles) {
    const cmd = require(path.join(commandsDir, f));
    assert(cmd.data && typeof cmd.execute === 'function', `Invalid command module: ${f}`);
    const json = cmd.data.toJSON();
    assert(json.name, `Command missing name: ${f}`);
    const key = getCommandKey(json.type, json.name);
    assert(!cmdKeys.has(key), `Duplicate command key: ${key}`);
    cmdKeys.add(key);
}
console.log(`All command & context-menu modules loaded cleanly (${cmdKeys.size} total).`);

console.log('\nALL CHECKS PASSED!');
