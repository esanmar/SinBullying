import { sql } from '@vercel/postgres';
import bcrypt from 'bcryptjs';
import { findSession, requireSession, verifyRequestOrigin } from '../lib/security.js';

const toPublic = (u: any) => ({
  id: u.id, name: u.name, lastName: u.last_name, email: u.email,
  role: u.role, phone: u.phone, center: u.center
});

const isUuid = (value: unknown) => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export default async function handler(req: any, res: any) {
  try {
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) {
      return res.status(405).json({ error: 'Method not allowed' });
    }
    if (!verifyRequestOrigin(req, res)) return;
    // Registration is public, every other operation requires a server session.
    const user = req.method === 'POST' ? await findSession(req) : await requireSession(req, res);
    if (req.method !== 'POST' && !user) return;

    if (req.method === 'GET') {
      if (user.role === 'student') {
        if (req.query.role !== 'technician') return res.status(403).json({ error: 'Acceso denegado.' });
        const { rows } = await sql`
          SELECT DISTINCT u.id, u.name, u.last_name, u.email, u.role, u.phone, u.center
          FROM users u JOIN cases c ON c.assigned_technician_id = u.id
          WHERE c.student_id = ${String(user.id)} AND u.role = 'technician'
        `;
        return res.status(200).json(rows.map(toPublic));
      }
      if (user.role === 'technician') {
        return res.status(200).json([toPublic({
          id: user.id, name: user.name, last_name: user.lastName, email: user.email,
          role: user.role, phone: user.phone, center: user.center
        })]);
      }
      const role = req.query.role;
      const result = role
        ? await sql`SELECT id, name, last_name, email, role, phone, center FROM users WHERE role = ${role}`
        : await sql`SELECT id, name, last_name, email, role, phone, center FROM users`;
      return res.status(200).json(result.rows.map(toPublic));
    }

    if (req.method === 'POST') {
      const data = req.body || {};
      const role = user?.role === 'admin' && data.role === 'technician' ? 'technician' : 'student';
      if (data.role && data.role !== role) return res.status(403).json({ error: 'Rol no permitido.' });
      const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
      if (!email || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email) ||
          typeof data.name !== 'string' || !data.name.trim() || data.name.length > 120 ||
          typeof data.password !== 'string' || data.password.length < 10 || data.password.length > 128) {
        return res.status(400).json({ error: 'Nombre, correo y contraseña de al menos 10 caracteres son obligatorios.' });
      }
      const existing = await sql`SELECT id FROM users WHERE LOWER(email) = ${email}`;
      if (existing.rows.length) return res.status(409).json({ error: 'El correo ya está registrado.' });
      const password = await bcrypt.hash(data.password, 12);
      const { rows } = await sql`
        INSERT INTO users (name, last_name, email, password, role, phone, center)
        VALUES (${data.name.trim()}, ${role === 'technician' ? data.lastName || '' : ''},
          ${email}, ${password}, ${role}, ${role === 'technician' ? data.phone || '' : ''},
          ${role === 'technician' ? data.center || '' : ''})
        RETURNING id, name, last_name, email, role, phone, center
      `;
      return res.status(201).json(toPublic(rows[0]));
    }

    const data = req.body || {};
    const id = req.method === 'DELETE' ? req.query.id : data.id;
    if (!isUuid(id)) return res.status(400).json({ error: 'Identificador inválido.' });
    const target = await sql`SELECT id, role FROM users WHERE id = ${id}`;
    if (!target.rows.length) return res.status(404).json({ error: 'Usuario no encontrado.' });
    const isAdminEditingTech = user.role === 'admin' && target.rows[0].role === 'technician';
    const isOwnProfile = user.id === id;
    if (!isAdminEditingTech && !isOwnProfile) return res.status(403).json({ error: 'Acceso denegado.' });

    if (req.method === 'DELETE') {
      if (!isAdminEditingTech) return res.status(403).json({ error: 'Acceso denegado.' });
      await sql`UPDATE cases SET assigned_technician_id = NULL, status = 'pendiente' WHERE assigned_technician_id = ${id}`;
      await sql`DELETE FROM user_sessions WHERE user_id = ${id}`;
      await sql`DELETE FROM users WHERE id = ${id}`;
      return res.status(200).json({ success: true });
    }

    const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 120) : null;
    const lastName = typeof data.lastName === 'string' ? data.lastName.slice(0, 120) : null;
    const phone = typeof data.phone === 'string' ? data.phone.slice(0, 40) : null;
    const center = isAdminEditingTech && typeof data.center === 'string' ? data.center.slice(0, 120) : null;
    const email = isAdminEditingTech && typeof data.email === 'string' ? data.email.trim().toLowerCase() : null;
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Correo inválido.' });
    let passwordHash: string | null = null;
    if (data.password) {
      if (typeof data.password !== 'string' || data.password.length < 10 || data.password.length > 128) {
        return res.status(400).json({ error: 'La contraseña debe tener entre 10 y 128 caracteres.' });
      }
      passwordHash = await bcrypt.hash(data.password, 12);
    }
    const { rows } = await sql`
      UPDATE users SET
        name = COALESCE(${name}, name), last_name = COALESCE(${lastName}, last_name),
        phone = COALESCE(${phone}, phone), center = COALESCE(${center}, center),
        email = COALESCE(${email}, email), password = COALESCE(${passwordHash}, password)
      WHERE id = ${id} RETURNING id, name, last_name, email, role, phone, center
    `;
    if (passwordHash) await sql`DELETE FROM user_sessions WHERE user_id = ${id} AND token_hash != ${user.tokenHash}`;
    return res.status(200).json(toPublic(rows[0]));
  } catch (error) {
    console.error('Users API error:', error);
    return res.status(500).json({ error: 'Error interno.' });
  }
}
