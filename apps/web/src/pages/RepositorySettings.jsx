import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/apiClient.js';

export function RepositorySettings({ repository: r }) {
  const [description, setDescription] = useState(r.description);
  const [visibility, setVisibility] = useState(r.visibility);
  const [username, setUsername] = useState('');
  const [role, setRole] = useState('viewer');
  const client = useQueryClient();
  const members = useQuery({queryKey:['members',r.fullName], queryFn:()=>api.members(r.fullName)});
  const update = useMutation({
    mutationFn: action => action(),
    onSuccess: async () => {
      await Promise.all(['repo','repos','members'].map(k => client.invalidateQueries({queryKey:[k]})));
      setUsername('');
    }
  });
  const roles = ['viewer','contributor','maintainer'];
  if (r.role === 'owner') roles.push('administrator');
  return <div className="space-y-4">
    <form className="panel10 space-y-4" onSubmit={e=>{
      e.preventDefault();
      if (visibility === 'public' && r.visibility === 'private' && !confirm('Make all repository history and files public?')) return;
      update.mutate(()=>api.updateRepo(r.fullName,{description,visibility}));
    }}>
      <h2 className="font-semibold">Repository settings</h2>
      <label className="block">Description
        <textarea className="field10 mt-2 block w-full" maxLength={500} value={description} onChange={e=>setDescription(e.target.value)}/>
      </label>
      <label>Visibility <select className="field10" value={visibility} onChange={e=>setVisibility(e.target.value)}>
        <option value="private">Private</option><option value="public">Public</option>
      </select></label>
      <button disabled={update.isPending} className="primary10 ml-3">Save changes</button>
    </form>
    <section className="panel10 space-y-4">
      <h2 className="font-semibold">Collaborators</h2>
      <form className="flex flex-wrap gap-2" onSubmit={e=>{
        e.preventDefault();
        update.mutate(()=>api.saveMember(r.fullName,{username:username.trim(),role}));
      }}>
        <input required className="field10" placeholder="Username" aria-label="Username" value={username} onChange={e=>setUsername(e.target.value)}/>
        <select aria-label="Role" className="field10" value={role} onChange={e=>setRole(e.target.value)}>
          {roles.map(name=><option key={name}>{name}</option>)}
        </select>
        <button className="primary10" disabled={update.isPending}>Add or update</button>
      </form>
      {members.isError && <p role="alert">{members.error.message}</p>}
      {members.data?.members.map(m=><div key={m.userId} className="flex flex-wrap items-center gap-3">
        <span>@{m.username} · {m.role}</span>
        {roles.includes(m.role) && <>
          <button className="link10" onClick={()=>{setUsername(m.username);setRole(m.role);}}>Edit</button>
          <button disabled={update.isPending} className="text-[var(--bf-danger)]" onClick={()=>{
            if (confirm('Remove @' + m.username + ' from ' + r.fullName + '?')) update.mutate(()=>api.removeMember(r.fullName,m.username));
          }}>Remove</button>
        </>}
      </div>)}
    </section>
    {update.isError && <p role="alert">{update.error.message}</p>}
    {update.isSuccess && <p role="status">Changes saved.</p>}
  </div>;
}
