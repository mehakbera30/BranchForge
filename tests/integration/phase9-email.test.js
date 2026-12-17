import {test, expect, vi} from 'vitest';
import request from 'supertest';
import {createApp} from '../../apps/api/src/app.js';
import {loadApiConfig, validateStartup} from '../../apps/api/src/config/env.js';

const account = { username:'mehak', email:'mehak@example.org', password:'Example-password1' };
const credentials = {identifier:account.username, password:account.password};
function setup(sendCode) {
  const {app,store} = createApp({config:{emailVerification:true,sendCode},rateLimits:{authMax:100}});
  return {store, post:(path, data=credentials)=>request(app).post('/api/auth/'+path).send(data)};
}
test('new accounts must verify before web or CLI login',async()=>{
  const mail=vi.fn();
  const {post,store}=setup(mail);
  const reg=await post('register',account).expect(201);
  expect(reg.body.verificationRequired).toBe(true);
  expect(reg.body.accessToken).toBeUndefined();
  expect(reg.headers['set-cookie']).toBeUndefined();
  const code=mail.mock.calls[0][2];
  expect(code).toMatch(/^\d{6}$/);
  expect((await store.findUserByUsername('mehak')).challenge.hash).toHaveLength(64);
  await post('login').expect(403);
  await post('cli/login').expect(403);
  await post('resend').expect(429);
  await post('login',{...credentials,code:'000000'}).expect(403);
  const verified=await post('login',{...credentials,code}).expect(200);
  expect(verified.body.accessToken).toBeTruthy();
  expect((await store.findUserByUsername('mehak')).challenge).toBeFalsy();
  await post('cli/login').expect(200);
  await post('resend').expect(409);
});
test('delivery failure can be retried and expired codes are rejected',async()=>{
  const mail=vi.fn().mockRejectedValueOnce(new Error('private SMTP diagnostic'));
  const {post}=setup(mail);
  const first=await post('register',account).expect(503);
  expect(first.text).not.toContain('private SMTP');
  const now=Date.now();
  const clock=vi.spyOn(Date,'now').mockReturnValue(now+61000);
  try {
    await post('resend').expect(200);
    clock.mockReturnValue(now+700000);
    const result=await post('login',{...credentials,code:mail.mock.calls[1][2]}).expect(403);
    expect(result.body.code).toBe('CODE_EXPIRED');
  } finally {clock.mockRestore();}
});
test('five incorrect codes exhaust the challenge',async()=>{
  const mail=vi.fn();
  const {post}=setup(mail);
  await post('register',account).expect(201);
  for(let i=0;i<5;i++) await post('login',{...credentials,code:'000000'}).expect(403);
  const result=await post('login',{...credentials,code:mail.mock.calls[0][2]}).expect(403);
  expect(result.body.code).toBe('CODE_EXPIRED');
});
test('production refuses fallback or duplicated secrets and incomplete mail settings',()=>{
  const config={...loadApiConfig(),nodeEnv:'production',jwtAccessSecret:'dev-branchforge-access-secret-change-in-prod'};
  expect(()=>validateStartup(config)).toThrow(/JWT/);
  config.jwtRefreshSecret=config.jwtAccessSecret='a'.repeat(40);
  expect(()=>validateStartup(config)).toThrow(/JWT/);
  config.jwtAccessSecret='b'.repeat(40);
  expect(()=>validateStartup({...config,emailVerification:true,smtp:{}})).toThrow(/SMTP/);
});
