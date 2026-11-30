import nodemailer from 'nodemailer';

// Do not include incident details in email: they may be forwarded or exposed.
export async function notifyNewCase() {
  const to = process.env.ADMIN_EMAIL;
  const sender = process.env.SENDER_EMAIL || process.env.ADMIN_EMAIL || process.env.BREVO_USER;
  if (!to || !sender || !process.env.BREVO_USER || !process.env.BREVO_API_KEY) return;

  const transport = nodemailer.createTransport({
    host: 'smtp-relay.brevo.com', port: 587, secure: false,
    auth: { user: process.env.BREVO_USER, pass: process.env.BREVO_API_KEY },
    connectionTimeout: 10000
  });
  await transport.sendMail({
    from: `SinBullying <${sender}>`, to,
    subject: 'Nuevo reporte pendiente en SinBullying',
    text: 'Se ha recibido un nuevo reporte. Accede a SinBullying con tu cuenta de administrador para revisarlo.'
  });
}
