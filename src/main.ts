import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Auth } from "./auth.js";
import { Homebridge } from "./homebridge.js";
import { Hub, type Notes } from "./hub.js";
import { serve } from "./server.js";
import { Store } from "./store.js";
import { readCharger } from "./wallconnector.js";

const env = process.env;
const root = new URL("../../", import.meta.url);
const bridge = new Homebridge(env.HOMEBRIDGE_URL ?? "http://homebridge.local:8581", env.HOMEBRIDGE_USERNAME ?? "", env.HOMEBRIDGE_PASSWORD ?? "");
const connectors = (env.WALL_CONNECTORS ?? "").split(",").filter(Boolean).map(pair => pair.split("=").map(s => s.trim()));

function notes(): Record<string, Notes> {
  const file = new URL(env.NOTES_FILE || "devices.json", root);
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, "utf8")); }
  catch (error) { console.error("devices.json is not valid JSON:", (error as Error).message); return {}; }
}

function notify(message: string) {
  console.log("ALERT:", message);
  // Phone push through ntfy. The topic name acts as the password, so keep it long and private.
  if (env.NTFY_URL) {
    fetch(env.NTFY_URL, { method: "POST", headers: { Title: "Home" }, body: message, signal: AbortSignal.timeout(10_000) })
      .then(r => { if (!r.ok) console.error("ntfy returned HTTP", r.status); })
      .catch(error => console.error("ntfy failed:", (error as Error).message));
  }
  if (process.platform !== "darwin") return;
  // The message is passed as an argument, never pasted into the script.
  execFile("osascript", ["-e", "on run argv", "-e", 'display notification (item 1 of argv) with title "Home"', "-e", "end run", message], () => {});
}

const store = new Store(fileURLToPath(new URL("data/hub.db", root)));
const hub = new Hub(
  { devices: () => bridge.devices(), chargers: () => Promise.all(connectors.map(([name, address]) => readCharger(name, address))), notes, notify },
  store,
  Number(env.LOW_BATTERY_PERCENT) || 20,
);

if (env.RESET_PASSKEYS === "1") { store.forgetPasskeys(); console.log("All passkeys removed. Unset RESET_PASSKEYS now."); }
const port = Number(env.PORT) || 4680;
const auth = new Auth(env.PUBLIC_URL || `http://localhost:${port}`, env.SETUP_CODE ?? "", store);
serve(hub, auth, new URL("public/", root), env.API_KEY ?? "").listen(port, env.HOST || "127.0.0.1", () => {
  console.log(`Home hub is running at ${auth.origin}`);
});
const tick = () => hub.poll().catch(error => console.error(error));
tick();
setInterval(tick, Math.max(10, Number(env.POLL_SECONDS) || 30) * 1000);
