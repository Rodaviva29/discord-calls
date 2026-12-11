<div align="center">

![Discord Calls Banner](./assets/banner.png)

**Dynamic voice channels, interactive control panel, multi-track call recording, pause/resume, timestamp bookmarks, interactive HTML call intelligence reports, and versatile AI summaries for Discord.**

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?logo=discord&logoColor=white)](https://discord.js.org/)
[![AI Providers](https://img.shields.io/badge/AI-Groq%20%7C%20OpenAI%20%7C%20Gemini%20%7C%20Ollama-111111)](#ai-providers)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker&logoColor=white)](./docker-compose.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

</div>

---

## Features

### Personal Voice Offices (Join-to-Create)
- **Multiple Office Triggers** — Configure one or more trigger channels per server, each with an optional custom naming template (e.g. `Meeting - {username}` or `[P] {username}'s Office`).
- **Interactive Control Panel (`/panel`)** — Clean, restrained embed with buttons and modals to rename, set member limits, lock/unlock, hide/unhide, allow/revoke access, kick members, transfer ownership, or claim abandoned offices.
- **Full Slash Command Parity (`/voice-office`)** — Every control is also available via slash commands (`limit`, `name`, `toggle`, `access`, `kick`, `transfer`, `claim`, `info`).
- **Auto-Cleanup & Recovery** — Empty offices are deleted after a configurable delay, and orphan channels are cleanly handled on startup.

### Auto-Scaling Skeleton Channels
- **Dynamic Scaling** — Mark any voice channel as a template (`Lobby #1`). Whenever all channels in the group are occupied, the bot automatically creates `#2`, `#3`, and so on (inheriting bitrate, user limit, and permissions).
- **Automatic Pruning & Renumbering** — Excess empty channels are cleaned up while keeping at least one available room open.

### Call Recording, Live Controls & HTML Call Intelligence Reports
- **Automatic & On-Demand Recording** — Record a configured voice channel automatically on join (`/record setup`), or start an ad-hoc session on any voice channel with `/record start` *(subject to Discord's limit of 1 active voice connection per server at a time)*.
- **Pause & Resume (`/pause`, `/resume`, Context Menu)** — Pause and resume an active recording without disconnecting or introducing audio drift. Available via slash commands and right-click User Context Menu.
- **Important Timestamp Bookmarks (`/mark`, Context Menu)** — Bookmark key moments live during a call via `/mark [label]` or by right-clicking any user or message (`Mark Timestamp`). Bookmarks appear in the AI summary, timeline graph, and final report.
- **Speaker-Aware Transcripts (Diarization)** — Each active speaker is captured on an isolated PCM track and transcribed with timestamps to produce chronological `[MM:SS] Speaker: ...` transcripts.
- **Consistent Modern HTML Report (`call-report.html`)** — Every finished recording generates a clean, self-contained, offline-ready HTML report (dark/light mode, print-friendly) with a consistent executive layout:
  - **KPI Overview** — Duration, participants, word count, active speech, bookmarks, and pauses
  - **Graphs** — Speaking share donut chart + speaking activity over time area graph with bookmark markers
  - **Speaker Timeline** — Multi-track visual timeline showing when each participant spoke
  - **Speaker Insights** — Per-speaker talk time, share %, turns, speaking pace (WPM), role, and AI contribution summary
  - **Topics, Decisions & Action Items** — Structured cards with owners, timestamps, and priorities
  - **Emotions & Call Tone** — Overall sentiment score, positive/neutral/concerned distribution bar, per-speaker tone breakdown, and key emotional moments
  - **Searchable Transcript** — Live keyword search and speaker filter pills
- **Configurable Recording Storage (`/record storage`, `RECORDINGS_DIR`, & S3/R2/MinIO)** — Choose per server between `catbox` upload, **S3-compatible object storage** (`s3` / `s3-local` — AWS S3, Cloudflare R2, MinIO, Backblaze B2, DigitalOcean Spaces with zero extra dependencies, custom CDN URLs, or automatic SigV4 presigned links for private buckets), `discord` native attachments (`<= 8 MB`), `local` disk storage, or `both` (upload + permanent local archive). Uploads MP3, `call-report.html`, and `meeting-notes.md` together cleanly.
- **Graceful Shutdown** — Handles `SIGINT`/`SIGTERM` cleanly to finalize active recordings before container restarts.

### PostgreSQL Database & Web Control Panel with Better Auth (`feat/web-panel-db`)
- **PostgreSQL Persistence (`pg`)** — Stores per-guild configurations, call recordings, speaker analytics, bookmarked timestamps, transcripts, voice telemetry, and auth sessions in PostgreSQL (auto-initializing tables and migrating any legacy `src/config/guilds/*.json` files on startup). Includes a ready-to-run `postgres:16-alpine` service in `docker-compose.yml`.
- **Better Auth via Discord OAuth2** — Sign in with your Discord account (`Continue with Discord`), powered by [Better Auth](https://www.better-auth.com/) backed by PostgreSQL:
  - Add `${BETTER_AUTH_URL}/api/auth/callback/discord` as a **Redirect URI** in your Discord Developer Portal → **OAuth2**.
  - **Per-Server RBAC** — Signed-in users automatically see and manage only the servers where they hold **Administrator** or **Manage Server** permissions (or all servers if listed in `WEB_PANEL_ADMIN_IDS`).
- **Web Control Panel (`http://localhost:3000`)** — Monochrome dashboard offering a full interactive alternative to standalone `.html` reports:
  - **Analytics & Graphs** — 14d/30d call & dynamic channel activity charts, sentiment trend across calls, and a cross-call Top Speakers leaderboard.
  - **Recordings Explorer & Call Intelligence View** — Full-text search across titles/topics/transcripts, HTTP Range MP3 streaming, drag-scrubbing Speaker Timeline, live bookmark editing, and one-click HTML/Markdown export.
  - **Live Voice Manager** — Start/pause/resume/mark/stop recordings and manage active Personal Offices (lock, hide, rename, limit, delete) directly from the browser.
  - **Live Server Settings** — Edit language, multiple office triggers, skeleton templates, storage mode, rate limits, cooldowns, and active blacklist without restarting the bot.
  - **Direct Discord Links** — Set `BETTER_AUTH_URL` (or `WEB_PANEL_URL`) so Discord posts link straight to each call in the Web Panel (and optionally set `ATTACH_HTML_REPORT=false`).

### Multi-Language & Scalable by Design
- **Built-in i18n (`en`, `pt`, `es`)** — Configure the bot's language per server using `/voice-setup language`, with automatic AI summary language matching.
- **Multi-Guild Architecture** — Isolated per-guild state, atomic JSON persistence (`src/config/guilds/<guildId>.json`), per-guild rate limiting, and `single` / `multi` / `global` command registration.

---

## Quick Start

### Prerequisites
- [Node.js](https://nodejs.org/) **v20+** (v22 recommended)
- A Discord Bot Token from the [Discord Developer Portal](https://discord.com/developers/applications)
  - Enable **Server Members Intent** (`GuildMembers`) under **Bot → Privileged Gateway Intents**
- *(Optional)* An API key for Groq, OpenAI, Google Gemini, OpenRouter, or a local Ollama instance for AI transcription and reports

### Option 1 — Run Locally

```bash
git clone https://github.com/Rodaviva29/discord-calls.git
cd discord-calls

npm install
cp .env.example .env
# Edit .env with your DISCORD_TOKEN and preferred settings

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

## AI Providers

Discord Calls uses a provider-agnostic AI layer powered by Node's native `fetch` — no vendor lock-in. Use a single provider or mix and match separate providers for transcription and analysis.

| Provider | Env Key | Transcription | Analysis & Summary | Default Models |
| :--- | :--- | :---: | :---: | :--- |
| **Groq** | `GROQ_API_KEY` | Yes | Yes | `whisper-large-v3-turbo` / `llama-3.3-70b-versatile` |
| **OpenAI** | `OPENAI_API_KEY` | Yes | Yes | `whisper-1` / `gpt-4o-mini` |
| **Google Gemini** | `GEMINI_API_KEY` | Yes | Yes | `gemini-2.5-flash` |
| **OpenRouter** | `OPENROUTER_API_KEY` | Pair with above | Yes | `google/gemini-2.5-flash` |
| **Ollama (Local)** | `OLLAMA_BASE_URL` | Pair with above | Yes | `llama3.2` |
| **Custom OpenAI-Compatible** | `AI_BASE_URL` + `AI_API_KEY` | Optional | Yes | Configurable via `AI_MODEL` |

**Example — Mix & Match (Groq Whisper + Gemini analysis):**

```env
TRANSCRIPTION_PROVIDER=groq
GROQ_API_KEY=gsk_...

SUMMARY_PROVIDER=gemini
GEMINI_API_KEY=AIza...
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

### Call Recording & Live Controls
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
| `TRANSCRIPTION_PROVIDER` | No | `AI_PROVIDER` | Override provider specifically for audio transcription |
| `TRANSCRIPTION_LANGUAGE` | No | Auto | Optional ISO-639-1 language hint for transcription |
| `SUMMARY_PROVIDER` | No | `AI_PROVIDER` | Override provider specifically for call analysis & summaries |
| `SUMMARY_LANGUAGE` | No | Guild locale | Optional language override for generated analysis |
| `CATBOX_API_KEY` | No | — | Catbox userhash for uploads (files `<= 8 MB` fall back to Discord attachments) |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | No | — | Credentials for S3-compatible storage (AWS S3, Cloudflare R2, MinIO, Backblaze B2, Spaces) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_PUBLIC_URL` | No | `auto` | Custom S3 endpoint, region, and optional public CDN URL (defaults to SigV4 presigned URLs) |
| `STAFF_CATEGORY_ID` | No | — | Category ID hidden from non-admins in `/voice-stats` |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string (auto-configured when using `docker-compose.yml`) |
| `BETTER_AUTH_URL` | Yes (Web) | `http://localhost:3000` | Public base URL of the Web Panel (`${BETTER_AUTH_URL}/api/auth/callback/discord` in Discord OAuth2) |
| `BETTER_AUTH_SECRET` | Yes (Web) | Auto | 32+ char random secret for Better Auth session signing |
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
- **Send Messages**, **Create Public Threads**, **Send Messages in Threads**, **Attach Files**, **Embed Links** — post recordings, `call-report.html`, and `meeting-notes.md`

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
│   └── banner.png                     # README banner
├── scripts/
│   ├── check.js                       # Syntax, locale, report, and module test suite
│   └── clear-commands.js              # Clear global/guild slash commands
├── src/
│   ├── commands/
│   │   ├── contextMarkMessage.js      # Message Context Menu: Mark Timestamp
│   │   ├── contextMarkUser.js         # User Context Menu: Mark Timestamp
│   │   ├── contextPauseResume.js      # User Context Menu: Pause / Resume Recording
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
│   ├── events/
│   │   ├── clientReady.js             # Startup init, orphan recovery, retry restoration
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
│   │   ├── ChannelManager.js          # Multi-office & skeleton channel lifecycle
│   │   └── VoiceRecorder.js           # Multi-track recorder, pause/resume, markers, storage & AI pipeline
│   ├── utils/
│   │   ├── aiProvider.js              # Provider-agnostic AI config (Groq, OpenAI, Gemini, OpenRouter, Ollama, Custom)
│   │   ├── catboxUpload.js            # Catbox upload wrapper
│   │   ├── DataStore.js               # Atomic per-guild JSON persistence & schema migration
│   │   ├── embeds.js                  # Embed helpers
│   │   ├── i18n.js                    # Multi-language resolver
│   │   ├── officeHelpers.js           # Shared office permission & ownership operations
│   │   ├── RateLimiter.js             # Per-guild rate limiting & temporary blacklist
│   │   ├── recordingStorage.js        # Configurable recordings path & traversal protection
│   │   ├── reportGenerator.js         # Self-contained modern HTML Call Intelligence Report generator
│   │   ├── s3Upload.js                # Zero-dependency S3/R2/MinIO SigV4 uploader & presigned URLs
│   │   ├── summarizer.js              # Multi-provider structured call analysis & Markdown formatter
│   │   └── transcriber.js             # Multi-provider speaker-aware transcription & chunking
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

Distributed under the **MIT License**. See [`LICENSE`](./LICENSE) for details.
