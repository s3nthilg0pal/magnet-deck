# Magnet Deck

Use Node 24.2+ or the pinned Node 26 version. Run these commands from the project directory.

```sh
npm ci
npm run build
npm test
npm start
```

Open http://127.0.0.1:3210 on the same machine, then open **Settings** (`/settings`) to enter your qBittorrent Web UI URL and login, plus the URLs and API keys from *Settings → General* in Radarr and Sonarr. Only the manager for the requested media type is required. Use the **Test** button on each card to verify connectivity before saving.

Settings are stored in `config.json` (mode `0600`) on the server and take effect immediately without restarting. Raw passwords and API keys are never sent back to the browser. Environment variables from `.env` (see `.env.example`) still work as optional fallbacks.

For running behind an authenticating reverse proxy, optional environment variables are supported:

- `HOST` — bind address (defaults to `127.0.0.1`)
- `PORT` — listen port (defaults to `3210`)
- `ALLOWED_HOSTS` — comma-separated hostnames allowed in the `Host` header (or `*` behind a trusted proxy)
- `CONFIG_PATH` — custom path for `config.json`

Create the categories in qBittorrent and match them to *Settings → Download Clients* in each manager. Configure a library root and quality profile in each. For automatic import, enable completed download handling and make sure the managers can access the completed files. The release name must be recognizable to the manager. Check Activity for manual import if matching fails.

Paste a magnet and Magnet Deck uses Radarr/Sonarr `/api/v3/parse` (falling back to local parsing if needed) to find matching movies or TV series across your configured managers. Review or change the detected match (and root folder or quality profile), or edit the title and click Find if the magnet has no display name. New entries are monitored without an immediate search. Series monitoring covers all regular seasons. Existing entries keep their settings. The final button submits the original magnet to qBittorrent. An accepted request does not guarantee a new download or successful import. Check qBittorrent for duplicates or stalled transfers.
