// Battery levels sent in by a shortcut, for devices Homebridge cannot see.
export interface Reading { name: string; level: number }

const trim = (text: string) => text.replace(/^[\s,:;|=()[\]•\-–—]+|[\s,:;|=([\]•\-–—]+$/g, "").trim();

// One device per line: "Name: 45%", "Name 45%", "45% Name" or "Name, 45".
export function parseReadings(body: string) {
  const readings: Reading[] = [], unread: string[] = [];
  for (const line of body.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    const percent = line.match(/(\d{1,3})(?:\.\d+)?\s*%/);
    const plain = percent ? null : line.match(/^(.*?)[:,|=\t]\s*(\d{1,3})$/);
    const level = Number(percent?.[1] ?? plain?.[2] ?? NaN);
    const name = trim(percent ? line.replace(percent[0], " ").replace(/\s+/g, " ") : plain?.[1] ?? "");
    if (name && level <= 100) readings.push({ name: name.slice(0, 120), level });
    else unread.push(line);
  }
  return { readings: readings.slice(0, 500), unread };
}
