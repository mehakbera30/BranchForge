import {promisify} from 'node:util';
import zlib from 'node:zlib';
import {ObjectStore,assertValidHash,serializeObject,deserializeObject} from '@branchforge/core';
import {BranchForgeError} from '@branchforge/shared';
import {ServerRepoStorage} from './repoObjectStore.js';

const compress=promisify(zlib.deflate), expand=promisify(zlib.inflate);
function fail(message,code,statusCode=400){throw new BranchForgeError(message,{code,statusCode});}

// All completed objects live in MongoDB. Only incomplete chunk uploads use local scratch space.
class MongoObjects extends ObjectStore {
  constructor(storage,repo){
    super(storage.getRepoDir(repo));
    this.storage=storage;
    this.repo=repo;
    this.collection=storage.collection;
  }
  key(hash){return this.repo+':'+assertValidHash(hash);}
  async missingHashes(hashes) {
    const missing = [];
    for (let i = 0; i < hashes.length; i += 256) {
      const batch = hashes.slice(i, i + 256);
      const ids = batch.map(hash => this.key(hash));
      const found = await this.collection.find(
        { _id: { $in: ids } }, { projection: { _id: 1 } }
      ).toArray();
      const present = new Set(found.map(doc => doc._id));
      batch.forEach((hash, j) => {
        if (!present.has(ids[j])) missing.push(hash);
      });
    }
    return missing;
  }
  async exists(hash){
    return !!await this.collection.findOne({_id:this.key(hash)},{projection:{_id:1}});
  }
  // This store is created for one push. Cache only compressed bytes, so
  // readObject still validates every requested object against its hash.
  async prefetchForPush(repo) {
    if (String(repo.id) !== this.repo || !(repo.objectCount <= 256) ||
        !(repo.storageBytes <= 2 * 1024 * 1024)) return;
    const docs = await this.collection.find(
      { repo: this.repo, size: { $lte: 8192 } },
      { projection: { _id: 1, size: 1, data: 1 }, promoteBuffers: true }
    ).limit(256).toArray();
    this.pushDocs = new Map(docs.map(doc => [doc._id, doc]));
  }
  async readObject(hash){
    const _id = this.key(hash);
    const doc = this.pushDocs?.get(_id) ??
      await this.collection.findOne({ _id }, { promoteBuffers: true });
    if(!doc) fail('Object not found','OBJECT_NOT_FOUND',404);
    return {...deserializeObject(await expand(doc.data),assertValidHash(hash)), compressedLength:doc.size};
  }
  async resolveHash(value){
    const prefix=typeof value==='string'?value.trim().toLowerCase():'';
    if(!/^[a-f0-9]{4,64}$/.test(prefix)) fail('Invalid prefix','INVALID_HASH_PREFIX');
    const start=this.repo+':'+prefix;
    const matches=await this.collection.find({_id:{$gte:start,$lt:start+'g'}},{projection:{hash:1}}).limit(2).toArray();
    if(!matches.length) fail('Object not found','OBJECT_NOT_FOUND',404);
    if(matches.length>1) fail('Ambiguous hash','AMBIGUOUS_HASH_PREFIX');
    return matches[0].hash;
  }
  async listHashes(){
    const docs=await this.collection.find({repo:this.repo},{projection:{hash:1}}).toArray();
    return docs.map(d=>d.hash);
  }
  async writeObject(type,content){
    const {hash,rawBuffer,byteLength}=serializeObject(type,content);
    const {maxObjectBytes,maxRepoBytes}=this.storage;
    if(byteLength>maxObjectBytes) fail('Object too large','OBJECT_TOO_LARGE',413);
    const _id=this.key(hash);
    const existing=await this.collection.findOne({_id},{projection:{size:1}});
    if(existing)return {hash,type,byteLength,compressedLength:existing.size,reused:true};
    const data=await compress(rawBuffer);
    const usage=await this.storage.measureRepoUsage(this.repo);
    if(usage.storageBytes+data.length>maxRepoBytes) fail('Repository quota exceeded','STORAGE_QUOTA_EXCEEDED',413);
    const result=await this.collection.updateOne({_id},{$setOnInsert:{repo:this.repo,hash,data,size:data.length}},{upsert:true});
    return {hash,type,byteLength,compressedLength:data.length,reused:!result.upsertedCount};
  }
}

export class MongoRepoStorage extends ServerRepoStorage {
  constructor(config,collection){
    super(config.storageRoot,config);
    this.collection=collection;
    if(this.maxObjectBytes>14*1024*1024)throw Error('Mongo object storage requires MAX_OBJECT_BYTES <= 14680064');
  }
  getObjectStore(repo){return new MongoObjects(this,repo);}
  async putObject(repo,type,content){return this.getObjectStore(repo).writeObject(type,content);}
  async measureRepoUsage(repo){
    this.getRepoDir(repo);
    const [usage]=await this.collection.aggregate([{$match:{repo}},{$group:{_id:null,storageBytes:{$sum:'$size'},objectCount:{$sum:1}}}]).toArray();
    return {storageBytes:usage?.storageBytes||0,objectCount:usage?.objectCount||0};
  }
  async deleteRepoStorage(repo){
    this.getRepoDir(repo);
    await this.collection.deleteMany({repo});
    await super.deleteRepoStorage(repo);
  }
}
