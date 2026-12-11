# Contributing to Discord Calls

Thank you for your interest in contributing!

## Getting Started

1. Fork the repository and create a new branch from `main`.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run the verification suite before opening a Pull Request:
   ```bash
   npm test
   ```

## Adding a New Language

1. Copy `src/locales/en.json` to `src/locales/<code >.json` (e.g. `fr.json`) and translate all values while keeping `{placeholders}` intact.
2. Add the new code to `SUPPORTED_LOCALES` in `src/utils/i18n.js` and add a choice to `/voice-setup language` in `src/commands/setup.js`.
3. Run `npm test` — it automatically checks key parity across all locales.

## Adding a New AI Provider

Add a preset entry in `src/utils/aiProvider.js` with `baseUrl`, `apiKeyEnv`, `defaultChatModel`, and (if supported) `defaultTranscribeModel`. Any OpenAI-compatible API also works out of the box using `AI_PROVIDER=custom`.

## Pull Request Guidelines

- Keep embeds and UI copy clean and minimal without excessive emojis.
- Never commit `.env`, `recordings/`, or `src/config/guilds/*.json`.
- Ensure `npm test` passes with zero errors.
