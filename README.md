# Home hub

Reads Homebridge and Tesla Wall Connectors, keeps a history, sends low battery and offline
alerts, and serves a plain dashboard and a read-only MCP server. You sign in with a passkey.
It never changes anything in Homebridge or on the chargers. No secrets belong in this repository.

## Run on a Synology
1. Make a folder with `compose.yaml`, a `config` folder, and `.env` (from `.env.example`).
2. Create a Cloudflare tunnel, put its token in `.env`, and point your host name at `http://hub:4680`.
3. In Container Manager, create a Project from the folder and start it.
4. Open your address, choose First time setup, enter `SETUP_CODE` and create your passkey.

Homebridge must have accessory control on. If you lose every passkey, set `RESET_PASSKEYS=1`
in `.env`, restart once, then remove it.

## Battery types, rooms and manuals
Copy `config/devices.example.json` to `config/devices.json`, keyed by Homebridge name.

## Claude desktop (MCP)
Run `npm ci && npm run build`, then point an MCP server at `node /full/path/dist/src/mcp.js`
with `HUB_URL` and `API_KEY`.

## Try it locally
`npm ci && npm run build && npm start`, then open http://localhost:4680.

## Update
Push to `main`, then in Container Manager pull the new image and restart the project.

## Not covered yet
Apple Home only devices, car battery levels, network health, delivery charges and tax.
Electricity prices are in `src/rates.ts`; check them each 1 November.

## Battery levels from your iPhone

Homebridge cannot see accessories paired straight to Apple Home, so a shortcut sends their levels in.

1. On the dashboard, click **Show phone key**, then **Copy**.
2. In Shortcuts: get battery levels, then **Get Contents of URL** `https://<your hub>/api/batteries`,
   method POST, header `Authorization` = the copied value, request body **File** = the battery text.
3. One device per line, such as `Back Door Sensor: 9%`. The reply is a sentence you can show as a notification.
4. Run it daily with a personal automation set to **Run Immediately**.
