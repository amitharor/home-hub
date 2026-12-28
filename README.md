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

## iPhone app

Homebridge cannot see accessories paired straight to Apple Home, so the app in `ios/` reads them with HomeKit.

1. Open `ios/HomeHub.xcodeproj` in Xcode, choose your team under Signing, and run it on your iPhone.
2. On that iPhone, open the dashboard and tap **Connect the iPhone app**.

The app reads when open, and in the background when iOS allows (HomeKit may then only give its last known values).
It also offers a **Refresh batteries** Shortcuts action, and books alerts ahead from each battery's drain rate.

In Settings, **Start watching** makes one Apple Home automation covering every battery, which runs a scene of your
choice at the threshold. It runs on your HomePod or Apple TV, so the app does not need to be open.
