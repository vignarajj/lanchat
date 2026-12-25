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
export function certificateNotice(report: CertificateReport | undefined | null, managed = false): string[] {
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
  if (out.length > 0) out.push(managed ? "Ask the operator to renew the hostname certificate with its issuer." : "On the server computer run: pnpm gen:certs --if-needed. Devices need nothing.");
  return out;
}

/** An address people can open the app at, as the server reports it. */
export interface JoinAddressReport {
  address: string;
  url: string;
  covered: boolean;
}

export interface JoinAddressRow extends JoinAddressReport {
  /** Short words for the badge. */
  status: string;
}

/** Rows for the admin's "Where people join": addresses the certificate names first, the rest after. */
export function joinAddressRows(addresses: readonly JoinAddressReport[] | undefined | null): JoinAddressRow[] {
  const rows = (addresses ?? []).map((entry) => ({
    ...entry,
    status: entry.covered ? "Certificate OK" : "Browsers will show a warning",
  }));
  return [...rows.filter((row) => row.covered), ...rows.filter((row) => !row.covered)];
}

/**
 * What to say when the server computer has no network address. An address the certificate does not
 * name is already explained, with the command, by certificateNotice at the top of the screen.
 */
export function joinAddressNotes(addresses: readonly JoinAddressReport[] | undefined | null): string[] {
  return (addresses ?? []).length === 0 ? ["This computer has no network address, so nobody else can reach it. Connect it to the network."] : [];
}
