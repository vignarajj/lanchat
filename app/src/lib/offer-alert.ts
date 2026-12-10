// Making a waiting offer noticeable: how long is left, the tab title, and an
// optional browser notification on computers.

export const NOTIFY_KEY = "lanchat.notify-files";

/** "4:05 left", counting whole seconds up so it never shows 0:00 early. */
export function timeLeft(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")} left`;
}

export function offerHeadline(from: string, count: number): string {
  return `${from || "Someone"} wants to send you ${count === 1 ? "a file" : `${count} files`}`;
}

/** Phones only allow notifications from a service worker, which this app has none of. */
export function canNotify(phone: boolean): boolean {
  return !phone && typeof Notification === "function";
}

export function notifyWanted(): boolean {
  try {
    return localStorage.getItem(NOTIFY_KEY) === "on" && Notification.permission === "granted";
  } catch {
    return false;
  }
}

/** Turning it on asks the browser first; returns whether it is now on. */
export async function setNotifyWanted(wanted: boolean): Promise<boolean> {
  const on = wanted && (await Notification.requestPermission()) === "granted";
  try {
    localStorage.setItem(NOTIFY_KEY, on ? "on" : "off");
  } catch {
    return false;
  }
  return on;
}

export function showNotification(title: string, body: string, tag: string): Notification | undefined {
  try {
    const notification = new Notification(title, { body, tag });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
    return notification;
  } catch {
    return undefined;
  }
}
