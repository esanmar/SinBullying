import { sql } from '@vercel/postgres';
import sanitizeHtml from 'sanitize-html';
import { canReadCase, canManageCase, requireSession, verifyRequestOrigin } from '../lib/security.js';
import { notifyNewCase } from '../lib/notify.js';

const isUuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const cleanActions = html => sanitizeHtml(html || '', {
  allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'ol', 'ul', 'li', 'blockquote', 'a'],
  allowedAttributes: { a: ['href', 'target', 'rel'] },
  allowedSchemes: ['http', 'https', 'mailto']
});

// Legacy reports may contain untrusted URLs saved before access checks existed.
// Render only known public-store URLs or the new authenticated evidence endpoint.
export function safeEvidence(items) {
  if (!Array.isArray(items)) return [];
  return items.filter(file => file && typeof file === 'object').flatMap(file => {
    const url = file.url;
    const id = file.id;
    const privatePath = isUuid(id) && url === `/api/evidence?id=${id}`;
    let legacyPath = false;
    try {
      const parsed = new URL(url);
      legacyPath = parsed.protocol === 'https:' &&
        parsed.hostname.endsWith('.public.blob.vercel-storage.com') && !parsed.username && !parsed.password;
    } catch { /* relative endpoints are handled above */ }
    if (!privatePath && !legacyPath) return [];
    return [{ ...(privatePath ? { id } : {}), url,
      fileName: String(file.fileName || 'Evidencia').slice(0, 120),
      fileType: String(file.fileType || '').slice(0, 80) }];
  }).slice(0, 3);
}

const casePayload = row => ({
  id: row.id, studentId: row.student_id, description: row.description,
  dateOfIncident: row.date_of_incident, location: row.location,
  involvedPeople: row.involved_people, contactEmail: row.contact_email,
  contactPhone: row.contact_phone, status: row.status,
  adminNotes: row.admin_notes, assignedTechnicianId: row.assigned_technician_id,
  evidence: safeEvidence(row.evidence_json), technicianActions: cleanActions(row.technician_actions),
  studentNotes: row.student_notes, createdAt: row.created_at, updatedAt: row.updated_at
});

