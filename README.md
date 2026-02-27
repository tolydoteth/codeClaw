# codeClaw

Your own Claude-powered Telegram assistant. A personal AI bot that lives in your Telegram chats, powered by Claude Code under the hood.

## What it does

- Chat with Claude directly in Telegram — full Claude Code capabilities
- Run terminal commands, search the web, read/write files
- Browse the web with a dedicated Chrome instance
- Set timers and reminders
- Multi-user support with cross-user messaging
- Conversation history logged daily
- Self-modifying — the bot can edit its own code and restart

## Prerequisites

- [Node.js](https://nodejs.org/) v20+
- [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) installed and authenticated
- A Telegram bot token from [@BotFather](https://t.me/BotFather)
- Your Telegram user ID (send `/id` to [@userinfobot](https://t.me/userinfobot))

## Quick start

The easiest way to set up:

```bash
git clone <this-repo> my-bot
cd my-bot
claude
```

Then tell Claude: **"Help me set up the bot"** — it will read the CLAUDE.md instructions and walk you through everything (creating `.env`, installing dependencies, starting the bot).

## Manual setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Create `.env`** from the example:
   ```bash
   cp .env.example .env
   ```

3. **Fill in `.env`:**
   - `TELEGRAM_BOT_TOKEN` — from @BotFather
   - `USERS` — your name and Telegram ID, e.g. `Alice:123456789`

4. **Start the bot:**
   ```bash
   ./run.sh
   ```

   Or for development:
   ```bash
   npm run dev
   ```

## Browser support (optional)

The bot can control a dedicated Chrome instance for web browsing:

```bash
./start-chrome.sh
```

This launches a separate Chrome profile with remote debugging. Log into any accounts you want the bot to access.

## Project structure

```
src/
  index.ts     — entry point
  bot.ts       — Telegram bot (Telegraf)
  claude.ts    — Claude Code agent integration
  config.ts    — env config parsing
  history.ts   — conversation logging
workspace/
  CLAUDE.md    — bot personality & instructions (edit this!)
  history/     — daily conversation logs
run.sh         — auto-restart wrapper
start-chrome.sh — dedicated Chrome launcher
```

## Customization

Edit `workspace/CLAUDE.md` to change the bot's personality, instructions, and capabilities. The bot can also edit this file itself as it learns your preferences.
