// The last name and logo the server gave, kept in this browser so a reload
// shows them at once.

import { validAppName, validLogo } from "@protocol";

export const DEFAULT_NAME = "LAN Chat";
export const BRAND_KEY = "lanchat.brand.v1";

export interface Branding {
  name?: string;
  logo?: string;
}

export function cleanBranding(value: unknown): Branding {
  const { name, logo } = (value ?? {}) as Branding;
  return { ...(validAppName(name) ? { name } : {}), ...(validLogo(logo) ? { logo } : {}) };
}

export function loadBranding(storage: Pick<Storage, "getItem"> | null = globalThis.localStorage ?? null): Branding {
  try {
    return cleanBranding(JSON.parse(storage?.getItem(BRAND_KEY) ?? "null"));
  } catch {
    return {};
  }
}
