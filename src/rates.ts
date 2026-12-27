// Ontario Ultra-Low Overnight plan, energy price only (no delivery, rebate or tax).
// Prices are the OEB's from 1 November 2026. Update them each 1 November.
export const PRICES = { overnight: 3.7, weekend: 9.1, mid: 14.6, peak: 37.7 } as const;
export type Period = keyof typeof PRICES;
export const LABELS: Record<Period, string> = {
  overnight: "Ultra-low overnight", weekend: "Weekend off-peak", mid: "Mid-peak", peak: "On-peak",
};

const zone = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export function local(at: Date) {
  const part = Object.fromEntries(zone.formatToParts(at).map(p => [p.type, p.value]));
  return { year: +part.year, month: +part.month, day: +part.day, hour: +part.hour, minute: +part.minute };
}

const utc = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day));
const key = (date: Date) => date.toISOString().slice(0, 10);
const nthMonday = (year: number, month: number, nth: number) =>
  utc(year, month, 1 + ((8 - utc(year, month, 1).getUTCDay()) % 7) + 7 * (nth - 1));

function goodFriday(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(year, month, day - 2);
}

export function holidays(year: number): string[] {
  const may24 = utc(year, 5, 24);
  const victoria = utc(year, 5, 24 - ((may24.getUTCDay() + 6) % 7));
  const dates = [
    utc(year, 1, 1), nthMonday(year, 2, 3), goodFriday(year), victoria, utc(year, 7, 1),
    nthMonday(year, 8, 1), nthMonday(year, 9, 1), nthMonday(year, 10, 2), utc(year, 12, 25), utc(year, 12, 26),
  ];
  const taken = new Set<string>();
  for (const date of dates) {
    // A weekend holiday moves to the next weekday that is not already a holiday.
    while (date.getUTCDay() % 6 === 0 || taken.has(key(date))) date.setUTCDate(date.getUTCDate() + 1);
    taken.add(key(date));
  }
  return [...taken].sort();
}

export function periodAt(at: Date): Period {
  const { year, month, day, hour } = local(at);
  if (hour >= 23 || hour < 7) return "overnight";
  const date = utc(year, month, day);
  if (date.getUTCDay() % 6 === 0 || holidays(year).includes(key(date))) return "weekend";
  return hour >= 16 && hour < 21 ? "peak" : "mid";
}

export function rateAt(at: Date) {
  const period = periodAt(at);
  return { period, label: LABELS[period], cents: PRICES[period] };
}

export function nextChange(at: Date): Date {
  const period = periodAt(at);
  const step = 15 * 60_000;
  let time = Math.floor(at.getTime() / step) * step;
  for (let i = 0; i < 4 * 24 * 6; i++) {
    time += step;
    if (periodAt(new Date(time)) !== period) break;
  }
  return new Date(time);
}

export function upcoming(at: Date, count = 5) {
  const list = [];
  let from = at;
  for (let i = 0; i < count; i++) {
    from = nextChange(from);
    list.push({ from: from.toISOString(), ...rateAt(from) });
  }
  return list;
}
