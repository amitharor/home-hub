// Read-only MCP server. It asks the running hub, so the two never disagree.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { Snapshot } from "./hub.js";

const url = process.env.HUB_URL ?? "http://localhost:4680";
const key = process.env.API_KEY ?? "";

async function snapshot(): Promise<Snapshot> {
  const headers: Record<string, string> = { authorization: `Bearer ${key}` };
  const response = await fetch(`${url}/api/snapshot`, { headers, signal: AbortSignal.timeout(10_000) })
    .catch(() => { throw new Error(`The home hub is not running at ${url}. Check that the container is running.`); });
  if (!response.ok) throw new Error(`The home hub returned HTTP ${response.status}`);
  return (await response.json()) as Snapshot;
}

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const server = new McpServer({ name: "home-hub", version: "0.1.0" });
const readOnly = { readOnlyHint: true };

server.registerTool("get_overview", { description: "Alerts, current electricity rate and charging power.", annotations: readOnly },
  async () => { const s = await snapshot(); return text({ updated: s.updated, alerts: s.alerts, rate: s.rate, totalKw: s.totalKw, devices: s.devices.length, homebridgeError: s.homebridgeError }); });

server.registerTool("list_devices", {
  description: "Homebridge devices with battery, maker, model, firmware and your notes. Optionally filter by text.",
  inputSchema: { search: z.string().optional() }, annotations: readOnly,
}, async ({ search }) => {
  const s = await snapshot();
  const want = (search ?? "").toLowerCase();
  return text(s.devices.filter(d => JSON.stringify(d).toLowerCase().includes(want)));
});

server.registerTool("get_charging", { description: "Wall Connector status, and energy and cost for the last 24 hours and 30 days.", annotations: readOnly },
  async () => { const s = await snapshot(); return text({ chargers: s.chargers, last24h: s.last24h, last30d: s.last30d }); });

await server.connect(new StdioServerTransport());
