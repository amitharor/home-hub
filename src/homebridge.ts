export interface Device {
  id: string; name: string; type: string; maker: string; model: string; firmware: string;
  battery: number | null; lowBattery: boolean;
}

interface Accessory {
  uniqueId: string; serviceName?: string; humanType?: string; type?: string;
  values?: Record<string, unknown>;
  accessoryInformation?: Record<string, unknown>;
}

export function toDevice(accessory: Accessory): Device {
  const values = accessory.values ?? {};
  const info = accessory.accessoryInformation ?? {};
  const level = values.BatteryLevel;
  return {
    id: accessory.uniqueId,
    name: accessory.serviceName || "Unnamed",
    type: accessory.humanType || accessory.type || "Unknown",
    maker: String(info.Manufacturer ?? ""),
    model: String(info.Model ?? ""),
    firmware: String(info["Firmware Revision"] ?? ""),
    battery: typeof level === "number" ? level : null,
    lowBattery: Number(values.StatusLowBattery ?? 0) === 1,
  };
}

export class Homebridge {
  private token = "";
  constructor(private url: string, private username: string, private password: string) {}

  private async login() {
    const response = await fetch(`${this.url}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: this.username, password: this.password }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Homebridge sign-in failed (HTTP ${response.status}). Check .env.`);
    this.token = ((await response.json()) as { access_token: string }).access_token;
  }

  async devices(): Promise<Device[]> {
    if (!this.token) await this.login();
    const get = () => fetch(`${this.url}/api/accessories`, {
      headers: { authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(20_000),
    });
    let response = await get();
    if (response.status === 401) { await this.login(); response = await get(); }
    if (!response.ok) throw new Error(`Homebridge returned HTTP ${response.status}`);
    return ((await response.json()) as Accessory[]).map(toDevice);
  }
}
