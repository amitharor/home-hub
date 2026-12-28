import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export class Store {
  private db: DatabaseSync;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT, last_seen TEXT);
      CREATE TABLE IF NOT EXISTS meters (charger TEXT PRIMARY KEY, session_kwh REAL);
      CREATE TABLE IF NOT EXISTS energy (at TEXT, charger TEXT, kwh REAL, cents REAL);
      CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, public_key BLOB, counter INTEGER);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, expires TEXT);
      CREATE TABLE IF NOT EXISTS alerts (key TEXT PRIMARY KEY, message TEXT, since TEXT);
      CREATE TABLE IF NOT EXISTS readings (name TEXT PRIMARY KEY, level INTEGER, at TEXT);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
    `);
  }

  passkeys() {
    return this.db.prepare("SELECT id, public_key AS publicKey, counter FROM passkeys").all() as
      { id: string; publicKey: Uint8Array; counter: number }[];
  }
  addPasskey(id: string, publicKey: Uint8Array, counter: number) {
    this.db.prepare("INSERT OR REPLACE INTO passkeys VALUES (?, ?, ?)").run(id, publicKey, counter);
  }
  setCounter(id: string, counter: number) { this.db.prepare("UPDATE passkeys SET counter = ? WHERE id = ?").run(counter, id); }
  forgetPasskeys() { this.db.exec("DELETE FROM passkeys; DELETE FROM sessions;"); }
  addSession(hash: string, expires: Date) {
    this.db.prepare("DELETE FROM sessions WHERE expires < ?").run(new Date().toISOString());
    this.db.prepare("INSERT INTO sessions VALUES (?, ?)").run(hash, expires.toISOString());
  }
  hasSession(hash: string, now: Date) {
    return Boolean(this.db.prepare("SELECT 1 FROM sessions WHERE hash = ? AND expires > ?").get(hash, now.toISOString()));
  }
  endSession(hash: string) { this.db.prepare("DELETE FROM sessions WHERE hash = ?").run(hash); }

  setting(key: string) {
    return (this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? "";
  }
  setSetting(key: string, value: string) { this.db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(key, value); }

  // The phone always sends its whole list, so it replaces what was there.
  saveReadings(items: { name: string; level: number }[], at: Date) {
    if (items.length) this.db.exec("DELETE FROM readings");
    const save = this.db.prepare("INSERT OR REPLACE INTO readings VALUES (?, ?, ?)");
    for (const { name, level } of items) save.run(name, level, at.toISOString());
  }
  // A device the phone has not reported for a week is treated as removed.
  readings(now: Date) {
    this.db.prepare("DELETE FROM readings WHERE at < ?").run(new Date(now.getTime() - 7 * 86_400_000).toISOString());
    return this.db.prepare("SELECT name, level, at FROM readings ORDER BY level, name").all().map(row => ({ ...row })) as
      { name: string; level: number; at: string }[];
  }

  seen(id: string, name: string, at: Date) {
    this.db.prepare("INSERT INTO devices VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen")
      .run(id, name, at.toISOString());
  }

  // A device gone for a week is treated as removed on purpose and forgotten.
  missing(ids: Set<string>, now: Date) {
    this.db.prepare("DELETE FROM devices WHERE last_seen < ?").run(new Date(now.getTime() - 7 * 86_400_000).toISOString());
    const rows = this.db.prepare("SELECT id, name, last_seen AS lastSeen FROM devices ORDER BY name").all() as
      { id: string; name: string; lastSeen: string }[];
    return rows.filter(row => !ids.has(row.id));
  }

  // Adds the energy delivered since the previous reading, priced at the rate in force now.
  meter(charger: string, sessionKwh: number, centsPerKwh: number, at: Date) {
    const row = this.db.prepare("SELECT session_kwh AS last FROM meters WHERE charger = ?").get(charger) as { last: number } | undefined;
    this.db.prepare("INSERT INTO meters VALUES (?, ?) ON CONFLICT(charger) DO UPDATE SET session_kwh = excluded.session_kwh")
      .run(charger, sessionKwh);
    if (!row) return; // first reading: we don't know when that energy was used
    const kwh = sessionKwh >= row.last ? sessionKwh - row.last : sessionKwh;
    if (kwh > 0) this.db.prepare("INSERT INTO energy VALUES (?, ?, ?, ?)").run(at.toISOString(), charger, kwh, kwh * centsPerKwh);
  }

  usageSince(since: Date) {
    return this.db.prepare("SELECT charger, ROUND(SUM(kwh), 2) AS kwh, ROUND(SUM(cents) / 100, 2) AS dollars FROM energy WHERE at >= ? GROUP BY charger")
      .all(since.toISOString()).map(row => ({ ...row })) as { charger: string; kwh: number; dollars: number }[];
  }

  // Returns only the alerts that are new, so each problem notifies once.
  syncAlerts(current: Map<string, string>, keep: (key: string) => boolean, at: Date): string[] {
    const open = this.db.prepare("SELECT key FROM alerts").all() as { key: string }[];
    for (const { key } of open) if (!current.has(key) && !keep(key)) this.db.prepare("DELETE FROM alerts WHERE key = ?").run(key);
    const known = new Set(open.map(row => row.key));
    const fresh: string[] = [];
    for (const [key, message] of current) {
      if (known.has(key)) this.db.prepare("UPDATE alerts SET message = ? WHERE key = ?").run(message, key);
      else { this.db.prepare("INSERT INTO alerts VALUES (?, ?, ?)").run(key, message, at.toISOString()); fresh.push(message); }
    }
    return fresh;
  }

  alerts() {
    return this.db.prepare("SELECT key, message, since FROM alerts ORDER BY since").all() as { key: string; message: string; since: string }[];
  }
}
