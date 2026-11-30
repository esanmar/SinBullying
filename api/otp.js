import { randomInt } from 'node:crypto';
import { sql } from '@vercel/postgres';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';
import { requireSession, verifyRequestOrigin } from '../lib/security.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!verifyRequestOrigin(req, res)) return;
  try {
    const user = await requireSession(req, res, ['student']);
    if (!user) return;
    const { action } = req.body || {};
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) {
      return res.status(400).json({ error: 'Correo inválido.' });
    }
    await sql`ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS session_hash TEXT`;
    await sql`ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0`;

    if (action === 'request') {
      // A session may request at most one code per minute, regardless of email.
      const allowed = await sql`
        UPDATE user_sessions SET otp_requested_at=NOW()
        WHERE token_hash=${user.tokenHash} AND
          (otp_requested_at IS NULL OR otp_requested_at < NOW() - INTERVAL '60 seconds')
        RETURNING token_hash
      `;
      if (!allowed.rows.length) return res.status(429).json({ error: 'Espera un minuto antes de solicitar otro código.' });

      const generatedCode = String(randomInt(100000, 1000000));
      const codeHash = await bcrypt.hash(generatedCode, 10);
      const expiresAt = new Date(Date.now() + 10 * 60000).toISOString();
      await sql`DELETE FROM otp_codes WHERE session_hash=${user.tokenHash}`;
      await sql`
        INSERT INTO otp_codes (email, code, expires_at, session_hash, attempts)
        VALUES (${email}, ${codeHash}, ${expiresAt}, ${user.tokenHash}, 0)
      `;
      const sender = process.env.SENDER_EMAIL || process.env.ADMIN_EMAIL || process.env.BREVO_USER;
      if (!sender || !process.env.BREVO_USER || !process.env.BREVO_API_KEY) {
        return res.status(503).json({ error: 'Correo no configurado.' });
      }
      const transport = nodemailer.createTransport({
        host: 'smtp-relay.brevo.com', port: 587, secure: false,
        auth: { user: process.env.BREVO_USER, pass: process.env.BREVO_API_KEY },
        connectionTimeout: 10000
      });
      await transport.sendMail({
        from: `SinBullying <${sender}>`, to: email,
        subject: 'Código de verificación de SinBullying',
        text: `Tu código de verificación es ${generatedCode}. Caduca en 10 minutos.`
      });
      return res.status(200).json({ message: 'Código enviado.' });
    }

    if (action === 'verify') {
      const code = req.body?.code;
      if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: 'Código inválido.' });
      }
      const { rows } = await sql`
        SELECT id, code FROM otp_codes
        WHERE email=${email} AND session_hash=${user.tokenHash} AND expires_at > NOW() AND attempts < 5
        ORDER BY created_at DESC LIMIT 1
      `;
      if (!rows.length) return res.status(400).json({ error: 'Código inválido o caducado.' });
      const increment = await sql`
        UPDATE otp_codes SET attempts=attempts+1 WHERE id=${rows[0].id} AND attempts < 5 RETURNING id
      `;
      if (!increment.rows.length || !(await bcrypt.compare(code, rows[0].code))) {
        return res.status(400).json({ error: 'Código inválido o caducado.' });
      }
      await sql`DELETE FROM otp_codes WHERE id=${rows[0].id}`;
      const verifiedUntil = new Date(Date.now() + 10 * 60000).toISOString();
      await sql`
        UPDATE user_sessions SET verified_email=${email}, verified_until=${verifiedUntil}
        WHERE token_hash=${user.tokenHash}
      `;
      return res.status(200).json({ valid: true });
    }
    return res.status(400).json({ error: 'Acción desconocida.' });
  } catch (error) {
    console.error('OTP error:', error);
    return res.status(500).json({ error: 'Error interno de verificación.' });
  }
}
