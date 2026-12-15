// What the admin is told about the server's certificate (server/src/certificate.ts reports it).
// Nothing is shown while it is healthy: an expired certificate stops everyone, so a warning that
// is always visible would only be ignored.

export interface CertificateReport {
  expires: string;
  daysLeft: number;
  missingAddresses: string[];
  coversAddresses: boolean;
}

/** Days before the end at which the admin is told. */
export const CERTIFICATE_WARN_DAYS = 14;

/** Plain sentences for the admin; empty when the certificate is fine or unknown. */
export function certificateNotice(report: CertificateReport | undefined | null): string[] {
  if (!report) return [];
  const out: string[] = [];
  if (report.daysLeft < 0) {
    out.push("The server's certificate has ended. People see a browser warning and cannot join.");
  } else if (report.daysLeft <= CERTIFICATE_WARN_DAYS) {
    out.push(`The server's certificate ends in ${report.daysLeft} day${report.daysLeft === 1 ? "" : "s"}.`);
  }
  if (!report.coversAddresses && report.missingAddresses.length > 0) {
    out.push(`The certificate does not name ${report.missingAddresses.join(", ")}, so people opening the app there see a warning.`);
  }
  if (out.length > 0) out.push("On the server computer run: pnpm gen:certs --if-needed. Devices need nothing.");
  return out;
}
