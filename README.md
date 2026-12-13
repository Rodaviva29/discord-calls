<div align="center">

![Discord Calls Banner](./assets/banner.png)

**Dynamic voice channels, multi-bot simultaneous call recording, closed-book AI Agent, semantic RAG & reranking, interactive Web Control Panel, FFmpeg clip editor, cross-call Knowledge Graph, and Developer REST API for Discord.**

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?logo=discord&logoColor=white)](https://discord.js.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![AI Providers](https://img.shields.io/badge/AI-Groq%20%7C%20OpenAI%20%7C%20Gemini%20%7C%20Voyage%20%7C%20Ollama-111111)](#ai-embeddings--reranking-providers)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./docker-compose.yml)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](./LICENSE)

</div>

---

## Features

### Personal Voice Offices (Join-to-Create)
- **Multiple Office Triggers** — Configure one or more trigger channels per server, each with an optional custom naming template (e.g. `Meeting - {username}` or `[P] {username}'s Office`).
- **Interactive Control Panel (`/panel`)** — Clean, restrained embed with buttons and modals to rename, set member limits, lock/unlock, hide/unhide, allow/revoke access, kick members, transfer ownership, or claim abandoned offices.
- **Full Slash Command Parity (`/voice-office`)** — Every control is also available via slash commands (`limit`, `name`, `toggle`, `access`, `kick`, `transfer`, `claim`, `info`).
- **Auto-Cleanup & Recovery** — Empty offices are deleted after a configurable delay, and orphan channels are cleanly handled on startup.

### Auto-Scaling Skeleton Channels
- **Dynamic Scaling & Custom Numbering** — Mark any voice channel as a template (`Lobby #1`). Whenever all channels in the group are occupied, the bot automatically creates `#2`, `#3`, and so on (inheriting bitrate, user limit, and permissions) using configurable formats (`{baseName} #{number}`, `{baseName} {number:02}`, `{baseName} {roman}`, etc.).
- **Automatic Pruning & Renumbering** — Excess empty channels are cleaned up while keeping at least one available room open.

### Call Recording, Multi-Bot Orchestration & Audio Transcription
- **Multi-Bot Simultaneous Recording Fleet** — Overcome Discord's 1-voice-channel-per-bot limit by registering worker bots (tokens encrypted at rest with AES-256-GCM in PostgreSQL) and dispatching simultaneous recordings across multiple voice channels in the same server from one unified panel.
- **Automatic & On-Demand Recording** — Record a configured voice channel automatically on join (`/record setup`), or start an ad-hoc session on any voice channel with `/record start` or from the Web Panel.
- **Pause, Resume & Live Bookmarks** — Seamlessly pause/resume (`/pause`, `/resume`, Context Menu) without drift, and bookmark important moments live (`/mark [label]`, Context Menu, or Web Panel) with notes and dashboard pinning.
- **Message Context Menu: `Transcribe Audio`** — Right-click any Discord voice message or uploaded audio attachment (`.ogg`, `.mp3`, `.wav`, `.m4a`, `.flac`, `.webm`, `.opus`) to convert via FFmpeg, transcribe with the configured AI provider, and automatically log the event in Audit Logs.
- **Speaker-Aware Transcripts (Diarization)** — Each active speaker is captured on an isolated PCM track and transcribed with timestamps to produce chronological `[MM:SS] Speaker: ...` transcripts.
- **Self-Contained HTML Reports (`call-report.html`)** — Offline-ready monochrome executive report with KPI overview, speaking share & activity graphs, drag-scrubbing Speaker Timeline, Speaker Insights, Topics, Decisions, Action Items, Emotions/Sentiment, and searchable transcript.
- **Configurable Recording Storage (`catbox`, `s3`, `s3-local`, `discord`, `local`, `both`)** — Zero-dependency S3-compatible uploader (AWS S3, Cloudflare R2, MinIO, Backblaze B2, DigitalOcean Spaces) with custom CDN URLs or automatic SigV4 presigned links.

### Grounded AI Agent (`/ask` & Multi-Session Web Chat)
- **Strict Closed-Book Call Q&A** — Answers questions strictly from your recorded calls — covering verbatim transcripts, emotions & sentiment scores, speaker tones, key moments, speaking pace (WPM), topics, decisions, action items, open questions, bookmarks, and call metadata — and refuses off-topic prompts automatically.
- **Dynamic Full-Context + Hybrid Semantic RAG** — Automatically sends complete call context when within budget (~38k chars), or switches to Hybrid Semantic + Lexical **Reciprocal Rank Fusion (RRF)** with PostgreSQL-cached embeddings (`recording_embeddings`, no `pgvector` extension required) and optional semantic **Reranking** across large call archives.
- **Follow-Up Aware & Multi-Language (`EN`, `PT`, `ES`)** — Understands cross-language queries and inherits topic context across conversational follow-ups, with clickable speaker + `[MM:SS]` citations that jump straight to the exact moment in the recording.
- **Zero-AI Graceful Fallback** — Every non-AI feature works 100% offline, and when no AI key is set, the AI Agent falls back to strict extractive archive search with zero hallucinations.

### Web Control Panel
- **PostgreSQL Persistence (`pg`)** — Stores per-guild settings, recordings, transcripts, speaker metrics, bookmarks, chat sessions, worker bots, API keys, embedding cache, audit events, and auth sessions (auto-initializing schema and migrating legacy `src/config/guilds/*.json` files on startup). Includes `postgres:16-alpine` in `docker-compose.yml`.
- **Better Auth via Discord OAuth2 + Per-Server RBAC** — Clean Discord OAuth2 sign-in with automatic per-server permission checks (**Administrator** or **Manage Server**, plus optional `WEB_PANEL_ADMIN_IDS` super-admins).
- **Modern Graphite Web Control Panel (`http://localhost:3000`)**:
  - **Overview & Analytics** — 14d/30d call & dynamic channel activity graphs, sentiment trends, saved bookmarks, system health, and live controls.
  - **Recordings Explorer & Detail View** — Multi-select filters (Speakers, Modes, Tones, Date, Keyword search), HTTP Range MP3 streaming, real Web Audio PCM waveform Speaker Timeline, full transcript search, and one-click HTML/Markdown export.
  - **Recording Editor & AI Clip Suggestions** — Pro real-audio waveform trimmer with draggable handles, **Suggest clips** (AI + offline smart highlights from decisions, bookmarks & key moments), and multi-range FFmpeg MP3 / Markdown / HTML / JSON / TXT export.
  - **Cross-Call Knowledge Graph** — Interactive pan/drag/zoom graph linking Calls, Speakers, Topics, Decisions, and Bookmarks, with a **multi-call filter** (inspect 1 individual call, 2 calls, or any subset) and automatic lexical + semantic topic clustering (preserving merged aliases).
  - **Bookmarks & Notes Hub** — Filter by call or pinned status, edit notes inline, and jump straight to the exact timestamp.
  - **Live Voice & Multi-Bot Fleet** — Dedicated tabs for simultaneous multi-bot recordings + live bookmarks, Personal Offices (`Lock/Unlock`, `Hide/Visible`, modal `Rename`, modal `Limit`, `Delete`), and Skeleton Rooms.
  - **Audit Logs & Rate Limits** — Real-time anti-abuse pressure bars, temporary blacklist management, and filterable audit trail (`recording_*`, `audio_transcribed`, `audio_transcribe_failed`, `call_qa_asked`, `office_*`, `config_*`, `rate_limit_hit`).
  - **Developer REST API (`/api/v1/*`)** — Generate scoped database API keys (`dc_live_...`), inspect the live OpenAPI 3.1.0 spec at `/api/v1/openapi.json`, and query recordings, bookmarks, analytics, knowledge graphs, logs, fleet status, or `/api/v1/ask` externally.
  - **Polished UX** — Live **EN / PT** Dashboard language switch, **System / Light / Dark** themes, **Command K** (`Ctrl+K`), stacked swipe-to-dismiss toasters, smooth overlay & tab transitions, and custom dropdowns/modals.

---

## Quick Start

### Prerequisites
- [Node.js](https://nodejs.org/) **v20+** (v22 recommended)
- PostgreSQL 14+ (or Docker Compose with bundled `postgres:16-alpine`)
- A Discord Bot Token from the [Discord Developer Portal](https://discord.com/developers/applications)
  - Enable **Server Members Intent** (`GuildMembers`) under **Bot → Privileged Gateway Intents**
  - For Web Panel sign-in, add `${BETTER_AUTH_URL}/api/auth/callback/discord` under **OAuth2 → Redirects**
- *(Optional)* API key(s) for AI transcription, summaries, embeddings, and reranking

### Option 1 — Run Locally

```bash
git clone -b feat/web-panel-db https://github.com/Rodaviva29/discord-calls.git
cd discord-calls

npm install
cp .env.example .env
# Edit .env with your DISCORD_TOKEN, DATABASE_URL, Discord OAuth2, and optional AI keys

npm start
```

For development with auto-reload:

```bash
npm run dev
```

### Option 2 — Docker Compose

```bash
cp .env.example .env
# Edit .env with your credentials

docker compose up -d --build
```

Recordings, PostgreSQL data, and legacy guild configs are persisted in Docker volumes (`pg_data`, `recordings`, and `guilds`).

---

## AI, Embeddings & Reranking Providers

Discord Calls uses a completely open, provider-agnostic AI layer powered by Node's native `fetch` — zero vendor lock-in. Mix and match any providers for transcription, analysis/AI Agent, embeddings, and reranking.

### Transcription & LLM Analysis / AI Agent
| Provider | Env Key | Transcription | Summary & AI Agent | Default Models |
| :--- | :--- | :---: | :---: | :--- |
| **Groq** | `GROQ_API_KEY` | Yes | Yes | `whisper-large-v3-turbo` / `llama-3.3-70b-versatile` |
| **OpenAI** | `OPENAI_API_KEY` | Yes | Yes | `whisper-1` / `gpt-4o-mini` |
| **Google Gemini** | `GEMINI_API_KEY` | Yes | Yes | `gemini-2.5-flash` |
| **OpenRouter** | `OPENROUTER_API_KEY` | Pair with above | Yes | `google/gemini-2.5-flash` |
| **Ollama (Local)** | `OLLAMA_BASE_URL` | Pair with above | Yes | `llama3.2` |
| **Custom OpenAI-Compatible** | `AI_BASE_URL` + `AI_API_KEY` | Optional | Yes | Configurable via `AI_MODEL` |

### Semantic RAG Embeddings & Reranking (Optional)
| Provider | Env Key | Embeddings | Reranker | Default Models |
| :--- | :--- | :---: | :---: | :--- |
| **Voyage AI** | `VOYAGE_API_KEY` | Yes | Yes | `voyage-3.5-lite` / `rerank-2-lite` |
| **Cohere** | `COHERE_API_KEY` | Yes | Yes | `embed-multilingual-v3.0` / `rerank-v3.5` |
| **Jina AI** | `JINA_API_KEY` | Yes | Yes | `jina-embeddings-v3` / `jina-reranker-v2-base-multilingual` |
| **OpenAI** | `OPENAI_API_KEY` | Yes | — | `text-embedding-3-small` |
| **Google Gemini** | `GEMINI_API_KEY` | Yes | — | `gemini-embedding-001` |
| **Ollama (Local)** | `OLLAMA_BASE_URL` + `OLLAMA_EMBEDDING_MODEL` | Yes | — | `nomic-embed-text` |
| **Custom / Self-Hosted** | `EMBEDDING_BASE_URL` / `RERANK_BASE_URL` | Yes | Yes | Configurable (TEI, vLLM, BGE, etc.) |

**Example — Mix & Match (Groq Whisper + Gemini LLM + Voyage AI RAG & Rerank):**

```env
TRANSCRIPTION_PROVIDER=groq
GROQ_API_KEY=gsk_...

SUMMARY_PROVIDER=gemini
GEMINI_API_KEY=AIza...

VOYAGE_API_KEY=pa-...
```

---

## Commands & Context Menus

### Setup & Administration
| Command | Description |
| :--- | :--- |
| `/voice-setup channel <channel> [mode] [name-format]` | Add or remove a **Skeleton Template** or **Office Trigger** (supports multiple triggers with custom `{username}` name formats). |
| `/voice-setup list` | Display configured office triggers, skeleton templates, auto-recording target, storage mode, and server language. |
| `/voice-setup language <locale>` | Set the server language (`en`, `pt`, `es`). |
| `/voice-setup purge` | Remove stale entries referencing deleted channels. |
| `/voice-stats` | View real-time active offices, templates, rate limits, uptime, and ping. |

### Personal Voice Offices
| Command | Description |
| :--- | :--- |
| `/panel` | Open the interactive Voice Office control panel (Rename, Limit, Lock/Unlock, Hide/Unhide, Access, Kick, Transfer, Claim, Refresh). |
| `/voice-office limit <value>` | Set the member limit (`0` = unlimited, max `99`). |
| `/voice-office name <name>` | Rename your office (10-minute Discord rename cooldown). |
| `/voice-office toggle <type>` | Toggle **Join Access (Connect)** or **Visibility (View Channel)**. |
| `/voice-office access <target>` | Grant or revoke access for a specific member or role (with live autocomplete). |
| `/voice-office kick <member>` | Disconnect a member from your office. |
| `/voice-office transfer <member>` | Transfer office ownership to another member in the channel. |
| `/voice-office claim` | Claim ownership of an office whose owner has left. |
| `/voice-office info` | View current office settings and explicit permission overrides. |

### Call Recording, AI Agent & Context Menus
| Command / Menu | Description |
| :--- | :--- |
| `/record setup <channel> <log>` | Configure automatic recording for a voice channel and select a text channel or thread as the archive destination. |
| `/record start [channel] [log]` | Start an on-demand recording in your current (or specified) voice channel. |
| `/record stop` | Stop the active recording and generate the report immediately. |
| `/record storage <mode> [folder]` | Configure recording storage (`catbox`, `s3`, `s3-local`, `discord`, `local`, `both`) and optional subfolder/prefix. |
| `/record disable` | Disable automatic recording (on-demand `/record start` remains available). |
| `/record status` | Show current recording status (`Recording` / `Paused` / `Idle`), mode, storage, bookmarks, and participants. |
| `/pause` / `/resume` | Pause or resume the active recording seamlessly without disconnecting. |
| `/mark [label]` | Bookmark the current recording timestamp with an optional note. |
| `/ask <question> [recording]` | Ask the closed-book **AI Agent** questions strictly grounded in recorded call transcripts, sentiments, decisions, actions, and bookmarks. |
| **Right-Click Message → Apps → Transcribe Audio** | Transcribe any Discord voice message or audio file attachment directly in chat (logged in Audit Logs). |
| **Right-Click User → Apps → Pause / Resume Recording** | Toggle pause/resume directly from the Discord context menu. |
| **Right-Click User → Apps → Mark Timestamp** | Open a quick modal to bookmark the current timestamp. |
| **Right-Click Message → Apps → Mark Timestamp** | Bookmark the current timestamp using the message text as the note. |

---

## Environment Variables

| Variable | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `DISCORD_TOKEN` | Yes | — | Discord bot token |
| `GUILD_MODE` | No | `single` | Command registration scope: `single`, `multi`, or `global` |
| `GUILD_ID` | Conditional | — | Server ID (or comma-separated IDs for `multi`). Required for `single` and `multi` |
| `CLIENT_ID` | No | Auto | Discord Application ID (auto-detected if omitted) |
| `DEFAULT_LANGUAGE` | No | `en` | Default locale (`en`, `pt`, `es`) |
| `RECORDINGS_DIR` | No | `./recordings` | Base directory where recordings and local reports are saved |
| `KEEP_RECORDINGS` | No | `false` | Always preserve local MP3, HTML report, and Markdown notes on disk |
| `AI_PROVIDER` | No | Auto | Default AI provider (`groq`, `openai`, `gemini`, `openrouter`, `ollama`, `custom`) |
| `TRANSCRIPTION_PROVIDER`, `TRANSCRIPTION_LANGUAGE` | No | Auto | Override transcription provider / ISO-639-1 language hint |
| `SUMMARY_PROVIDER`, `SUMMARY_LANGUAGE` | No | Auto | Override LLM provider / output language for analysis & AI Agent |
| `VOYAGE_API_KEY`, `COHERE_API_KEY`, `JINA_API_KEY` | No | — | Optional semantic RAG embedding & reranker provider keys |
| `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`, `EMBEDDING_BASE_URL` | No | Auto | Override embedding provider (`voyage`, `cohere`, `jina`, `openai`, `gemini`, `ollama`, `custom`) |
| `RERANK_PROVIDER`, `RERANK_MODEL`, `RERANK_BASE_URL` | No | Auto | Override reranker provider (`voyage`, `cohere`, `jina`, `custom`) |
| `CATBOX_API_KEY` | No | — | Catbox userhash for uploads (files `<= 8 MB` fall back to Discord attachments) |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | No | — | Credentials for S3-compatible storage (AWS S3, Cloudflare R2, MinIO, Backblaze B2, Spaces) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_PUBLIC_URL` | No | `auto` | Custom S3 endpoint, region, and optional public CDN URL (defaults to SigV4 presigned URLs) |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string (auto-configured when using `docker-compose.yml`) |
| `BETTER_AUTH_URL` | Yes (Web) | `http://localhost:3000` | Public base URL of the Web Panel (`${BETTER_AUTH_URL}/api/auth/callback/discord` in Discord OAuth2) |
| `BETTER_AUTH_SECRET` | Yes (Web) | Auto | 32+ char random secret for Better Auth session signing & worker bot token encryption |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Yes (Web) | — | Discord OAuth2 credentials from Discord Developer Portal |
| `WEB_PANEL_ADMIN_IDS` | No | — | Optional comma-separated Discord User IDs granted Super Admin access across all servers |
| `WEB_PANEL_PORT` | No | `3000` | Port for the built-in Web Control Panel |
| `ATTACH_HTML_REPORT` | No | `true` | Set to `false` to disable standalone `.html` attachments in Discord when using the Web Panel |

See [`.env.example`](./.env.example) for the complete list of provider keys and custom endpoint variables.

---

## Required Bot Permissions

- **Manage Channels** — create, rename, position, and delete dynamic voice channels
- **Move Members** — move users into their office and support kick actions
- **View Channels**, **Connect**, **Speak** — join voice channels for recording
- **Send Messages**, **Create Public Threads**, **Send Messages in Threads**, **Attach Files**, **Embed Links** — post recordings, transcripts, `call-report.html`, and `meeting-notes.md`

---

## Troubleshooting Duplicate Commands

If commands appear twice in Discord, commands are registered in both **global** and **guild** scopes simultaneously. Clear the unused scope and restart:

```bash
npm run clear-commands global      # Clear global commands
npm run clear-commands guild       # Clear commands for guilds in GUILD_ID
npm run clear-commands all         # Clear both scopes
```

---

## Project Structure

```text
discord-calls/
├── assets/
│   ├── banner.png                     # README banner
│   └── discord-calls-ascii-transparent.gif # Transparent animated ASCII wave & wordmark loop
├── scripts/
│   ├── check.js                       # Full syntax, locale, AI/RAG, DB, API & integration test suite
│   └── clear-commands.js              # Clear global/guild slash commands
├── src/
│   ├── commands/
│   │   ├── ask.js                     # /ask closed-book AI Agent command
│   │   ├── contextMarkMessage.js      # Message Context Menu: Mark Timestamp
│   │   ├── contextMarkUser.js         # User Context Menu: Mark Timestamp
│   │   ├── contextPauseResume.js      # User Context Menu: Pause / Resume Recording
│   │   ├── contextTranscribeAudio.js  # Message Context Menu: Transcribe Audio
│   │   ├── mark.js                    # /mark
│   │   ├── panel.js                   # /panel interactive voice office UI
│   │   ├── pause.js                   # /pause (toggles pause/resume)
│   │   ├── record.js                  # /record (setup, start, stop, storage, disable, status)
│   │   ├── resume.js                  # /resume
│   │   ├── setup.js                   # /voice-setup (channel, list, language, purge)
│   │   ├── stats.js                   # /voice-stats
│   │   └── voicepanel.js              # /voice-office (limit, name, toggle, access, kick, transfer, claim, info)
│   ├── config/
│   │   └── bot.js                     # Rate limits, naming defaults, and embed colors
│   ├── db/
│   │   └── database.js                # PostgreSQL schema, recordings, bookmarks, embeddings, fleet, keys & logs
│   ├── events/
│   │   ├── clientReady.js             # Startup init, orphan recovery, retry restoration & fleet boot
│   │   ├── interactionCreate.js       # Slash commands, context menus, modals, panel routing
│   │   └── voiceStateUpdate.js        # Dynamic channel & auto/on-demand recording hooks
│   ├── handlers/
│   │   ├── commandHandler.js          # Type-aware command loader & scope sync
│   │   ├── eventHandler.js            # Event loader
│   │   └── panelHandler.js            # Interactive button, modal, and select menu logic
│   ├── locales/
│   │   ├── en.json                    # English strings
│   │   ├── pt.json                    # Portuguese strings
│   │   └── es.json                    # Spanish strings
│   ├── managers/
│   │   ├── ChannelManager.js          # Multi-office & skeleton channel lifecycle with custom numbering
│   │   ├── MultiBotOrchestrator.js    # Multi-bot worker fleet for simultaneous multi-room recording
│   │   └── VoiceRecorder.js           # Multi-track recorder, pause/resume, markers, storage & AI pipeline
│   ├── utils/
│   │   ├── aiProvider.js              # Open AI, embedding & reranker provider config
│   │   ├── callQa.js                  # Closed-book AI Agent (full-context + Hybrid RRF RAG + reranking)
│   │   ├── catboxUpload.js            # Catbox upload wrapper
│   │   ├── clipSuggester.js           # AI & smart heuristic highlight clip suggester
│   │   ├── DataStore.js               # Legacy JSON persistence helper
│   │   ├── embeddings.js              # Zero-dependency embeddings & rerank client (Voyage, Cohere, Jina, etc.)
│   │   ├── embeds.js                  # Embed helpers
│   │   ├── i18n.js                    # Multi-language resolver
│   │   ├── knowledgeCluster.js        # Lexical + semantic Knowledge Graph topic clustering
│   │   ├── officeHelpers.js           # Shared office permission & ownership operations
│   │   ├── RateLimiter.js             # Per-guild rate limiting & temporary blacklist
│   │   ├── recordingStorage.js        # Configurable recordings path & traversal protection
│   │   ├── reportGenerator.js         # Self-contained modern HTML Call Intelligence Report generator
│   │   ├── s3Upload.js                # Zero-dependency S3/R2/MinIO SigV4 uploader & presigned URLs
│   │   ├── summarizer.js              # Multi-provider structured call analysis & Markdown formatter
│   │   └── transcriber.js             # Multi-provider speaker-aware transcription & chunking
│   ├── web/
│   │   ├── api.js                     # Control Panel & Developer REST API (/api/*, /api/v1/*, OpenAPI)
│   │   ├── auth.js                    # Better Auth Discord OAuth2 & per-guild RBAC
│   │   ├── server.js                  # HTTP server & static asset delivery
│   │   └── public/                    # Graphite Web Control Panel SPA (HTML, CSS, UI kit, i18n, app)
│   └── index.js                       # Entry point & graceful shutdown
├── .github/workflows/ci.yml           # Automated checks & Docker build verification
├── CONTRIBUTING.md
├── Dockerfile
├── docker-compose.yml
└── package.json
```

---

## Contributing

Contributions are welcome! See [`CONTRIBUTING.md`](./CONTRIBUTING.md) for guidelines on adding new languages, AI providers, or features.

## License

Distributed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. Anyone hosting a modified version as a network service must release their full source code under the same license. See [`LICENSE`](./LICENSE) for details.

<div align="center">

<img src="./assets/discord-calls-ascii-transparent.gif" alt="Discord Calls ASCII Animation" width="100%" />

</div>
