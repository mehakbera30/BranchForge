import {useState} from 'react';
import {Link, useParams} from 'react-router-dom';
import {useMutation,useQueryClient} from '@tanstack/react-query';
import {Avatar, Heatmap, Feed, useProfile} from '../components/Workspace.jsx';
import {useWorkspaceStore} from '../stores/useWorkspaceStore.js';
import {apiRequest} from '../services/apiClient.js';

function EditProfile({profile}) {
  const [avatar,setAvatar]=useState(profile.avatar);
  const [error,setError]=useState('');
  const client=useQueryClient();
  const update=useMutation({mutationFn:body=>apiRequest('/profile',{method:'PATCH',body}),onSuccess:({profile})=>{
    const {auth,setAuth}=useWorkspaceStore.getState();
    setAuth({...auth,user:{...auth.user,displayName:profile.displayName,bio:profile.bio}});
    client.invalidateQueries({queryKey:['profile']});
  }});
  async function image(file) {
    if(!file)return;
    setError('');
    try {
      if(file.size>5*1024*1024 || !['image/jpeg','image/png','image/webp'].includes(file.type)) throw Error();
      const img=await createImageBitmap(file);
      const side=Math.min(img.width,img.height);
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=224;
      canvas.getContext('2d').drawImage(img,(img.width-side)/2,(img.height-side)/2,side,side,0,0,224,224);
      setAvatar(canvas.toDataURL('image/jpeg',.85));
      img.close();
    } catch {setError('Choose a PNG, JPEG or WebP under 5 MB.');}
  }
  return <form className="panel10 mx-auto max-w-xl space-y-4" onSubmit={e=>{e.preventDefault();update.mutate({...Object.fromEntries(new FormData(e.currentTarget)),avatar});}}>
    <h1 className="text-xl font-semibold">Account settings</h1>
    <p className="muted11">These details appear on your public profile.</p>
    <div className="flex flex-wrap items-center gap-3"><Avatar user={{...profile,avatar}} size={64}/>
      <input type="file" aria-label="Choose profile photo" accept="image/jpeg,image/png,image/webp" className="max-w-full cursor-pointer" onChange={e=>image(e.target.files[0])}/>
      <button type="button" className="link10" onClick={()=>setAvatar('')}>Remove photo</button>
    </div>
    {['displayName','bio','website','github','linkedin'].map((k,i)=><label key={k} className="block">{['Display name','Bio','Website','GitHub','LinkedIn'][i]}
      <input className="field10 mt-1 block w-full" name={k} defaultValue={profile[k]} maxLength={i===0?80:i===1?280:500} required={i===0} type={i>1?'url':'text'} placeholder={i>1?'https://':''}/></label>)}
    <button disabled={update.isPending} className="primary10">Save profile</button>
    <Link className="link10 ml-4" to={'/u/'+profile.username}>View profile</Link>
    <p role="status">{error || update.error?.message || (update.isSuccess?'Profile saved.':'')}</p>
  </form>;
}

export function ProfilePage({edit=false}) {
  const user=useWorkspaceStore(s=>s.auth.user);
  const {username}=useParams();
  const query=useProfile(edit?user?.username:username);
  const client=useQueryClient();
  const follow=useMutation({mutationFn:enabled=>apiRequest('/profiles/'+encodeURIComponent(username)+'/follow',{method:'PUT',body:{enabled}}),onSuccess:()=>client.invalidateQueries({queryKey:['profile']})});
  if(edit&&!user)return <Link className="link10" to="/auth">Sign in to edit your profile</Link>;
  if(query.isError)return <p role="alert">{query.error.message}</p>;
  if(!query.data)return <p>Loading profile…</p>;
  const {profile:p,activity,repositories,following,followers}=query.data;
  if(edit)return <EditProfile profile={p}/>;
  const subscribed=followers.includes(user?.username);
  return <div className="mx-auto max-w-5xl space-y-5">
    <section className="panel10 flex flex-wrap items-center gap-5">
      <Avatar user={p} size={90}/>
      <div className="min-w-0 flex-1 space-y-1 break-words"><h1 className="text-2xl font-semibold">{p.displayName}</h1>
        <p className="muted11">@{p.username}</p><p>{p.bio}</p>
        {['website','github','linkedin'].map(k=>p[k]&&<a className="link10 mr-4 capitalize" key={k} href={p[k]} target="_blank" rel="noopener noreferrer">{k}</a>)}
      </div>
      {user?.username===p.username?<Link to="/settings" className="field10">Edit profile</Link>:user&&<button className="primary10" disabled={follow.isPending} onClick={()=>follow.mutate(!subscribed)}>{subscribed?'Unfollow':'Follow'}</button>}
      {follow.isError&&<p role="alert">{follow.error.message}</p>}
    </section>
    <div className="bf-columns">{[[followers,'Followers'],[following,'Following']].map(([list,label])=><details key={label} className="panel10"><summary className="cursor-pointer">{label} · {list.length}</summary>{list.map(n=><Link key={n} className="bf-row" to={'/u/'+n}>@{n}</Link>)}</details>)}</div>
    <h2>Activity in public repositories owned by @{p.username}</h2>
    <Heatmap activity={activity}/>
    <div className="bf-columns"><section className="panel10"><h2>Public repositories · {repositories.length}</h2>
      {repositories.map(r=><Link key={r.name} className="bf-row" to={'/repo/'+p.username+'/'+r.name}>{r.name}<small>{r.description}</small></Link>)}</section>
      <Feed activity={activity}/></div>
  </div>;
}
