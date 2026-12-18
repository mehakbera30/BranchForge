import {it,expect} from 'vitest';
import {MongoRepoStorage} from '../../apps/api/src/storage/mongoObjects.js';
import {computeStoreMetrics} from '@branchforge/core';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
it('reads compressed objects after replacing the server and its scratch folder',async()=>{
 const storageRoot=await mkdtemp(path.join(tmpdir(),'bf-cloud-'));
 const records=new Map();
 const db={
  async findOne({_id}){return records.get(_id)},
  async updateOne({_id},op){records.set(_id,op.$setOnInsert);return {upsertedCount:1}},
  aggregate(){return {toArray:async()=>[]}},
  find({repo,_id}){
    const docs=[...records].filter(([key,d])=>_id?key>=_id.$gte&&key<_id.$lt:d.repo===repo).map(([,d])=>d);
    return {limit(){return this},toArray:async()=>docs};
  }
 };
 const a=new MongoRepoStorage({storageRoot},db);
 const data=Buffer.from([0,255,101]);
 const {hash}=await a.putObject('demo','blob',data);
 await rm(storageRoot,{recursive:true,force:true});
 const b=new MongoRepoStorage({storageRoot},db);
 const objects=b.getObjectStore('demo');
 expect(await objects.readBlob(hash)).toEqual(data);
 expect(await objects.resolveHash(hash.slice(0,7))).toBe(hash);
 expect((await b.putObject('demo','blob',data)).reused).toBe(true);
 expect(await b.getObjectStore('other').exists(hash)).toBe(false);
 expect(await computeStoreMetrics(objects)).toBeTruthy();
});
