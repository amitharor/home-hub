# Home hub

Reads Homebridge and Tesla Wall Connectors, keeps a history, sends low battery and offline
alerts, and serves a plain dashboard and a read-only MCP server. It never changes anything
in Homebridge or on the chargers. No secrets belong in this repository.

## Run on a Synology
1. Push to `main`. GitHub builds the image. Make the package public once, under the
   repository's Packages settings.
2. On the NAS, make a folder such as `docker/home-hub` with `compose.yaml`, a `config`
   folder, and `.env` (copied from `.env.example` and filled in).
3. In Cloudflare Zero Trust, **first** add an Access application for your chosen host name
   (for example `home.example.com`) that allows only your email address.
4. Create a tunnel, put its token in `.env`, and add a public host name for that same
   address pointing to `http://hub:4680`.
5. In Container Manager, create a Project from the folder and start it.
6. Open your host name. Cloudflare asks for your email code, then the dashboard asks for
   its password (any user name).

Homebridge must have accessory control on.

## Battery types, rooms and manuals
Copy `config/devices.example.json` to `config/devices.json`, keyed by Homebridge name.

## Claude desktop (MCP)
Run `npm ci && npm run build` on your computer, then point an MCP server at
`node /full/path/dist/src/mcp.js` with `HUB_URL`, `DASHBOARD_PASSWORD`, and a Cloudflare
Access service token in `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET`.

## Update
Push to `main`, then in Container Manager pull the new image and restart the project.

## Not covered yet
Apple Home only devices, car battery levels, network health, delivery charges and tax.
Electricity prices are in `src/rates.ts`; check them each 1 November.
