import {it, expect, afterEach} from 'vitest';
import request from 'supertest';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../../apps/api/src/app.js';

let root;
async function setup(){
  root=await mkdtemp(path.join(os.tmpdir(),'bf11-'));
  const {app}=createApp({config:{storageRoot:root}});
  const auth=async username=>{
    const res=await request(app).post('/api/auth/register').send({username,password:'GoodPass123!',email:username+'@example.org'}).expect(201);
    return 'Bearer '+res.body.accessToken;
  };
  return {app,owner:await auth('author'),reader:await auth('reader')};
}
afterEach(()=>rm(root,{recursive:true,force:true}));

it('exposes only public profile fields and validates links',async()=>{
  const {app,owner}=await setup();
  await request(app).patch('/api/profile').send({bio:'test'}).expect(401);
  await request(app).patch('/api/profile').set('Authorization',owner).send({website:'bad'}).expect(400);
  await request(app).patch('/api/profile').set('Authorization',owner).send({displayName:'Author',bio:'hello',website:'https://example.org',username:'someone'}).expect(200);
  const {body}=await request(app).get('/api/profiles/author').expect(200);
  expect(body.profile).toMatchObject({username:'author',bio:'hello'});
  expect(body.profile).not.toHaveProperty('passwordHash');
  expect(body.profile).not.toHaveProperty('email');
});
it('supports following, repeated follows and unfollow',async()=>{
  const {app,owner,reader}=await setup();
  const follow=(token,enabled)=>request(app).put('/api/profiles/author/follow').set('Authorization',token).send({enabled});
  await follow(owner,true).expect(400);
  await follow(reader,true).expect(200);
  await follow(reader,true).expect(200);
  expect((await request(app).get('/api/profiles/author')).body.followers).toEqual(['reader']);
  await follow(reader,false).expect(200);
  expect((await request(app).get('/api/profiles/reader')).body.following).toEqual([]);
});
it('filters private projects from profiles, activity and downloads',async()=>{
  const {app,owner,reader}=await setup();
  await request(app).post('/api/repos').set('Authorization',owner).send({name:'Secret',visibility:'private'}).expect(201);
  const stats=token=>request(app).get('/api/workspace').set('Authorization',token);
  expect((await stats(owner)).body.activity.recent[0].repo).toBe('author/Secret');
  expect((await stats(reader)).body.activity.recent).toEqual([]);
  const result=await request(app).get('/api/profiles/author');
  expect(result.body.activity.recent).toEqual([]);
  expect(result.body.repositories).toEqual([]);
  for(const endpoint of ['activity','archive','languages']){
    await request(app).get('/api/repos/author/Secret/'+endpoint).set('Authorization',reader).expect(404);
  }
});
