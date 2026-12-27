import type { Device } from "./homebridge.js";
import type { Charger } from "./wallconnector.js";
import { rateAt, upcoming } from "./rates.js";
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
    if (bridgeDown) {
      this.homebridgeError = devices.message;
      alerts.set("homebridge", `Homebridge is not answering: ${devices.message}`);
    } else {
      this.homebridgeError = "";
      const notes = this.sources.notes();
      this.devices = devices.map(device => ({ ...device, ...notes[device.name] }));
      const open = new Set(this.store.alerts().map(alert => alert.key));
      for (const device of this.devices) {
        this.store.seen(device.id, device.name, now);
        const level = device.battery;
        // Stays open until 5 points above the threshold, so it does not flap.
        const wasLow = open.has(`battery:${device.id}`);
        const low = device.lowBattery || (level !== null && level <= this.lowPercent + (wasLow ? 5 : 0));
        if (low) alerts.set(`battery:${device.id}`, `${device.name}: battery ${level === null ? "low" : `${level}%`}`);
      }
      for (const gone of this.store.missing(new Set(devices.map(d => d.id)), now)) {
        alerts.set(`missing:${gone.id}`, `${gone.name} disappeared from Homebridge`);
      }
    }
    this.chargers = chargers;
    const { cents } = rateAt(now);
    for (const charger of chargers) {
      if (!charger.online) alerts.set(`charger:${charger.name}`, `${charger.name} Wall Connector is not answering`);
      else this.store.meter(charger.name, charger.sessionKwh, cents, now);
    }
    // While Homebridge is down we can't tell whether device problems cleared, so keep them.
    const keep = (key: string) => bridgeDown && /^(battery|missing):/.test(key);
    for (const message of this.store.syncAlerts(alerts, keep, now)) this.sources.notify(message);
    this.updated = now.toISOString();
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
      devices: this.devices,
    };
  }
}

export type Snapshot = ReturnType<Hub["snapshot"]>;
