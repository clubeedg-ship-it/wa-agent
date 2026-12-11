# Connect a second number

On the VPS:

```bash
sudo wa-agent update
sudo wa-agent add-number
```

On your laptop (replace `user@IP`):

```bash
ssh -N -T -o ExitOnForwardFailure=yes -o ForwardAgent=no -L 127.0.0.1:8080:127.0.0.1:8080 -L 127.0.0.1:8081:127.0.0.1:8081 user@IP
```

Pair number 1 at http://127.0.0.1:8080/connect.html.
Pair number 2 at http://127.0.0.1:8081/connect.html.
Use the existing agent dashboard login for both. Scan each QR with the intended
WhatsApp account; use two different numbers.

Each number runs in its own agent and WAHA container, with separate conversation
and authentication volumes. Both use the same business settings and model from
`.env`. A VPS must have enough memory for two WAHA instances. The second WAHA
API is accessible only inside Docker; both dashboards bind only to VPS loopback.

`add-number` can be repeated to retry setup; it preserves existing sessions.
`sudo wa-agent update` updates both enabled agents without restarting WAHA.
`sudo wa-agent status` shows all running services.
