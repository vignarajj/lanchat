// The current time, for labels that depend on the date. Reading it from markup
// also redraws that markup when the day changes, so "Today" does not stay on
// yesterday's messages in a tab left open overnight.

let day = $state(new Date().toDateString());

function check(): void {
  day = new Date().toDateString();
}

if (typeof document !== "undefined") {
  setInterval(check, 30_000);
  document.addEventListener("visibilitychange", check);
}

export function now(): number {
  void day;
  return Date.now();
}
