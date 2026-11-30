// Notifications are sent server-side after a verified case is created.
// Keeping this route disabled prevents arbitrary outbound-email requests.
export default function handler(_req, res) {
  return res.status(410).json({ error: 'Endpoint retirado.' });
}
