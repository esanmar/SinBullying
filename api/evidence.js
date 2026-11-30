import { Readable } from 'node:stream';
import { get } from '@vercel/blob';
import { sql } from '@vercel/postgres';
import { canReadCase, requireSession } from '../lib/security.js';

const isUuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const user = await requireSession(req, res);
    if (!user) return;
    const id = req.query.id;
    if (!isUuid(id)) return res.status(400).json({ error: 'Identificador inválido.' });
    const { rows } = await sql`SELECT * FROM evidence_uploads WHERE id=${id}`;
    if (!rows.length) return res.status(404).json({ error: 'Adjunto no encontrado.' });
    const file = rows[0];

    if (!file.case_id) {
      if (file.uploaded_by !== String(user.id) ||
          Date.now() - new Date(file.created_at).getTime() > 60 * 60 * 1000) {
        return res.status(403).json({ error: 'Acceso denegado.' });
      }
    } else {
      const result = await sql`SELECT student_id, assigned_technician_id FROM cases WHERE id=${file.case_id}`;
      if (!result.rows.length || !canReadCase(user, result.rows[0])) {
        return res.status(403).json({ error: 'Acceso denegado.' });
      }
    }

    const token = process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
    if (!token) return res.status(503).json({ error: 'Almacenamiento privado no configurado.' });
    const blob = await get(file.blob_url, { access: 'private', token });
    if (blob?.statusCode !== 200) return res.status(404).end();
    res.setHeader('Content-Type', file.file_type);
    res.setHeader('Content-Disposition', `${file.file_type === 'application/pdf' ? 'attachment' : 'inline'}; filename="evidence.${file.file_type.split('/')[1]}"`);
    Readable.fromWeb(blob.stream).pipe(res);
  } catch (error) {
    console.error('Evidence retrieval error:', error);
    if (!res.headersSent) return res.status(500).json({ error: 'No se pudo recuperar el adjunto.' });
    res.end();
  }
}
