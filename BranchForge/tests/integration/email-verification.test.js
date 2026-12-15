import { it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../../apps/api/src/app.js';

const input = { username: 'tester', email: 'test@example.org', password: 'ExamplePassword123' };
const login = { identifier: input.username, password: input.password };
function fixture() {
  const send = vi.fn().mockResolvedValue(undefined);
  const { app, store } = createApp({ config: {
    emailVerification: true, mailer: { send }, jwtRefreshSecret: 'x'.repeat(48), jwtAccessSecret: 'y'.repeat(48)
  }});
  return { send, store, post: (path, data) => request(app).post('/api/auth/' + path).send(data) };
}
afterEach(() => vi.useRealTimers());

it('gates sessions and CLI, consumes a code once and permits subsequent password login', async () => {
  const { send, store, post } = fixture();
  const pending = await post('register', input).expect(201);
  expect(pending.body).toEqual({ ok: true, verificationRequired: true, sent: true });
  expect(pending.headers['set-cookie']).toBeUndefined();
  const code = send.mock.calls[0][1];
  expect(code).toMatch(/^\d{8}$/);
  expect((await store.findUserByEmail(input.email)).emailChallenge.digest).not.toBe(code);
  await post('cli/login', login).expect(403);
  await post('login', login).expect(200);
  expect(send).toHaveBeenCalledOnce();
  const verify = { ...login, verificationCode: code };
  const ok = await post('login', verify).expect(200);
  expect(ok.body.accessToken).toBeTruthy();
  expect(ok.body.user.emailVerified).toBe(true);
  await post('login', verify).expect(400);
  await post('cli/login', login).expect(200);
  expect((await post('login', login)).body.accessToken).toBeTruthy();
});

it('limits guesses, permits resend after cooldown, and enforces expiry', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { post, send } = fixture();
  await post('register', input).expect(201);
  const first = send.mock.calls[0][1];
  const attempt = verificationCode => post('login', { ...login, verificationCode }).expect(400);
  for (let i = 0; i < 5; i++) await attempt(first === '00000000' ? '00000001' : '00000000');
  await attempt(first);
  vi.advanceTimersByTime(61000);
  await post('login', login).expect(200);
  expect(send).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(601000);
  await attempt(send.mock.calls[1][1]);
});

it('keeps registration pending after mail failure without exposing SMTP details', async () => {
  const { post, send } = fixture();
  send.mockRejectedValueOnce(new Error('private SMTP message'));
  const failure = await post('register', input).expect(503);
  expect(failure.text).not.toContain('private SMTP');
  expect(failure.body.accessToken).toBeUndefined();
  await post('cli/login', login).expect(403);
});
