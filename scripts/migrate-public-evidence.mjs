import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { sql } from '@vercel/postgres';
import { put, get, del } from '@vercel/blob';

// No production writes occur without BOTH an explicit mode and backup confirmation.
// This script intentionally prints counts, never case identifiers or file URLs.
const mode = process.argv[2] || '--audit';
if (!['--audit', '--migrate', '--delete-public'].includes(mode)) {
  throw new Error('Uso: --audit | --migrate | --delete-public');
}
if (mode !== '--audit' && process.env.CONFIRM_VERIFIED_BACKUP !== 'YES') {
  throw new Error('Confirma previamente un respaldo verificable: CONFIRM_VERIFIED_BACKUP=YES');
}
const privateToken = process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
if (mode !== '--audit' && !privateToken) throw new Error('Falta PRIVATE_BLOB_READ_WRITE_TOKEN');
const publicToken = process.env.LEGACY_PUBLIC_BLOB_READ_WRITE_TOKEN;
if (mode === '--delete-public' && !publicToken) throw new Error('Falta LEGACY_PUBLIC_BLOB_READ_WRITE_TOKEN');

function isPublicBlob(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.endsWith('.public.blob.vercel-storage.com');
  } catch { return false; }
}

const sha256 = content => createHash('sha256').update(content).digest('hex');

async function readPrivate(url) {
  const response = await get(url, { access: 'private', token: privateToken, useCache: false });
  if (!response || response.statusCode !== 200) throw new Error('Evidencia privada inaccesible');
  const chunks = [];
  let size = 0;
  for await (const chunk of Readable.fromWeb(response.stream)) {
    size += chunk.length;
    if (size > 6 * 1024 * 1024) throw new Error('Evidencia privada demasiado grande');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.length || bytes.length > 6 * 1024 * 1024) throw new Error('Evidencia privada inválida');
  return bytes;
}

async function readPublic(url) {
  if (!isPublicBlob(url)) throw new Error('URL pública no autorizada');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error('No se pudo leer un adjunto público');
  const length = Number(response.headers.get('content-length') || 0);
  if (length > 6 * 1024 * 1024) throw new Error('Adjunto público demasiado grande');
  const chunks = [];
  let size = 0;
  for await (const chunk of Readable.fromWeb(response.body)) {
    size += chunk.length;
    if (size > 6 * 1024 * 1024) throw new Error('Adjunto público demasiado grande');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.length || bytes.length > 6 * 1024 * 1024) throw new Error('Adjunto público inválido');
  return { bytes, contentType: response.headers.get('content-type') || '' };
}

async function ensureMigrationTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS evidence_migrations (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID NOT NULL REFERENCES cases(id),
      old_url TEXT NOT NULL,
      new_evidence_id UUID NOT NULL REFERENCES evidence_uploads(id),
      deleted_public_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

const { rows: cases } = await sql`SELECT id, student_id, evidence_json FROM cases`;
const legacyCount = cases.reduce((count, item) => count +
  (Array.isArray(item.evidence_json) ? item.evidence_json : []).filter(x => isPublicBlob(x?.url)).length, 0);
if (mode === '--audit') {
  console.log(JSON.stringify({ cases: cases.length, publicEvidenceReferences: legacyCount }, null, 2));
  process.exit(0);
}

await ensureMigrationTable();
if (mode === '--migrate') {
  let migrated = 0;
  let failed = 0;
  for (const item of cases) {
    const oldFiles = Array.isArray(item.evidence_json) ? item.evidence_json : [];
    if (!oldFiles.some(file => isPublicBlob(file?.url))) continue;
    const newFiles = [];
    const migrations = [];
    try {
      for (const file of oldFiles) {
        if (!isPublicBlob(file?.url)) { newFiles.push(file); continue; }
        const { bytes, contentType: responseType } = await readPublic(file.url);
        const contentType = String(file.fileType || responseType).split(';')[0];
        const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
          'image/gif': 'gif', 'image/heic': 'heic', 'image/avif': 'avif', 'application/pdf': 'pdf' };
        if (!extensions[contentType]) throw new Error('Tipo de archivo no admitido');
        const pathname = `evidence/migrated/${randomUUID()}.${extensions[contentType]}`;
        const blob = await put(pathname, bytes, { access: 'private', token: privateToken, contentType });
        if (sha256(bytes) !== sha256(await readPrivate(blob.url))) throw new Error('Hash del archivo no coincide');
        const { rows } = await sql`
          INSERT INTO evidence_uploads (uploaded_by, blob_url, file_name, file_type, case_id)
          VALUES (${item.student_id}, ${blob.url}, ${String(file.fileName || 'evidencia').slice(0, 120)},
            ${contentType}, ${item.id}) RETURNING id
        `;
        newFiles.push({ id: rows[0].id, fileName: file.fileName || 'evidencia', fileType: contentType,
          url: `/api/evidence?id=${rows[0].id}` });
        migrations.push({ oldUrl: file.url, newId: rows[0].id });
      }
      const updated = await sql`
        UPDATE cases SET evidence_json=${JSON.stringify(newFiles)}::jsonb
        WHERE id=${item.id} AND evidence_json=${JSON.stringify(oldFiles)}::jsonb RETURNING id
      `;
      if (!updated.rows.length) throw new Error('Conflicto: el caso ha cambiado durante la migración');
      for (const m of migrations) {
        await sql`
          INSERT INTO evidence_migrations (case_id, old_url, new_evidence_id)
          VALUES (${item.id}, ${m.oldUrl}, ${m.newId})
        `;
      }
      migrated += migrations.length;
    } catch (error) {
      // Do not print sensitive identifiers. Abort this case without touching its old URLs.
      failed++;
      console.error('No se pudo migrar un caso:', error.message);
    }
  }
  console.log(JSON.stringify({ copiedAndVerified: migrated, failedCases: failed, remainingReferencesBeforeRescan: legacyCount - migrated }));
} else {
  // Delete only migrated URLs with no remaining case references, and only once
  // an operator has independently reviewed the new private evidence.
  const stillReferenced = new Set(cases.flatMap(item =>
    (Array.isArray(item.evidence_json) ? item.evidence_json : [])
      .filter(file => isPublicBlob(file?.url)).map(file => file.url)));
  const { rows: migrations } = await sql`
    SELECT old_url, new_evidence_id, deleted_public_at FROM evidence_migrations
    WHERE deleted_public_at IS NULL
  `;
  let deleted = 0;
  let skipped = 0;
  const seen = new Set();
  for (const migration of migrations) {
    if (seen.has(migration.old_url) || stillReferenced.has(migration.old_url)) { skipped++; continue; }
    seen.add(migration.old_url);
    const result = await sql`SELECT blob_url FROM evidence_uploads WHERE id=${migration.new_evidence_id}`;
    try {
      if (!result.rows.length) throw new Error('No consta evidencia privada');
      // Recheck byte integrity immediately before deleting the original copy.
      const original = await readPublic(migration.old_url);
      const privateBytes = await readPrivate(result.rows[0].blob_url);
      if (sha256(original.bytes) !== sha256(privateBytes)) throw new Error('Falló la integridad');
      await del(migration.old_url, { token: publicToken });
      await sql`UPDATE evidence_migrations SET deleted_public_at=NOW() WHERE old_url=${migration.old_url}`;
      deleted++;
    } catch {
      skipped++;
    }
  }
  console.log(JSON.stringify({ deletedPublicObjects: deleted, skipped }));
}
