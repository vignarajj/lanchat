// What the server's own certificate says about itself: when it ends, and which addresses it covers.
// A certificate that ends, or that does not name the address people type, makes every browser show a
// warning and stops anyone joining, so the operator is told early (log, /health, admin screen).

import { X509Certificate } from "node:crypto";
import { isIP } from "node:net";

/** A single operator-selected DNS name. No userinfo, schemes, ports or IP literals. */
export function joinHostname(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const host = value.toLowerCase();
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2 || !/^[a-z]/.test(labels.at(-1)!) ||
      labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("LANCHAT_HOSTNAME must be a DNS name such as chat.example.com, without a scheme or port.");
  }
  return host;
}

function covers(cert: X509Certificate, address: string): boolean {
  return isIP(address) ? !!cert.checkIP(address) :
    !!cert.checkHost(address, { subject: "never", partialWildcards: false });
}

/** Check the leaf on startup and reload. Client trust is still verified by each browser. */
export function checkHostnameCertificate(pem: Buffer, host: string, now = Date.now()): void {
  const cert = new X509Certificate(pem);
  if (!covers(cert, host)) throw new Error("Certificate does not cover " + host);
  if (now < Date.parse(cert.validFrom) || now >= Date.parse(cert.validTo))
    throw new Error("Certificate is outside its validity period for " + host);
}

export interface CertificateStatus {
  /** When the certificate stops being valid, ISO 8601. */
  expires: string;
  /** Whole days left; negative once it has ended. */
  daysLeft: number;
  /** Server addresses (IP or DNS) that the certificate does not name. */
  missingAddresses: string[];
  /** True when every address given is named. */
  coversAddresses: boolean;
}

/** Days before the end at which people are told to renew. */
export const RENEW_WARNING_DAYS = 14;

/** Status of the first certificate in a PEM file. Throws if the file holds none. */
export function certificateStatus(pem: Buffer | string, addresses: readonly string[], now: Date = new Date()): CertificateStatus {
  const cert = new X509Certificate(pem);
  const missingAddresses = addresses.filter((address) => !covers(cert, address));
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
  const cert = new X509Certificate(pem);
  return [...new Set(addresses)].map((address) => ({
    address,
    url: `https://${address}:${port}`,
    covered: covers(cert, address),
  }));
}

/** What to tell the operator, in plain words; empty when all is well. */
export function certificateWarnings(status: CertificateStatus, managed = false): string[] {
  const out: string[] = [];
  if (status.daysLeft < 0) out.push(`The certificate ended ${-status.daysLeft} day${status.daysLeft === -1 ? "" : "s"} ago. Browsers refuse it.`);
  else if (status.daysLeft <= RENEW_WARNING_DAYS) out.push(`The certificate ends in ${status.daysLeft} day${status.daysLeft === 1 ? "" : "s"}.`);
  if (!status.coversAddresses) out.push(`The certificate does not name ${status.missingAddresses.join(", ")}. Browsers opening the app there show a warning.`);
  if (out.length > 0) out.push(managed ? "Renew the hostname certificate through its issuer and replace the full chain and key." : "Renew it with: pnpm gen:certs --if-needed (the server picks the new one up within hours, or on SIGHUP).");
  return out;
}
