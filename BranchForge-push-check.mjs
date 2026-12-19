import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { MongoRepoStorage } from './apps/api/src/storage/mongoObjects.js';
import { verifyObjectClosure } from '@branchforge/sync-protocol';

async function fixture() {
  const docs = new Map();
  const reads = { single: 0, batch: 0 };
  const collection = {
    async findOne({_id}) { reads.single++; return docs.get(_id); },
    find({repo, size}) {
      assert.equal(repo,'r');
      assert.equal(size.$lte,8192);
      reads.batch++;
      return { limit(n) {
        assert.equal(n,256);
        return {toArray:async()=>[...docs.values()].filter(d=>d.repo===repo && d.size<=size.$lte).slice(0,n)};
      }};
    },
    async updateOne({_id}, op) {
      docs.set(_id,{_id,...op.$setOnInsert});
      return {upsertedCount:1};
    }
  };
  const storage = new MongoRepoStorage({storageRoot:os.tmpdir()},collection);
  storage.measureRepoUsage=async()=>({storageBytes:0});
  const store=storage.getObjectStore('r');
  const b=await store.writeBlob(Buffer.from('hello'));
  const tree=await store.writeTree([{name:'file.txt',mode:'100644',hash:b.hash,type:'blob'}]);
  const c=await store.writeCommit({tree:tree.hash,parents:[],author:{name:'Test',email:'test@example.org'},timestamp:new Date().toISOString(),message:'test'});
  reads.single=0;
  return {store,docs,reads,blob:'r:'+b.hash,tip:c.hash};
}
const repo={id:'r',objectCount:3,storageBytes:512};
test('same traversal, fewer MongoDB reads',async()=>{
  const {store,reads,tip}=await fixture();
  await verifyObjectClosure(store,tip);
  assert.equal(reads.single,5);
  reads.single=0;
  await store.prefetchForPush(repo);
  await verifyObjectClosure(store,tip);
  assert.deepEqual(reads,{single:0,batch:1});
});
test('omitted objects fall back to individual reads',async()=>{
  const {store,docs,blob,reads,tip}=await fixture();
  docs.get(blob).size=9000;
  await store.prefetchForPush(repo);
  await verifyObjectClosure(store,tip);
  assert.equal(reads.single,1);
});
test('missing objects still fail verification',async()=>{
  const {store,docs,blob,tip}=await fixture();
  docs.delete(blob);
  await store.prefetchForPush(repo);
  await assert.rejects(verifyObjectClosure(store,tip),{code:'OBJECT_NOT_FOUND'});
});
test('wrong content still fails verification',async()=>{
  const {store,docs,blob,tip}=await fixture();
  docs.get(blob).data=docs.get('r:'+tip).data;
  await store.prefetchForPush(repo);
  await assert.rejects(verifyObjectClosure(store,tip),/hash|integrity|corrupt/i);
});
test('larger repositories and unrelated repos skip prefetch',async()=>{
  const {store,reads}=await fixture();
  for(const change of [{id:'other'},{objectCount:257},{storageBytes:2097153}])
    await store.prefetchForPush({...repo,...change});
  assert.equal(reads.batch,0);
});
