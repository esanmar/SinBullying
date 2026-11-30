import { sql } from '@vercel/postgres';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';
import { createHash, randomBytes } from 'node:crypto';
import { ensureSecurityTables, verifyRequestOrigin } from '../lib/security.js';

// Configuración del envío de recuperaciones por correo.
const transporter = nodemailer.createTransport({
  host: 'smtp-relay.brevo.com',
  port: 587,
  secure: false,
  auth: {
    user: process.env.BREVO_USER,
    pass: process.env.BREVO_API_KEY,
  },
  logger: false,
  debug: false,
  connectionTimeout: 10000,
  greetingTimeout: 5000,
  socketTimeout: 10000
});

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!verifyRequestOrigin(req, res)) return;

  const { action, email, token, newPassword } = req.body || {};
  if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Correo inválido.' });
  }
  const normalizedEmail = email.trim().toLowerCase();

  try {
    // 1. SOLICITAR RECUPERACIÓN
    if (action === 'request') {
        await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_requested_at TIMESTAMPTZ`;
        const { rows } = await sql`SELECT id FROM users WHERE LOWER(email) = ${normalizedEmail}`;
        
        // Si el usuario existe, procesamos
        if (rows.length > 0) {
            const sendAllowed = await sql`
                UPDATE users SET reset_requested_at=NOW()
                WHERE id=${rows[0].id} AND
                  (reset_requested_at IS NULL OR reset_requested_at < NOW() - INTERVAL '5 minutes')
                RETURNING id
            `;
            if (!sendAllowed.rows.length) return res.status(200).json({ message: 'Instrucciones enviadas si el correo existe.' });
            const resetToken = randomBytes(32).toString('hex');
            const resetTokenHash = createHash('sha256').update(resetToken).digest('hex');
            const expires = new Date(Date.now() + 3600000); // 1 hora

            await sql`
                UPDATE users 
                SET reset_token = ${resetTokenHash}, reset_token_expires = ${expires.toISOString()}
                WHERE id = ${rows[0].id}
            `;

            const appOrigin = process.env.APP_ORIGIN;
            if (!appOrigin || !/^https:\/\/[^/]+$/.test(appOrigin)) {
              throw new Error('APP_ORIGIN debe configurarse para enviar recuperaciones.');
            }
            const resetLink = `${appOrigin}/#/reset-password?token=${encodeURIComponent(resetToken)}&email=${encodeURIComponent(normalizedEmail)}`;
            
            // Determinar remitente: SENDER_EMAIL > ADMIN_EMAIL > BREVO_USER
            const sender = process.env.SENDER_EMAIL || process.env.ADMIN_EMAIL || process.env.BREVO_USER;

            try {
                await transporter.sendMail({
                    from: `"SinBullying Soporte" <${sender}>`,
                    to: normalizedEmail,
                    subject: 'Restablecer contraseña',
                    html: `
                        <div style="font-family: sans-serif; padding: 20px;">
                            <h2>Recuperación de Contraseña</h2>
                            <p>Has solicitado restablecer tu contraseña. Haz clic en el siguiente botón:</p>
                            <a href="${resetLink}" style="background-color: #2563eb; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block; margin-top: 10px;">
                                Restablecer Contraseña
                            </a>
                            <p style="margin-top: 20px; font-size: 12px; color: #666;">Este enlace expira en 1 hora.</p>
                            <p style="font-size: 12px; color: #999;">Si no has solicitado esto, puedes ignorar este correo.</p>
                        </div>
                    `
                });
                console.log('[PASSWORD] Email de recuperación enviado.');
            } catch (mailError) {
                console.error("[PASSWORD] ERROR FATAL SMTP:", mailError);
                throw new Error(`Fallo SMTP: ${mailError.message}`);
            }
        }
        
        // Siempre devolvemos éxito por seguridad (user enumeration prevention)
        return res.status(200).json({ message: 'Instrucciones enviadas si el email existe.' });
    }

    // 2. EJECUTAR RESET
    if (action === 'reset') {
        if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token) ||
            typeof newPassword !== 'string' || newPassword.length < 10 || newPassword.length > 128) {
            return res.status(400).json({ error: 'Datos incompletos' });
        }

        await ensureSecurityTables();

        const resetTokenHash = createHash('sha256').update(token).digest('hex');
        const { rows } = await sql`
            SELECT id FROM users 
            WHERE LOWER(email) = ${normalizedEmail}
            AND reset_token IN (${resetTokenHash}, ${token})
            AND reset_token_expires > NOW()
        `;

        if (rows.length === 0) {
            return res.status(400).json({ error: 'Token inválido o expirado' });
        }

        const salt = await bcrypt.genSalt(12);
        const hashedPassword = await bcrypt.hash(newPassword, salt);

        await sql`
            UPDATE users 
            SET password = ${hashedPassword}, reset_token = NULL, reset_token_expires = NULL
            WHERE id = ${rows[0].id}
        `;
        await sql`DELETE FROM user_sessions WHERE user_id = ${String(rows[0].id)}`;

        return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: 'Acción desconocida' });

  } catch (error) {
    console.error("[Password Reset Error]:", error);
    return res.status(500).json({ error: 'Error interno de recuperación.' });
  }
}
