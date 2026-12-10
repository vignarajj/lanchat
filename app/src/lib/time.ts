// Times and dates as the chat shows them: a 12-hour clock, and a date that
// says more the older it gets.

const DAY_MS = 86_400_000;

/** Whole calendar days from `ts` to `now`. Rounding absorbs clock changes. */
function daysAgo(ts: number, now: number): number {
  const start = (value: number) => new Date(value).setHours(0, 0, 0, 0);
  return Math.round((start(now) - start(ts)) / DAY_MS);
}

function date(ts: number, now: number, options: Intl.DateTimeFormatOptions, locale?: string): string {
  const sameYear = new Date(ts).getFullYear() === new Date(now).getFullYear();
  return new Date(ts).toLocaleDateString(locale ?? [], sameYear ? options : { ...options, year: "numeric" });
}

export function clockTime(ts: number, locale?: string): string {
  return new Date(ts).toLocaleTimeString(locale ?? [], { hour: "numeric", minute: "2-digit", hourCycle: "h12" });
}

/** The separator between days inside a chat. */
export function dayLabel(ts: number, now: number, locale?: string): string {
  const days = daysAgo(ts, now);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return date(ts, now, { weekday: "long", month: "short", day: "numeric" }, locale);
}

/** The stamp beside a conversation in the list. */
export function listStamp(ts: number, now: number, locale?: string): string {
  if (!ts) return "";
  const days = daysAgo(ts, now);
  if (days <= 0) return clockTime(ts, locale);
  if (days === 1) return "Yesterday";
  if (days < 7) return new Date(ts).toLocaleDateString(locale ?? [], { weekday: "long" });
  return date(ts, now, { month: "short", day: "numeric" }, locale);
}
