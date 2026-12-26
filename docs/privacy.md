# Privacy

- Every server binds to `127.0.0.1`. The default (local) mode has no LAN or cloud path; API mode, below, does.
- Microphone audio is never written to disk or the database. Recorded-practice audio is freed from memory when the job ends, fails or is cancelled. The per-word "my take" playback uses the recording kept in browser memory, which is dropped after 5 minutes or when you close the page.
- Transcripts and feedback live in session memory unless you turn on history; unsaved summaries disappear after 15 minutes. With history on they go to `var/data/app.sqlite3`, and you can delete everything from settings, or one conversation, attempt or saved expression from the review screen, where the history can also be downloaded.
- Logs hold event names, ids, durations, states and error codes. Transcripts, TTS text, prompts, LLM output and audio are never logged.
- No telemetry, CDN or model downloads at runtime. Workers start with `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1`.
- macOS can still leave traces in swap or crash dumps even though the app writes nothing. Use disk encryption if that matters to you.

The Playwright spec `tests/e2e/specs/at15_16_21_privacy.spec.ts` checks these on the real stack: no
non-loopback sockets in any process, and a unique spoken phrase never appears under `var/` or in new temp files.

## API mode

API mode (`./app start --api`, [`contracts/PROTOCOL.md`](../contracts/PROTOCOL.md) §1.1) replaces the large local models, so the
points above about nothing leaving the machine do not apply to it. What leaves depends on the engine of each part:

- Conversation and feedback text always leaves the machine. By default it goes to Anthropic (US) through the Claude Code CLI
  logged in on this machine, under that account's own terms. `codex-cli` sends it to OpenAI, together with that account's
  own `~/.codex/AGENTS.md`; `anthropic` sends it to the Claude API, and `openrouter` through OpenRouter to its OpenAI/Azure
  upstreams.
- Learners' microphone audio stays on this machine by default (the local Qwen3-ASR worker). When `OPENAI_API_KEY` is set, it is
  streamed to OpenAI (`gpt-live-transcribe`, US).
- The AI's voice is made on this machine by default (Kokoro-82M). When `OPENROUTER_API_KEY` is set, the reply text goes through
  OpenRouter to Deepgram (Aura-2, `deepgram/aura-2`).
- To keep either of these two parts on this machine even with a key, set `VR_API_ASR_PROVIDER=local` or
  `VR_API_TTS_PROVIDER=kokoro`.
- The CLI engines, including the default, have no zero data retention: how long the text is kept and whether it is used for
  training follow the logged-in account's terms and settings. Every OpenRouter request (conversation and voice) carries
  `provider.zdr: true` and `data_collection: "deny"`. OpenAI's realtime endpoint keeps abuse-monitoring logs for 30 days unless
  the account has approved zero data retention.
- Deepgram directly is an opt-in fallback for the voice (`VR_API_TTS_PROVIDER=deepgram`, `DEEPGRAM_API_KEY`): then the reply text
  goes to Deepgram without OpenRouter in between, with `mip_opt_out=true` on every request.
- API keys are read from environment variables only; the gateway never writes them to disk, logs them or returns them
  (`/api/health` shows only whether each is set).
- The gateway itself still writes no audio to disk and logs no transcripts, prompts or replies. Shared mode (a class on one
  gateway) stores no history or review items and keeps settings only in memory per browser.
- Pronunciation analysis stays local-only and is off in API mode.
