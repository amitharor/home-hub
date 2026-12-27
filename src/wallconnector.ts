export interface Charger {
  name: string; online: boolean; state: "charging" | "plugged in" | "empty" | "not answering";
  amps: number; volts: number; kw: number; sessionKwh: number; handleC: number | null;
  alerts: string[]; error?: string;
}

export function toCharger(name: string, vitals: Record<string, any>): Charger {
  const amps = Number(vitals.vehicle_current_a) || 0;
  const volts = Number(vitals.grid_v) || 0;
  const charging = Boolean(vitals.contactor_closed) && amps > 1;
  return {
    name, online: true,
    state: charging ? "charging" : vitals.vehicle_connected ? "plugged in" : "empty",
    amps: charging ? amps : 0, volts,
    kw: charging ? Math.round(amps * volts / 100) / 10 : 0,
    sessionKwh: (Number(vitals.session_energy_wh) || 0) / 1000,
    handleC: typeof vitals.handle_temp_c === "number" ? vitals.handle_temp_c : null,
    alerts: (vitals.current_alerts ?? []).map(String),
  };
}

export async function readCharger(name: string, address: string): Promise<Charger> {
  try {
    const base = address.startsWith("http") ? address : `http://${address}`;
    const response = await fetch(`${base}/api/1/vitals`, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // Some firmware writes "nan", which is not valid JSON.
    const text = (await response.text()).replace(/:\s*-?nan\b/gi, ":null");
    return toCharger(name, JSON.parse(text));
  } catch (error) {
    return {
      name, online: false, state: "not answering", amps: 0, volts: 0, kw: 0, sessionKwh: 0,
      handleC: null, alerts: [], error: (error as Error).message,
    };
  }
}
