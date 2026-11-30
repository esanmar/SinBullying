import test from 'node:test';
import assert from 'node:assert/strict';
import { canReadCase, canManageCase, verifyRequestOrigin } from '../lib/security.js';
import casesHandler, { safeEvidence } from '../api/cases.js';
import usersHandler from '../api/users.ts';
import setupHandler from '../api/setup.js';
import uploadHandler from '../api/upload.js';

function response() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(key, value) { this.headers[key] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; }
  };
}

test('a student can read only their own case', () => {
  const student = { id: 'student-1', role: 'student' };
  assert.equal(canReadCase(student, { student_id: 'student-1' }), true);
  assert.equal(canReadCase(student, { student_id: 'student-2' }), false);
  assert.equal(canManageCase(student, { student_id: 'student-1' }), false);
});

test('staff cannot read unassigned or someone else’s cases', () => {
  const tech = { id: 'tech-1', role: 'technician' };
  assert.equal(canReadCase(tech, { assigned_technician_id: 'tech-1' }), true);
  assert.equal(canReadCase(tech, { assigned_technician_id: 'tech-2' }), false);
  assert.equal(canReadCase(tech, { assigned_technician_id: null }), false);
  assert.equal(canManageCase(tech, { assigned_technician_id: null }), false);
});

test('cross-origin mutations are rejected', () => {
  const res = response();
  assert.equal(verifyRequestOrigin({method:'POST',headers:{host:'sinbullying.com',origin:'https://attacker.example'}},res), false);
  assert.equal(res.statusCode, 403);
  assert.equal(verifyRequestOrigin({method:'POST',headers:{host:'sinbullying.com',origin:'https://sinbullying.com'}},response()), true);
});

test('legacy evidence cannot inject javascript links into case views', () => {
  const evidence = safeEvidence([
    { fileName: 'ataque', url: 'javascript:alert(1)' },
    { fileName: 'falso', url: 'https://attacker.example/file.pdf' },
    { id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', fileName: 'seguro',
      url: '/api/evidence?id=aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa' }
  ]);
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].fileName, 'seguro');
});

test('sensitive APIs reject anonymous access without querying the database', async () => {
  for (const [handler, req] of [
    [casesHandler, {method:'GET',headers:{},query:{}}],
    [setupHandler, {method:'POST',headers:{},body:{}}],
    [uploadHandler, {method:'POST',headers:{},query:{}}],
    [usersHandler, {method:'GET',headers:{},query:{}}]
  ]) {
    const res = response();
    await handler(req,res);
    assert.equal(res.statusCode, 401);
  }
});

test('anonymous users cannot register as technicians', async () => {
  const res = response();
  await usersHandler({method:'POST',headers:{},body:{name:'X',email:'x@example.org',password:'long-password',role:'technician'}},res);
  assert.equal(res.statusCode, 403);
});
