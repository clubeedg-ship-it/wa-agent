# Local browser agent with Ollama

Run once:

```bash
npm install
npm run local:install
cp .env.local.example .env.local
```

`LOCAL_CHAT=*` watches new unread direct conversations from all contacts.
Each sender's WhatsApp ID keys their own history, qualification and pause state.
Set an exact visible name to restrict it to one open chat, or an empty value
to observe without replying. Groups are excluded. Local settings are separate
from the VPS `.env`; only business settings are inherited from that file.

Start Ollama (`ollama serve` if it is not already running), then:

```bash
npm run local
```

Link WhatsApp in the browser that opens. The agent observes the visible inbox
and visits newly unread direct chats in sequence. It ignores the unread backlog
present when it starts. Keep the inbox sidebar at the top so newly active chats
are visible. Archived, hidden, and unloaded conversations are not scanned.
Contacts with ambiguous duplicate display names are skipped rather than guessed.
It uses the same bot message handler as the VPS, with `gemma4:e4b-mlx` locally.

The model, browser session, history and booking qualification run locally.
External services are still used by WhatsApp and any configured Calendly or
notification links. Local model tool calling defaults off; deterministic
qualification and explicit `humano` requests still work. Ollama's native chat
endpoint uses `think: false` so short replies are not consumed by reasoning.

Press Ctrl+C to stop. The browser profile persists in `browser-profile/`, and
the conversations in `local-data/`. Neither directory should be published.
Human replies pause automation using the existing takeover logic. Leave the
composer empty while auto replies are enabled. If a send cannot be confirmed,
the transport stops sending to prevent retries that could duplicate messages.

The WhatsApp DOM can change. If the expected chat/message/composer cannot be
identified, the adapter stops or waits instead of guessing where to send.
This mode needs a live pairing and incoming-message test before unattended use.
