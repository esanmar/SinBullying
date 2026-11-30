import { sql } from '@vercel/postgres';
import bcrypt from 'bcryptjs';
import { timingSafeEqual } from 'node:crypto';
import { issueSession, verifyRequestOrigin, ensureSecurityTables, loginAttemptKey,
  isLoginThrottled, recordLoginFailure, clearLoginFailures } from '../lib/security.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!verifyRequestOrigin(req, res)) return;

  const { role } = req.body || {};
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = req.body?.password;
  if (!email || email.length > 254 || typeof password !== 'string' || !password || password.length > 1024) {
    return res.status(400).json({ error: 'Credenciales inválidas' });
  }

  try {
    await ensureSecurityTables();
    const attemptKey = loginAttemptKey(req, email);
    if (await isLoginThrottled(attemptKey)) {
      return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });
    }
    // --- 1. ADMIN (Variables de Entorno) ---
    if (role === 'admin') {
      const validAdminEmail = process.env.ADMIN_EMAIL;
      const validAdminPassword = process.env.ADMIN_PASSWORD;

      if (!validAdminEmail || !validAdminPassword) {
        return res.status(500).json({ error: "Error de configuración del servidor (Admin)." });
      }

      const expected = Buffer.from(validAdminPassword);
      const actual = Buffer.from(password);
      const passwordMatches = expected.length === actual.length && timingSafeEqual(expected, actual);
      if (email === validAdminEmail.trim().toLowerCase() && passwordMatches) {
        const user = {
          id: 'admin_master',
          name: 'Administrador',
          email: email,
          role: 'admin'
        };
        await issueSession(res, user);
        await clearLoginFailures(attemptKey);
        return res.status(200).json(user);
      } else {
        await recordLoginFailure(attemptKey);
        return res.status(401).json({ error: 'Credenciales incorrectas.' });
      }
    }

    // --- 2. USERS (Technician & Student) ---
    if (role === 'technician' || role === 'student') {
        // Buscar usuario en DB
        const { rows } = await sql`SELECT * FROM users WHERE LOWER(email) = ${email} AND role = ${role}`;
        
        if (rows.length === 0) {
            await recordLoginFailure(attemptKey);
            return res.status(401).json({ error: 'Credenciales incorrectas.' });
        }

        const user = rows[0];

        // Verificar contraseña
        if (!user.password) {
             // Caso legacy o registro incompleto
             return res.status(403).json({ error: "Este usuario no tiene contraseña configurada. Solicita un reset." });
        }

        const isValid = await bcrypt.compare(password, user.password);

        if (!isValid) {
            await recordLoginFailure(attemptKey);
            return res.status(401).json({ error: 'Credenciales incorrectas.' });
        }

        const sessionUser = {
            id: user.id,
            name: user.name,
            lastName: user.last_name,
            email: user.email,
            role: user.role,
            center: user.center,
            phone: user.phone
        };
        await issueSession(res, sessionUser);
        await clearLoginFailures(attemptKey);
        return res.status(200).json(sessionUser);
    }

    return res.status(400).json({ error: "Rol no soportado" });

  } catch (error) {
    console.error("Auth Error:", error);
    return res.status(500).json({ error: 'Error interno de autenticación.' });
  }
}
