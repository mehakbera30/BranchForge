import express from 'express';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { initRepository, stagePaths, createCommit, addRemote, pushRemote, checkoutTarget } from '@branchforge/core';

const dist = fileURLToPath(new URL('../web/dist-preview/', import.meta.url));
await access(path.join(dist,'index.html'));
const secret = () => randomBytes(32).toString('hex');
const root = await mkdtemp(path.join(tmpdir(),'bf-preview-'));
const username = 'mehakbera30';
const password = randomBytes(18).toString('base64url');
const { app, authService } = createApp({config:{
  nodeEnv:'production', storageRoot:path.join(root,'objects'), corsOrigin:false,
  emailVerification:false, jwtAccessSecret:secret(), jwtRefreshSecret:secret()
}});
app.set('trust proxy','loopback');
const site = express();
site.disable('x-powered-by');
site.use((req,res,next)=>{
  res.set('X-Robots-Tag','noindex, nofollow');
  res.set('X-Content-Type-Options','nosniff');
  res.set('X-Frame-Options','DENY');
  next();
});
site.use('/api/auth/register',(_req,res)=>res.status(403).json({message:'Registration is closed on this temporary preview.'}));
site.use((req,res,next)=>/^\/api(?:\/|$)/i.test(req.path) ? app(req,res) : next());
site.use(express.static(dist));
site.get(/.*/,(_req,res)=>res.sendFile(path.join(dist,'index.html')));
const server = site.listen(4173,'127.0.0.1');
const origin='http://127.0.0.1:4173';
async function shutdown() {
  server.close();
  server.closeAllConnections();
  await rm(root,{recursive:true,force:true,maxRetries:3});
}
try {
  await once(server,'listening');
  const {accessToken} = await authService.register({username,password,email:'owner@example.invalid',displayName:'Mehak Bera'});
  async function post(endpoint,body) {
    const res = await fetch(origin+'/api/'+endpoint,{method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body:JSON.stringify(body)});
    if (!res.ok) throw Error(endpoint+' '+res.status+' '+(await res.json()).message);
  }
  await post('repos',{name:'Getting-Started',visibility:'public',description:'Explore a live commit graph and review a sample documentation change.'});
  const work=path.join(root,'work');
  await mkdir(work);
  await initRepository(work);
  await addRemote(work,'origin',origin+'/'+username+'/Getting-Started');
  const intro='# Welcome to BranchForge\n\nThis temporary repository is built with the BranchForge version control engine.\n\n- Explore **Commit Graph** to see the feature branch.\n- Open **Pull Requests** to inspect the proposed change.\n';
  // A small real commit history for the temporary preview.
  await mkdir(path.join(work,'src'));
  await mkdir(path.join(work,'guides'));
  for(const [file,contents,message] of [
    ['package.json','{"name":"getting-started","private":true,"type":"module"}','Initialize example project'],
    ['src/check.js','export function clean(value) {\n  return value.trim();\n}\n','Add input helper'],
    ['src/check.js','export function clean(value) {\n  if (value == null) return "";\n  return String(value).trim();\n}\n','Handle missing values'],
    ['guides/setup.md','# Quick start\n\nRun `forge init` in your project.\n','Document local setup'],
    ['guides/branches.md','# Branches\n\nRun `forge checkout -b docs` to start a branch.\n','Explain branch creation'],
    ['guides/setup.md','# Quick start\n\nRun `forge init` in your project.\nThen use `forge status` to inspect changes.\n','Include status command']
  ]){
    await writeFile(path.join(work,file),contents);
    await stagePaths(work,['.']);
    await createCommit(work,{message,author:'BranchForge <preview@example.invalid>'});
  }
  for (const branch of ['main','docs']) {
    if (branch==='docs') await checkoutTarget(work,branch,{create:true});
    await writeFile(path.join(work,'README.md'),intro+(branch==='docs'?'\n## Verify the repository\n\n    forge verify\n':''));
    await stagePaths(work,['.']);
    await createCommit(work,{message:branch==='main'?'Start the project guide':'Add verification instructions',author:'BranchForge <preview@example.invalid>'});
    await pushRemote(work,'origin',branch,{token:accessToken});
  }
  await post('repos/'+username+'/Getting-Started/pulls',{title:'Document repository verification',sourceBranch:'docs',targetBranch:'main'});
  console.log('Ready at '+origin+'/dashboard');
  console.log('Temporary owner: '+username+'   Password: '+password);
  console.log('Keep this password private. All preview data resets when stopped.');
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async()=>{await shutdown();process.exit(0);});
} catch(error) {
  await shutdown();
  throw error;
}
