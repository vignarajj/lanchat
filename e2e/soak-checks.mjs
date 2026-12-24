// Every synthetic message has unique content. Compare against the send plan,
// not the union of copies (which cannot reveal a loss on every device).
export function auditDelivery(expected, copies) {
  const plan = new Set(expected);
  if (plan.size !== expected.length || !plan.size) throw new Error("Expected distinct, non-empty traffic");
  const ids = new Map();
  const issues = {};
  for (const [nick, rows] of Object.entries(copies)) {
    const seen = new Set();
    const seenIds = new Set();
    const counts = { missing: 0, unexpected: 0, duplicate: 0, inconsistentId: 0 };
    for (const [id, text] of rows) {
      if (!plan.has(text)) counts.unexpected++;
      if (seen.has(text) || seenIds.has(id)) counts.duplicate++;
      if (!id || (ids.has(text) && ids.get(text) !== id)) counts.inconsistentId++;
      if (!ids.has(text)) ids.set(text, id);
      seen.add(text);
      seenIds.add(id);
    }
    for (const text of plan) if (!seen.has(text)) counts.missing++;
    if (Object.values(counts).some(Boolean)) issues[nick] = counts;
  }
  if (!Object.keys(copies).length) throw new Error("No group members");
  return { sent: expected.length, held: ids.size, issues };
}
