import { randomUUID } from 'node:crypto';
import { put } from '@vercel/blob';
import { sql } from '@vercel/postgres';
import { ensureEvidenceTable, requireSession, verifyRequestOrigin } from '../lib/security.js';

export const config = { api: { bodyParser: false } };
const MAX_FILE_BYTES = 4 * 1024 * 1024;

function detectType(buffer) {
  if (buffer.subarray(0, 4).toString() === '%PDF') return ['application/pdf', 'pdf'];
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return ['image/jpeg', 'jpg'];
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ['image/png', 'png'];
  if (['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString())) return ['image/gif', 'gif'];
  if (buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return ['image/webp', 'webp'];
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!verifyRequestOrigin(req, res)) return;
  try {
    const user = await requireSession(req, res, ['student']);
    if (!user) return;
    const token = process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
    if (!token) return res.status(503).json({ error: 'Almacenamiento privado no configurado.' });

    // Enforce size on the stream; neither the name nor Content-Type are trusted.
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_FILE_BYTES) return res.status(413).json({ error: 'El archivo supera los 4 MB.' });
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    const detected = detectType(buffer);
    if (!detected || !size) return res.status(415).json({ error: 'Sólo se admiten imágenes y PDF.' });

    const [contentType, extension] = detected;
    const fileName = String(req.query.filename || 'adjunto')
      .replace(/[\\/\x00-\x1f\x7f]/g, '').slice(0, 120) || 'adjunto';
    const pathname = `evidence/${user.id}/${randomUUID()}.${extension}`;
    const blob = await put(pathname, buffer, { access: 'private', token, contentType });
    await ensureEvidenceTable();
    const { rows } = await sql`
      INSERT INTO evidence_uploads (uploaded_by, blob_url, file_name, file_type)
      VALUES (${String(user.id)}, ${blob.url}, ${fileName}, ${contentType}) RETURNING id
    `;
    return res.status(200).json({ id: rows[0].id, fileName, fileType: contentType,
      url: `/api/evidence?id=${rows[0].id}` });
  } catch (error) {
    console.error('Private upload error:', error);
    return res.status(500).json({ error: 'No se ha podido adjuntar el archivo.' });
  }
}
