import type { Device } from "./homebridge.js";
import type { Charger } from "./wallconnector.js";
import { rateAt, upcoming } from "./rates.js";
import { parseReadings } from "./readings.js";
import type { Store } from "./store.js";

export interface Notes { room?: string; batteryType?: string; manual?: string; vendor?: string; notes?: string }

export interface Sources {
  devices: () => Promise<Device[]>;
  chargers: () => Promise<Charger[]>;
  notes: () => Record<string, Notes>;
  notify: (message: string) => void;
}

export class Hub {
  private devices: (Device & Notes)[] = [];
  private bridged: Device[] = [];
  private chargers: Charger[] = [];
  private homebridgeError = "";
  private updated: string | null = null;
  private running: Promise<void> | null = null;

  constructor(private sources: Sources, private store: Store, private lowPercent: number) {}

  poll(now = new Date()) {
    this.running ??= this.run(now).finally(() => { this.running = null; });
    return this.running;
  }

  private async run(now: Date) {
    const [devices, chargers] = await Promise.all([
      this.sources.devices().catch((error: Error) => error),
      this.sources.chargers(),
    ]);
    const alerts = new Map<string, string>();
    const bridgeDown = devices instanceof Error;
    const open = new Set(this.store.alerts().map(alert => alert.key));
    const notes = this.sources.notes();
    if (bridgeDown) {
      this.homebridgeError = devices.message;
      alerts.set("homebridge", `Homebridge is not answering: ${devices.message}`);
    } else {
      this.homebridgeError = "";
      this.bridged = devices;
      for (const device of devices) this.store.seen(device.id, device.name, now);
      for (const gone of this.store.missing(new Set(devices.map(d => d.id)), now)) {
        alerts.set(`missing:${gone.id}`, `${gone.name} disappeared from Homebridge`);
      }
    }
    this.devices = this.merge(this.bridged, now).map(device => ({ ...device, ...notes[device.name] }));
    for (const device of this.devices) {
      const level = device.battery;
      // Stays open until 5 points above the threshold, so it does not flap.
      const wasLow = open.has(`battery:${device.id}`);
      const low = device.lowBattery || (level !== null && level <= this.lowPercent + (wasLow ? 5 : 0));
      if (low) alerts.set(`battery:${device.id}`, `${device.name}: battery ${level === null ? "low" : `${level}%`}`);
    }
    const newest = this.store.readings(now).map(r => r.at).sort().at(-1);
    if (newest && now.getTime() - Date.parse(newest) > 3 * 86_400_000) {
      alerts.set("phone", "No battery readings from your phone for 3 days");
    }
    this.chargers = chargers;
    const { cents } = rateAt(now);
    for (const charger of chargers) {
      if (!charger.online) alerts.set(`charger:${charger.name}`, `${charger.name} Wall Connector is not answering`);
      else this.store.meter(charger.name, charger.sessionKwh, cents, now);
    }
    // While Homebridge is down we can't tell whether device problems cleared, so keep them.
    const keep = (key: string) => bridgeDown && /^(battery|missing):(?!phone:)/.test(key);
    for (const message of this.store.syncAlerts(alerts, keep, now)) this.sources.notify(message);
    this.updated = now.toISOString();
  }

  // Phone readings fill in a Homebridge device of the same name, or are listed on their own.
  private merge(bridged: Device[], now: Date): Device[] {
    const phone = new Map(this.store.readings(now).map(r => [r.name.toLowerCase(), r]));
    const merged = bridged.map(device => {
      const reading = phone.get(device.name.toLowerCase());
      if (!reading) return device;
      phone.delete(device.name.toLowerCase());
      return { ...device, battery: device.battery ?? reading.level };
    });
    for (const r of phone.values()) {
      merged.push({ id: `phone:${r.name}`, name: r.name, type: "From your phone", maker: "", model: "", firmware: "", battery: r.level, lowBattery: false });
    }
    return merged;
  }

  // Saves what a shortcut sent and answers with a sentence it can show as a notification.
  async receive(body: string, now = new Date()) {
    const { readings, unread } = parseReadings(body);
    this.store.setSetting("lastBody", body.slice(0, 4000));
    this.store.saveReadings(readings, now);
    await this.running;
    await this.poll(now);
    if (!readings.length) return "No battery levels found in what was sent.";
    const low = readings.filter(r => r.level <= this.lowPercent).map(r => `${r.name} ${r.level}%`);
    const skipped = unread.length ? ` ${unread.length} lines could not be read.` : "";
    return (low.length ? `Low batteries: ${low.join(", ")}.` : `All ${readings.length} batteries are above ${this.lowPercent}%.`) + skipped;
  }

  phoneStatus(now = new Date()) {
    const all = this.store.readings(now);
    return { count: all.length, last: all.map(r => r.at).sort().at(-1) ?? null };
  }

  phoneKey(create: () => string) {
    const existing = this.store.setting("phoneKey");
    if (existing) return existing;
    const key = create();
    this.store.setSetting("phoneKey", key);
    return key;
  }

  hasPhoneKey(test: (key: string) => boolean) {
    const key = this.store.setting("phoneKey");
    return key !== "" && test(key);
  }

  snapshot(now = new Date()) {
    return {
      updated: this.updated,
      rate: { ...rateAt(now), next: upcoming(now, 4) },
      chargers: this.chargers,
      totalKw: Math.round(this.chargers.reduce((sum, c) => sum + c.kw, 0) * 10) / 10,
      last24h: this.store.usageSince(new Date(now.getTime() - 86_400_000)),
      last30d: this.store.usageSince(new Date(now.getTime() - 30 * 86_400_000)),
      alerts: this.store.alerts(),
      homebridgeError: this.homebridgeError,
      phone: this.phoneStatus(now),
      devices: this.devices,
    };
  }
}

export type Snapshot = ReturnType<Hub["snapshot"]>;
