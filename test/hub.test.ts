import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { Auth } from "../src/auth.js";
import { Homebridge } from "../src/homebridge.js";
import { Hub } from "../src/hub.js";
import { holidays, nextChange, periodAt } from "../src/rates.js";
import { serve } from "../src/server.js";
import { Store } from "../src/store.js";
import { readCharger } from "../src/wallconnector.js";

const at = (iso: string) => new Date(iso);

test("2027 holidays match the published 2027 list", () => {
  assert.deepEqual(holidays(2027), ["2027-01-01", "2027-02-15", "2027-03-26", "2027-05-24", "2027-07-01",
    "2027-08-02", "2027-09-06", "2027-10-11", "2027-12-27", "2027-12-28"]);
});

test("rate periods in Toronto time, winter and summer", () => {
  assert.equal(periodAt(at("2027-01-05T16:00:00-05:00")), "peak");
  assert.equal(periodAt(at("2027-07-06T16:00:00-04:00")), "peak");
  assert.equal(periodAt(at("2027-01-05T15:59:00-05:00")), "mid");
  assert.equal(periodAt(at("2027-01-05T21:00:00-05:00")), "mid");
  assert.equal(periodAt(at("2027-01-05T23:00:00-05:00")), "overnight");
  assert.equal(periodAt(at("2027-01-09T17:00:00-05:00")), "weekend");
  assert.equal(periodAt(at("2027-12-27T17:00:00-05:00")), "weekend");
  assert.equal(nextChange(at("2027-01-05T23:24:00-05:00")).toISOString(), "2027-01-06T12:00:00.000Z");
});

test("readings become devices, alerts, energy cost and a protected page", async () => {
  let battery = 14, session = 1000, hide = false;
  const fake = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/auth/login") return response.end(JSON.stringify({ access_token: "t" }));
    if (request.url === "/api/accessories") return response.end(JSON.stringify(hide ? [] : [
      { uniqueId: "a", serviceName: "Playroom Sensor", humanType: "Motion Sensor", values: { BatteryLevel: battery }, accessoryInformation: { Manufacturer: "Acme" } },
    ]));
    if (request.url === "/api/1/vitals") return response.end(
      `{"contactor_closed":true,"vehicle_connected":true,"vehicle_current_a":24,"grid_v":240,"session_energy_wh":${session},"handle_temp_c":nan,"current_alerts":[]}`);
    response.statusCode = 404; response.end();
  });
  await new Promise<void>(done => fake.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  const bridge = new Homebridge(url, "u", "p");
  const sent: string[] = [];
  const hub = new Hub({
    devices: () => bridge.devices(),
    chargers: async () => [await readCharger("Universal", url), await readCharger("Gen 3", "http://127.0.0.1:1")],
    notes: () => ({ "Playroom Sensor": { batteryType: "CR2450" } }),
    notify: message => sent.push(message),
  }, new Store(":memory:"), 20);

  const start = at("2027-01-05T23:30:00-05:00");
  await hub.poll(start);
  assert.deepEqual(sent, ["Playroom Sensor: battery 14%", "Gen 3 Wall Connector is not answering"]);
  session = 3000; battery = 23; // still below the recovery margin
  await hub.poll(at("2027-01-05T23:31:00-05:00"));
  assert.equal(sent.length, 2, "no repeat notifications");
  let s = hub.snapshot(at("2027-01-05T23:31:00-05:00"));
  assert.equal(s.chargers[0].kw, 5.8);
  assert.equal(s.chargers[0].handleC, null);
  assert.deepEqual(s.last24h, [{ charger: "Universal", kwh: 2, dollars: 0.07 }]);
  assert.equal(s.devices[0].batteryType, "CR2450");
  assert.ok(s.alerts.some(a => a.message.includes("23%")));
  battery = 90;
  await hub.poll(at("2027-01-05T23:32:00-05:00"));
  s = hub.snapshot();
  assert.ok(!s.alerts.some(a => a.message.includes("Playroom")), "cleared after recovery");
  hide = true;
  await hub.poll(at("2027-01-05T23:33:00-05:00"));
  assert.ok(sent.includes("Playroom Sensor disappeared from Homebridge"));

  const key = "k".repeat(40);
  const probe = createServer(); await new Promise<void>(done => probe.listen(0, "127.0.0.1", done));
  const port = (probe.address() as AddressInfo).port; probe.close();
  const home = `http://localhost:${port}`;
  const app = serve(hub, new Auth(home, "setup-code-123", new Store(":memory:")), new URL("../../public/", import.meta.url), key);
  await new Promise<void>(done => app.listen(port, "127.0.0.1", done));
  assert.ok(app.keepAliveTimeout > 90_000, "must outlast the tunnel, or requests fail with 502");
  const post = (path: string, data: object, origin = home) =>
    fetch(home + path, { method: "POST", headers: { origin }, body: JSON.stringify(data) });
  assert.match(await (await fetch(home + "/")).text(), /Sign in with passkey/);
  assert.equal((await fetch(home + "/webauthn.js")).status, 200);
  assert.equal((await fetch(home + "/api/snapshot")).status, 401);
  assert.equal((await fetch(home + "/api/snapshot", { headers: { authorization: `Bearer ${key}` } })).status, 200);
  assert.equal((await post("/api/refresh", {})).status, 401);
  assert.equal((await post("/auth/register/options", { code: "setup-code-123" }, "https://evil.example")).status, 403);
  assert.equal((await post("/auth/register/options", { code: "setup-code-123" })).status, 200);
  for (let i = 0; i < 10; i++) assert.equal((await post("/auth/register/options", { code: "no" })).status, 403);
  assert.equal((await post("/auth/register/options", { code: "setup-code-123" })).status, 429);
  assert.equal((await post("/api/phone-key", {})).status, 401);
  const phoneKey = hub.phoneKey(() => "p".repeat(43));
  const sendBatteries = (bearer: string, text: string) =>
    fetch(home + "/api/batteries", { method: "POST", headers: { authorization: `Bearer ${bearer}` }, body: text });
  assert.equal((await sendBatteries("wrong", "Door: 5%")).status, 401);
  assert.equal(await (await sendBatteries(phoneKey, "Back Door Sensor: 9%\nLeak Sensor, 80\nSensor 2")).text(),
    "Low batteries: Back Door Sensor 9%. 1 lines could not be read.");
  assert.ok(hub.snapshot().alerts.some(a => a.message === "Back Door Sensor: battery 9%"));
  assert.equal(hub.snapshot().phone.count, 2);
  await sendBatteries(phoneKey, "Back Door Sensor: 9%\nKitchen Shade: 97%");
  assert.ok(!hub.snapshot().devices.some(d => d.name === "Leak Sensor"), "a new list replaces the old one");
  assert.equal((await fetch(home + "/api/snapshot", { headers: { authorization: `Bearer ${phoneKey}` } })).status, 401, "phone key cannot read");
  app.close(); fake.close();
});
