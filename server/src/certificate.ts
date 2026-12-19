// What the server's own certificate says about itself: when it ends, and which addresses it covers.
// A certificate that ends, or that does not name the address people type, makes every browser show a
// warning and stops anyone joining, so the operator is told early (log, /health, admin screen).

import { X509Certificate } from "node:crypto";

export interface CertificateStatus {
  /** When the certificate stops being valid, ISO 8601. */
  expires: string;
  /** Whole days left; negative once it has ended. */
  daysLeft: number;
  /** Server addresses (IPv4) that the certificate does not name. */
  missingAddresses: string[];
  /** True when every address given is named. */
  coversAddresses: boolean;
}

/** Days before the end at which people are told to renew. */
export const RENEW_WARNING_DAYS = 14;

/** Status of the first certificate in a PEM file. Throws if the file holds none. */
export function certificateStatus(pem: Buffer | string, addresses: readonly string[], now: Date = new Date()): CertificateStatus {
  const cert = new X509Certificate(pem);
  const names = (cert.subjectAltName ?? "").split(",").map((entry) => entry.trim());
  const missingAddresses = addresses.filter((address) => !names.includes(`IP Address:${address}`));
  return {
    expires: new Date(cert.validTo).toISOString(),
    daysLeft: Math.floor((new Date(cert.validTo).getTime() - now.getTime()) / 86_400_000),
    missingAddresses,
    coversAddresses: missingAddresses.length === 0,
  };
}

/** One address people can open the app at, and whether the certificate names it. */
export interface JoinAddress {
  address: string;
  /** What to type or scan: https://<address>:<port>. */
  url: string;
  /** False: browsers opening this address show a warning until the certificate is renewed. */
  covered: boolean;
}

/** The server's own addresses as people would open them, each marked with whether the certificate names it. */
export function joinAddresses(pem: Buffer | string, addresses: readonly string[], port: number): JoinAddress[] {
  const names = (new X509Certificate(pem).subjectAltName ?? "").split(",").map((entry) => entry.trim());
  return [...new Set(addresses)].map((address) => ({
    address,
    url: `https://${address}:${port}`,
    covered: names.includes(`IP Address:${address}`),
  }));
}

/** What to tell the operator, in plain words; empty when all is well. */
export function certificateWarnings(status: CertificateStatus): string[] {
  const out: string[] = [];
  if (status.daysLeft < 0) out.push(`The certificate ended ${-status.daysLeft} day${status.daysLeft === -1 ? "" : "s"} ago. Browsers refuse it.`);
  else if (status.daysLeft <= RENEW_WARNING_DAYS) out.push(`The certificate ends in ${status.daysLeft} day${status.daysLeft === 1 ? "" : "s"}.`);
  if (!status.coversAddresses) out.push(`The certificate does not name ${status.missingAddresses.join(", ")}. Browsers opening the app there show a warning.`);
  if (out.length > 0) out.push("Renew it with: pnpm gen:certs --if-needed (the server picks the new one up within hours, or on SIGHUP).");
  return out;
}
