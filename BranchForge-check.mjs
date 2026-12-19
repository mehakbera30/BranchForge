import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { initRepository, addRemote, saveCredential, createCommit } from './packages/core/index.js';
import { MongoRepoStorage } from './apps/api/src/storage/mongoObjects.js';
import { createCollabController } from './apps/api/src/controllers/collabController.js';

const pair = { repositoryId:'r', sourceBranch:'b', targetBranch:'a', authorId:'u', title:'test' };
const docs = [];
const PullRequest = {
  findOne(q) {
    if (!q.status) return {sort:async()=>docs.at(-1)};
    return Promise.resolve(docs.find(d=>Object.keys(q).every(k=>d[k]===q[k])));
  },
  async create(data) {
    if(docs.some(d=>d.number===data.number)) throw Object.assign(new Error(),{code:11000});
    const doc={...data,status:'open',_id: String(data.number)};
    docs.push(doc);
    return doc;
  }
};
const namedExports = { PullRequest };
for (const name of 'AccessToken ActivityLog Comment Issue Notification Reference Repository RepositoryMember Review Session TransferSession User'.split(' ')) namedExports[name]={};
mock.module('./apps/api/src/models/index.js',{namedExports});
const {createMemoryStore,createMongooseStore}=await import('./apps/api/src/services/dataStore.js');
test('duplicate requests return 409 with existing number and allow reopening after close',async()=>{
  const store=createMemoryStore();
  const first=await store.createPullRequest(pair);
  store.getRepoReference=async()=>({});
  const ctrl=createCollabController(store,{});
  const res={status(n){this.http=n;return this},json(v){this.body=v}};
  await ctrl.createPullRequest({repo:{id:'r'},auth:{user:{id:'u'}},body:pair},res,e=>{throw e});
  assert.equal(res.http,409);
  assert.equal(res.body.number,first.number);
  await store.updatePullRequest(first.id,{status:'closed'});
  assert.equal((await store.createPullRequest(pair)).number,2);
});
test('simultaneous PR submissions using simulated unique number index',async()=>{
  const store=createMongooseStore();
  const out=await Promise.allSettled([store.createPullRequest(pair),store.createPullRequest(pair)]);
  assert.equal(out.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(out.find(r=>r.reason).reason.code,'DUPLICATE_PULL_REQUEST');
  await assert.rejects(store.createPullRequest(pair),{code:'DUPLICATE_PULL_REQUEST'});
  await store.createPullRequest({...pair,sourceBranch:'a',targetBranch:'b'});
  await store.createPullRequest({...pair,repositoryId:'other'});
});
test('repository-scoped existence checks preserve order and cap batches at 256',async()=>{
  const hashes=Array.from({length:600},(_,i)=>i.toString(16).padStart(64,'0'));
  let calls=0;
  const collection={find(q){
    calls++;
    const ids=q._id.$in;
    assert(ids.length<=256 && ids.every(x=>x.startsWith('r:')));
    return {toArray:async()=>ids.filter(x=>x.endsWith('0')).map(_id=>({_id}))};
  }};
  const store=new MongoRepoStorage({storageRoot:os.tmpdir()},collection).getObjectStore('r');
  assert.deepEqual(await store.missingHashes(hashes),hashes.filter(x=>!x.endsWith('0')));
  assert.equal(calls,3);
  assert.deepEqual(await store.missingHashes([]),[]);
});
test('offline commit uses saved origin username and respects explicit author',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'forge-check-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  process.env.FORGE_CREDENTIALS_PATH=path.join(dir,'test-creds');
  delete process.env.FORGE_AUTHOR_NAME;
  await initRepository(dir);
  await addRemote(dir,'origin','https://example.org/owner/demo');
  await saveCredential('https://example.org',{username:'sample',token:'fake'});
  const commit=author=>createCommit(dir,{message:'test',allowEmpty:true,author});
  assert.equal((await commit()).author.name,'sample');
  assert.equal((await commit({name:'Other',email:'other@example.org'})).author.name,'Other');
  process.env.FORGE_AUTHOR_NAME='Override';
  process.env.FORGE_AUTHOR_EMAIL='test@example.org';
  assert.equal((await commit()).author.name,'Override');
});
