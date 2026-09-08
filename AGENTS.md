# Agent conventions — Video compressor

Host conventions: `/home/benny/agent/AGENTS.md`.

## Production on YGappServer

- Public origin: **https://hsapp.yungu.org/compressor/** (DigiCert
  `*.yungu.org`). Bare `/compressor` 308s to the trailing slash.
- Upstream is **127.0.0.1:4070**. Do not publish a LAN `:4070` / `:3021`.
- In-app Nextcloud links must be `https://hsapp.yungu.org/nextcloud/`
  (same-origin HTTPS), never `http://hsapp…`.
- Keep `BASE_PATH=/compressor`. Do not add a global
  `upgrade-insecure-requests` CSP on the front door.
- After UI or bind changes: `python3 ~/agent/scripts/check-hsapp-https.py`.
