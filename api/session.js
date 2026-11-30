import { findSession, publicUser, revokeSession, verifyRequestOrigin } from '../lib/security.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const session = await findSession(req);
      if (!session) return res.status(401).json({ error: 'Sesión caducada.' });
      return res.status(200).json(publicUser(session));
    }
    if (req.method === 'DELETE') {
      if (!verifyRequestOrigin(req, res)) return;
      await revokeSession(req, res);
      return res.status(200).json({ success: true });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Session error:', error);
    return res.status(500).json({ error: 'Error interno de sesión.' });
  }
}
