import { ValidationError } from './middleware/validate.js';

const route = fn => (req,res,next) => Promise.resolve(fn(req,res)).catch(next);
const fields = ['displayName','bio','avatar','website','github','linkedin'];
function publicUser(user) {
  const profile = {username:user.username, createdAt:user.createdAt};
  for (const field of fields) profile[field] = user[field] || '';
  return profile;
}
function profilePatch(body) {
  const patch = {};
  for (const field of fields) {
    if (!Object.hasOwn(body,field)) continue;
    const value = String(body[field] ?? '').trim();
    const max = {displayName:80,bio:280,avatar:180000}[field] || 500;
    if (value.length > max || (field==='displayName' && !value)) throw new ValidationError('Invalid '+field);
    if (field==='avatar' && value && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value))
      throw new ValidationError('Choose a JPEG, PNG or WebP avatar.');
    if (['website','github','linkedin'].includes(field) && value) {
      if (!URL.canParse(value) || new URL(value).protocol !== 'https:') throw new ValidationError('Links must start with https://');
    }
    patch[field]=value;
  }
  return patch;
}

async function timeline(store,repos,actor) {
  const names = new Map(repos.map(r=>[String(r.id),r.ownerUsername+'/'+r.name]));
  const events = await store.activity([...names.keys()],actor);
  const days = {};
  const recent = [];
  for(const e of events) {
    const day = new Date(e.createdAt).toISOString().slice(0,10);
    days[day]=(days[day] || 0)+1;
    if(recent.length<12) recent.push({date:e.createdAt,action:e.action,repo:names.get(String(e.repositoryId)),ref:e.metadata?.ref});
  }
  return {days,recent,limited:events.length===5000};
}

export function installWorkspace(app,{store,storage,requireAuth,optionalAuth,requireRepoAccess}) {
  function accountOnly(req,res,next) {
    if(req.auth.authType !== 'jwt') return res.status(403).json({message:'Sign in from the web app to change your account.'});
    next();
  }
  app.patch('/api/profile',requireAuth,accountOnly,route(async(req,res)=>{
    const user = await store.editProfile(req.auth.user.id,profilePatch(req.body || {}));
    res.json({profile:publicUser(user)});
  }));
  app.get('/api/profiles/:username',route(async(req,res)=>{
    const user=await store.findUserByUsername(req.params.username);
    if(!user || user.pendingVerification) return res.status(404).json({message:'Profile unavailable.'});
    const repos=(await store.listPublicOrUserRepositories(null)).filter(r=>String(r.ownerId)===String(user.id));
    res.json({profile:publicUser(user),following:user.following || [],followers:await store.followers(user.username),
      repositories:repos.map(r=>({name:r.name,description:r.description})),activity:await timeline(store,repos,user.id)});
  }));
  app.put('/api/profiles/:username/follow',requireAuth,accountOnly,route(async(req,res)=>{
    const user=await store.findUserByUsername(req.params.username);
    if(!user || user.pendingVerification) return res.status(404).json({message:'Profile unavailable.'});
    if(String(user.id)===String(req.auth.user.id) || typeof req.body?.enabled!=='boolean') throw new ValidationError('Choose another account and a follow state.');
    await store.follow(req.auth.user.id,user.username,req.body.enabled);
    res.json({ok:true});
  }));
  app.get('/api/workspace',requireAuth,route(async(req,res)=>{
    const id=req.auth.user.id;
    const repos=await store.listPublicOrUserRepositories(id,true);
    const pulls=[], commits=[];
    for (const r of repos) {
      const repo=r.ownerUsername+'/'+r.name;
      for(const pr of await store.listPullRequests(r.id,'open')) pulls.push({repo,title:pr.title,number:pr.number,date:pr.createdAt});
      const refs=await store.listRepoReferences(r.id);
      const seen=new Set();
      const objects=storage.getObjectStore(r.id);
      for(const ref of refs.filter(x=>x.name.startsWith('refs/heads/')).slice(0,20)){
        let hash=ref.targetHash;
        for(let i=0;hash && i<5 && !seen.has(hash);i++){
          seen.add(hash);
          const c=await objects.readCommit(hash).catch(()=>null);
          if(!c) break;
          commits.push({repo,hash,date:c.timestamp,title:c.message.split('\n')[0]});
          hash=c.parents[0];
        }
      }
    }
    const latest=(a,b)=>new Date(b.date)-new Date(a.date);
    res.json({activity:await timeline(store,repos,id),commits:commits.sort(latest).slice(0,5),pulls:pulls.sort(latest)});
  }));
  app.get('/api/repos/:owner/:repo/activity',optionalAuth,requireRepoAccess('read'),route(async(req,res)=>{
    res.json(await timeline(store,[req.repo]));
  }));
}
