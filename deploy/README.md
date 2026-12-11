# One-command VPS deployment

Update an existing installation with:

```bash
sudo wa-agent update
```

For installations created before this command existed, run once:

```bash
curl -fsSL https://raw.githubusercontent.com/clubeedg-ship-it/wa-agent/main/deploy/wa-agent | sudo bash
```

The update builds before restarting only the agent. WAHA stays running and data
is preserved. The agent has a brief restart; this is not zero downtime.
For a custom installation path, use `sudo env WA_AGENT_DIR=/your/path wa-agent update`.

## Conversation and abuse controls

Users can write `consultoria` or `agendar` to start/resume qualification,
`pergunta: ...` to ask a question without advancing qualification, `humano`
for a saved human request, `parar`/`sair` to pause, `retomar` to resume, and
`resetar` to clear qualification and resume. Reset does not erase chat history,
rate limits, or the one-hour human-notification cooldown. Humans can review
requests in the dashboard even when external notifications are disabled.

Qualification uses explicit sales choices and yes/no eligibility answers.
These are client declarations, not verification of the client's claims.
Booking links require HTTPS and an exact host in `BOOKING_ALLOWED_HOSTS`.
Notifications require HTTPS and an exact host in `OWNER_NOTIFY_ALLOWED_HOSTS`.
Do not allow hosts that redirect or proxy to arbitrary destinations.

Default limits are 10 messages/minute, 100/hour and 100 model requests/day per
number (including tool rounds). Counters reset on process restart; run one
agent instance. Queue capacity is 50 plus 6 active jobs; batches contain at
most 10 messages/4,000 characters, with 2,000 characters per input. Excess
traffic is suppressed to avoid reply amplification. Conversations are capped
at 10,000. Leads and events rotate at approximately 2 MiB to one backup each.
Review/export those backups before they are replaced. Data remains plaintext;
keep the host and backups private. Use `chmod 600 .env` on the host.

Run `npm test` and `npm run check` before deploying. Tests use temporary data
and mocked outbound requests; they do not contact WhatsApp or an AI provider.

On a fresh Ubuntu or Debian VPS, run:

```bash
curl -fsSL https://raw.githubusercontent.com/clubeedg-ship-it/wa-agent/main/deploy/install.sh | sudo bash
```

The installer installs Docker and Compose, prompts for the LLM key and business settings, generates the WAHA/dashboard secrets, builds the containers, starts the WAHA session, and prints the private SSH tunnel command. When logged in as root, replace `sudo bash` with `bash`.

From the project directory on the VPS:

```bash
cp .env.example .env
```

Fill in the LLM, booking, owner, WAHA, and dashboard secrets in `.env`.

Then deploy everything with one command:

```bash
docker compose up -d --build && bash deploy/setup-waha.sh
```

On an Apple Silicon machine for local testing, run `WAHA_IMAGE=devlikeapro/waha:arm docker compose up -d --build` because the default WAHA image is amd64 only. On the VPS use the default.

The WAHA dashboard is bound to VPS loopback only on `WAHA_DASHBOARD_PORT` (default `43127`). Create a laptop-to-VPS SSH tunnel:

```bash
ssh -N -T -o ExitOnForwardFailure=yes -o ForwardAgent=no -L 127.0.0.1:43127:127.0.0.1:43127 -L 127.0.0.1:8080:127.0.0.1:8080 user@your-vps
```

Open http://127.0.0.1:43127/dashboard and scan the QR code.
Open http://127.0.0.1:8080 and sign in with `DASHBOARD_USER` and `DASHBOARD_PASSWORD`.

The agent dashboard shows conversation history, qualification profiles, Calendly links, human handoffs, and system events. The WAHA session and bot data survive container restarts in the Docker volumes `waha-sessions` and `agent-data`.

Useful commands:

```bash
docker compose ps
docker compose logs -f agent
docker compose logs -f waha
curl http://127.0.0.1:8080/healthz
```