const validStatuses = ['pendiente', 'revision', 'resuelto'];
const cleanText = (value, max = 5000) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!['GET', 'POST', 'PUT'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
    if (!verifyRequestOrigin(req, res)) return;
    const user = await requireSession(req, res);
    if (!user) return;

    if (req.method === 'GET') {
      const logCaseId = req.query.logsForCaseId;
      if (logCaseId) {
        if (!isUuid(logCaseId)) return res.status(400).json({ error: 'Caso inválido.' });
        const found = await sql`SELECT student_id, assigned_technician_id FROM cases WHERE id = ${logCaseId}`;
        if (!found.rows.length) return res.status(404).json({ error: 'Caso no encontrado.' });
        if (!canReadCase(user, found.rows[0])) return res.status(403).json({ error: 'Acceso denegado.' });
        const { rows } = await sql`SELECT * FROM case_audit_logs WHERE case_id = ${logCaseId} ORDER BY timestamp DESC`;
        return res.status(200).json(rows.map(r => ({
          id: r.id, caseId: r.case_id, changedBy: r.changed_by,
          field: r.field, oldValue: r.old_value, newValue: r.new_value,
          timestamp: r.timestamp
        })));
      }

      let result;
      if (user.role === 'admin') {
        result = await sql`SELECT * FROM cases ORDER BY created_at DESC`;
      } else if (user.role === 'student') {
        result = await sql`SELECT * FROM cases WHERE student_id = ${String(user.id)} ORDER BY created_at DESC`;
      } else {
        // The administrator triages unassigned cases to prevent cross-school exposure.
        result = await sql`
          SELECT * FROM cases
          WHERE assigned_technician_id = ${user.id}
          ORDER BY created_at DESC
        `;
      }
      return res.status(200).json(result.rows.map(casePayload));
    }

    if (req.method === 'POST') {
      if (user.role !== 'student') return res.status(403).json({ error: 'Sólo estudiantes pueden enviar reportes.' });
      const body = req.body || {};
      const description = cleanText(body.description, 10000);
      const location = cleanText(body.location, 250);
      const date = cleanText(body.dateOfIncident, 20);
      const involvedPeople = cleanText(body.involvedPeople, 1000);
      const contactEmail = cleanText(body.contactEmail, 254).toLowerCase();
      const contactPhone = cleanText(body.contactPhone, 50);
      const evidence = Array.isArray(body.evidence) ? body.evidence : [];
      if (!description || !location || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !/^\S+@\S+\.\S+$/.test(contactEmail) || !contactPhone || evidence.length > 3) {
        return res.status(400).json({ error: 'Revisa los datos del reporte.' });
      }
      // The OTP verification is bound to this signed-in session, not to client input.
      if (user.verifiedEmail !== contactEmail || !user.verifiedUntil ||
          new Date(user.verifiedUntil).getTime() < Date.now()) {
        return res.status(403).json({ error: 'Verifica tu correo antes de enviar el reporte.' });
      }
      const trustedEvidence = [];
      const seen = new Set();
      for (const item of evidence) {
        if (!isUuid(item?.id) || seen.has(item.id)) return res.status(400).json({ error: 'Adjunto inválido.' });
        seen.add(item.id);
        const result = await sql`
          SELECT id, file_name, file_type FROM evidence_uploads
          WHERE id = ${item.id} AND uploaded_by = ${String(user.id)}
            AND case_id IS NULL AND created_at > NOW() - INTERVAL '1 hour'
        `;
        if (!result.rows.length) return res.status(403).json({ error: 'Adjunto no autorizado.' });
        const file = result.rows[0];
        trustedEvidence.push({ id: file.id, fileName: file.file_name,
          fileType: file.file_type, url: `/api/evidence?id=${file.id}` });
      }

      const otp = await sql`
        UPDATE user_sessions SET verified_email = NULL, verified_until = NULL
        WHERE token_hash = ${user.tokenHash} AND verified_email = ${contactEmail}
          AND verified_until > NOW() RETURNING token_hash
      `;
      if (!otp.rows.length) return res.status(403).json({ error: 'La verificación ha caducado.' });

      const { rows } = await sql`
        INSERT INTO cases (student_id, description, date_of_incident, location,
          involved_people, contact_email, contact_phone, evidence_json)
        VALUES (${String(user.id)}, ${description}, ${date}, ${location},
          ${involvedPeople}, ${contactEmail}, ${contactPhone}, ${JSON.stringify(trustedEvidence)})
        RETURNING id, created_at, status
      `;
      for (const item of trustedEvidence) {
        await sql`
          UPDATE evidence_uploads SET case_id = ${rows[0].id}
          WHERE id = ${item.id} AND uploaded_by = ${String(user.id)} AND case_id IS NULL
        `;
      }
      // Notification failure must never erase or duplicate a submitted report.
      try { await notifyNewCase(); } catch (error) { console.error('Notification failed:', error); }
      return res.status(201).json({ id: rows[0].id, status: rows[0].status,
        createdAt: rows[0].created_at });
    }

    const body = req.body || {};
    if (!isUuid(body.id)) return res.status(400).json({ error: 'Caso inválido.' });
    const found = await sql`SELECT * FROM cases WHERE id = ${body.id}`;
    if (!found.rows.length) return res.status(404).json({ error: 'Caso no encontrado.' });
    const current = found.rows[0];
    if (!canReadCase(user, current)) return res.status(403).json({ error: 'Acceso denegado.' });

    const actor = `${user.role}: ${user.name}`;
    if (body.fullEdit === true) {
      if (user.role === 'technician' && !canManageCase(user, current)) {
        return res.status(403).json({ error: 'Primero debes asignarte el caso.' });
      }
      const next = {
        description: cleanText(body.description ?? current.description, 10000),
        location: cleanText(body.location ?? current.location, 250),
        dateOfIncident: cleanText(body.dateOfIncident ?? current.date_of_incident, 20),
        involvedPeople: cleanText(body.involvedPeople ?? current.involved_people, 1000),
        contactPhone: cleanText(body.contactPhone ?? current.contact_phone, 50),
        contactEmail: user.role === 'student' ? current.contact_email :
          cleanText(body.contactEmail ?? current.contact_email, 254)
      };
      if (!next.description || !next.location || !/^\d{4}-\d{2}-\d{2}$/.test(next.dateOfIncident)) {
        return res.status(400).json({ error: 'Datos incompletos.' });
      }
      const fields = [
        ['description', 'description', 'Descripción'], ['location', 'location', 'Ubicación'],
        ['date_of_incident', 'dateOfIncident', 'Fecha incidente'],
        ['involved_people', 'involvedPeople', 'Implicados'],
        ['contact_phone', 'contactPhone', 'Teléfono'], ['contact_email', 'contactEmail', 'Correo']
      ];
      for (const [dbKey, key, label] of fields) {
        if (String(current[dbKey] ?? '') !== String(next[key] ?? '')) {
          await sql`INSERT INTO case_audit_logs (case_id, changed_by, field, old_value, new_value)
            VALUES (${body.id}, ${actor}, ${label}, ${String(current[dbKey] ?? '')}, ${String(next[key] ?? '')})`;
        }
      }
      await sql`
        UPDATE cases SET description=${next.description}, location=${next.location},
          date_of_incident=${next.dateOfIncident}, involved_people=${next.involvedPeople},
          contact_phone=${next.contactPhone}, contact_email=${next.contactEmail},
          updated_at=NOW() WHERE id=${body.id}
      `;
      return res.status(200).json({ success: true });
    }

    if (body.studentNotes !== undefined && Object.keys(body).every(k => ['id', 'studentNotes'].includes(k))) {
      if (user.role !== 'student') return res.status(403).json({ error: 'Acceso denegado.' });
      const notes = cleanText(body.studentNotes, 5000);
      await sql`UPDATE cases SET student_notes = ${notes}, updated_at = NOW() WHERE id=${body.id}`;
      return res.status(200).json({ success: true });
    }

    if (body.assignedTechnicianId !== undefined) {
      if (user.role === 'admin') {
        const assignedId = body.assignedTechnicianId || null;
        if (assignedId && !isUuid(assignedId)) return res.status(400).json({ error: 'Técnico inválido.' });
        if (assignedId) {
          const tech = await sql`SELECT id FROM users WHERE id=${assignedId} AND role='technician'`;
          if (!tech.rows.length) return res.status(400).json({ error: 'Técnico no encontrado.' });
        }
        await sql`UPDATE cases SET assigned_technician_id = ${assignedId},
          status = ${assignedId ? 'revision' : 'pendiente'}, updated_at=NOW() WHERE id=${body.id}`;
      } else return res.status(403).json({ error: 'Sólo el administrador puede asignar casos.' });
      return res.status(200).json({ success: true });
    }

    if (!canManageCase(user, current)) return res.status(403).json({ error: 'Primero debes asignarte el caso.' });
    if (body.status !== undefined) {
      if (!validStatuses.includes(body.status)) return res.status(400).json({ error: 'Estado inválido.' });
      await sql`UPDATE cases SET status=${body.status}, updated_at=NOW() WHERE id=${body.id}`;
      await sql`INSERT INTO case_audit_logs (case_id, changed_by, field, new_value)
        VALUES (${body.id}, ${actor}, 'Estado', ${body.status})`;
      return res.status(200).json({ success: true });
    }
    if (body.technicianActions !== undefined) {
      if (typeof body.technicianActions !== 'string') return res.status(400).json({ error: 'Datos inválidos.' });
      const safeHtml = cleanActions(body.technicianActions.slice(0, 30000));
      await sql`UPDATE cases SET technician_actions=${safeHtml}, updated_at=NOW() WHERE id=${body.id}`;
      return res.status(200).json({ success: true });
    }
    return res.status(400).json({ error: 'Operación no permitida.' });
  } catch (error) {
    console.error('Cases API error:', error);
    return res.status(500).json({ error: 'Error interno.' });
  }
}
