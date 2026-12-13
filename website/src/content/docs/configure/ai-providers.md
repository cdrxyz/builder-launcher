---
title: AI providers
description: Point ? at Hermes, xAI, OpenAI, Anthropic, Gemini, OpenRouter, Groq, DeepSeek, Mistral, LM Studio, Ollama, or a generic OpenAI API. Keys never leave the device except as Bearer tokens.
---

![AI providers screen](../../../assets/screenshots/ai-providers.png)

Type `settings` → **… AI providers >**.

Each account stays on the device when you switch. If Hermes is selected and the instance is unreachable, `?` tries a connected cloud account and shows **Fell back to Grok** (or ChatGPT / Claude / Gemini / …) above the reply. Tap that line to copy a debug prompt plus the Hermes error so you can paste it into a chat.

Changing provider, URL, key, model, or sign-in runs an access test and shows **Access good** or the failure on the same screen.

## Hermes

Configure **Hermes Web UI URL** (e.g. `https://hermes.example.com` or `http://192.168.1.10:8787`) and an optional **Hermes API Base URL** (if left blank, ports `:9119` / `:8787` auto-derive to `:8642`). `?` logs in with the Web UI password (`/api/auth/login` session cookie) and also sends it as `Authorization: Bearer` when a password is set. `hermes dashboard` on `:9119` is not the Web UI — if login returns 401, `?` retries the API server on `:8642` with the same password as a Bearer token. Password optional if the Web UI is open. Cleartext LAN URLs are allowed on Android, iOS, and Omarchy so a home box works; on the web PWA, use a public HTTPS URL and click **Test Hermes access** in Settings to verify reachability through the Worker (`/api/ai/hermes/probe`), or click **Open in Hermes** in `?` chat to hand off the prompt (`?q=...`) directly to your Hermes Web UI.

**Model picker (grouped by provider):** when Hermes is selected in Settings, the Model field becomes a searchable dropdown populated from your Hermes server (`/api/models`, `/api/providers`, or `/v1/models` — via `/api/ai/hermes/models` on the web PWA). Type to filter across provider names, model names, or model IDs, pick any provider-scoped model (`@provider:model`) or **Server default**, or type a custom model override. Selected provider/model overrides are forwarded in `/api/session/new` and `/api/chat/start`.

**Open question in** chooses where the Hermes mark on `?` chat sends the current prompt:

- **web ui** (default) — opens the Web UI URL in the browser.
- **hermex** — shares the question into Hermex (`com.uzairansar.hermex`) as `ACTION_SEND` text so a new session is pre-filled. If Hermex is not installed, the mark falls back to the Web UI URL.

## xAI

Sign in with SuperGrok / X Premium+ (device-code OAuth at `auth.x.ai`) or paste an API key.

Default model `grok-4.6`. Hits `https://api.x.ai/v1`.

## OpenAI

Paste an API key. Default model `gpt-4o`. Hits `https://api.openai.com/v1`.

## Anthropic

Paste an API key. Default model `claude-sonnet-4-5`. Hits `https://api.anthropic.com`.

## Gemini

Paste a Google AI Studio key. Default model `gemini-2.5-flash`. Uses the OpenAI-compatible Gemini endpoint.

## OpenRouter

Paste an OpenRouter key. Default model `openrouter/auto`. Hits `https://openrouter.ai/api/v1`.

## Groq / DeepSeek / Mistral

Paste the provider API key. Defaults: `llama-3.3-70b-versatile`, `deepseek-chat`, `mistral-small-latest`.

## LM Studio

Local OpenAI-compatible server. Default URL `http://127.0.0.1:1234/v1`. Start the server in LM Studio (LM Studio Link / local server). Key optional.

## Ollama

Local OpenAI-compatible server. Default URL `http://127.0.0.1:11434/v1`. Key optional.

## OpenAI API

Any OpenAI-compatible host. Set the base URL and API key. HTTPS anywhere; HTTP only to private LAN hosts.

## Tokens

OAuth tokens (xAI) are stored in encrypted prefs on the device and refreshed automatically. An API key remains as a fallback if OAuth is unavailable for your plan. **Include AI credentials** copies the current key and those tokens into backup so the web app can use them.

See [Privacy](../privacy/).
