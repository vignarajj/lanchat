// The app's name and logo (0.9). An admin can replace both.

import { BRAND_KEY, cleanBranding, DEFAULT_NAME, loadBranding, type Branding } from "./brand.ts";

class Brand {
  private custom = $state<Branding>(loadBranding());

  get name(): string {
    return this.custom.name ?? DEFAULT_NAME;
  }

  /** Null for the built-in mark. */
  get logo(): string | null {
    return this.custom.logo ?? null;
  }

  use(branding: Branding): void {
    this.custom = cleanBranding(branding);
    try {
      localStorage.setItem(BRAND_KEY, JSON.stringify(this.custom));
    } catch {
      // Blocked or full storage: the server says it again next time.
    }
  }
}

export const brand = new Brand();
