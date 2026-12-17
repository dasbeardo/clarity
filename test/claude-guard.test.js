import { describe, it, expect } from 'vitest';
import { guardRequest, isSessionId, toolRules } from '../claude-live-plugin.js';

const req = (headers, method = 'POST', remoteAddress = '127.0.0.1') => ({
  method,
  headers: { host: 'localhost:5173', ...headers },
  socket: { remoteAddress },
});
const JSON_TYPE = { 'content-type': 'application/json' };

describe('Claude dev endpoint request guard', () => {
  it('accepts the page itself sending JSON', () => {
    expect(guardRequest(req({ ...JSON_TYPE, origin: 'http://localhost:5173', 'sec-fetch-site': 'same-origin' }))).toEqual({ ok: true });
    expect(guardRequest(req({ ...JSON_TYPE, 'content-type': 'application/json; charset=utf-8' }))).toEqual({ ok: true });
    expect(guardRequest(req({}, 'GET'))).toEqual({ ok: true }); // ping
  });

  it('refuses another site', () => {
    expect(guardRequest(req({ ...JSON_TYPE, origin: 'https://evil.example' }))).toMatchObject({ ok: false, status: 403 });
    expect(guardRequest(req({ ...JSON_TYPE, origin: 'http://localhost:9999' }))).toMatchObject({ ok: false, status: 403 });
    expect(guardRequest(req({ ...JSON_TYPE, origin: 'null' }))).toMatchObject({ ok: false, status: 403 });
    expect(guardRequest(req({ ...JSON_TYPE, 'sec-fetch-site': 'cross-site' }))).toMatchObject({ ok: false, status: 403 });
    expect(guardRequest(req({ 'sec-fetch-site': 'same-site' }, 'GET'))).toMatchObject({ ok: false });
  });

  it('refuses the content types a cross-site form or no-cors fetch can send', () => {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', undefined]) {
      expect(guardRequest(req({ 'content-type': type }))).toMatchObject({ ok: false, status: 415 });
    }
    expect(guardRequest(req({ 'content-type': 'image/png' }))).toEqual({ ok: true }); // paste upload
  });

  it('refuses a host name that is not this machine (DNS rebinding)', () => {
    expect(guardRequest(req({ ...JSON_TYPE, host: 'evil.example:5173', origin: 'http://evil.example:5173' }))).toMatchObject({ ok: false, status: 403 });
    expect(guardRequest(req({ ...JSON_TYPE, host: '127.0.0.1:5173' }))).toEqual({ ok: true });
    expect(guardRequest(req({ ...JSON_TYPE, host: '[::1]:5173' }))).toEqual({ ok: true });
  });

  it('refuses other machines on the network', () => {
    expect(guardRequest(req(JSON_TYPE, 'POST', '192.168.1.20'))).toMatchObject({ ok: false, status: 403 });
    expect(guardRequest(req(JSON_TYPE, 'POST', '::ffff:127.0.0.1'))).toEqual({ ok: true });
    expect(guardRequest(req(JSON_TYPE, 'POST', '::1'))).toEqual({ ok: true });
  });

  it('answers no preflight', () => {
    expect(guardRequest(req({ origin: 'https://evil.example' }, 'OPTIONS'))).toMatchObject({ ok: false });
    expect(guardRequest(req({}, 'OPTIONS'))).toMatchObject({ ok: false });
  });
});

describe('Claude dev endpoint arguments', () => {
  it('passes only real session ids to --resume', () => {
    expect(isSessionId('3f2b8c1e-9a4d-4e2f-8b7a-1c2d3e4f5a6b')).toBe(true);
    for (const bad of ['--dangerously-skip-permissions', '', 'abc', 42, null, '3f2b8c1e-9a4d-4e2f-8b7a-1c2d3e4f5a6b x']) {
      expect(isSessionId(bad)).toBe(false);
    }
  });

  it('scopes the file tools to the chat folder and Read to uploads', () => {
    const rules = toolRules('/tmp/ws/c1', '/tmp/up').split(',');
    expect(rules).toEqual(['Read(//tmp/ws/c1/**)', 'Edit(//tmp/ws/c1/**)', 'Write(//tmp/ws/c1/**)', 'Read(//tmp/up/**)']);
  });
});
