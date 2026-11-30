import { sql } from '@vercel/postgres';

// Read-only report. Intentionally does not log filenames, case IDs or URLs.
const { rows } = await sql`SELECT evidence_json FROM cases`;
let total = 0;
let publicFiles = 0;
let casesWithPublicFiles = 0;
for (const row of rows) {
  const files = Array.isArray(row.evidence_json) ? row.evidence_json : [];
  total += files.length;
  const count = files.filter(file => {
    try {
      const url = new URL(file.url);
      return url.protocol === 'https:' && url.hostname.endsWith('.public.blob.vercel-storage.com');
    } catch { return false; }
  }).length;
  publicFiles += count;
  if (count) casesWithPublicFiles++;
}
console.log(JSON.stringify({ totalCases: rows.length, totalEvidence: total,
  publicEvidence: publicFiles, casesWithPublicEvidence: casesWithPublicFiles }, null, 2));
