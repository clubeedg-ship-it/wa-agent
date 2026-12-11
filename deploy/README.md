# One-command VPS deployment

Once this repository is public, the full installer command is:

```bash
curl -fsSL https://raw.githubusercontent.com/OWNER/REPO/main/deploy/install.sh | sudo bash -s -- --repo https://github.com/OWNER/REPO.git
```

The installer requires Docker Engine and Docker Compose on the VPS. It prompts for the LLM key and business settings, generates the WAHA/dashboard secrets, builds the containers, starts the WAHA session, and prints the private SSH tunnel command.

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
