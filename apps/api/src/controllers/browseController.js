import { zip } from 'fflate';
import { computeStoreMetrics, flattenTree, isBinaryBuffer } from '@branchforge/core';
import { diffBuffers } from '@branchforge/diff-engine';
import { OBJECT_TYPES } from '@branchforge/shared';

async function resolveCommitHash(store, objectStore, repo, refOrHash) {
  const target = String(refOrHash || repo.defaultBranch || 'main').trim();
  if (/^[a-f0-9]{64}$/.test(target)) {
    return target;
  }

  const branchRef = await store.getRepoReference(repo.id, `refs/heads/${target}`);
  if (branchRef) return branchRef.targetHash;

  const tagRef = await store.getRepoReference(repo.id, `refs/tags/${target}`);
  if (tagRef) {
    const obj = await objectStore.readObject(tagRef.targetHash);
    if (obj.type === OBJECT_TYPES.TAG) {
      const tag = await objectStore.readTag(tagRef.targetHash);
      return tag.object;
    }
    return tagRef.targetHash;
  }

  const directRef = await store.getRepoReference(repo.id, target);
  if (directRef) return directRef.targetHash;

  if (/^[a-f0-9]{4,63}$/.test(target)) {
    return objectStore.resolveHash(target);
  }

  return null;
}

async function navigateTreePath(objectStore, rootTreeHash, subPath) {
  const clean = String(subPath || '').replace(/^\/+|\/+$/g, '');
  const segments = clean ? clean.split('/').filter(Boolean) : [];

  let currentTreeHash = rootTreeHash;
  for (const seg of segments) {
    const entries = await objectStore.readTree(currentTreeHash);
    const match = entries.find((e) => e.name === seg);
    if (!match) return null;
    if (match.type !== OBJECT_TYPES.TREE) {
      return { type: OBJECT_TYPES.BLOB, entry: match };
    }
    currentTreeHash = match.hash;
  }

  const entries = await objectStore.readTree(currentTreeHash);
  return { type: OBJECT_TYPES.TREE, hash: currentTreeHash, entries };
}

export function createBrowseController(store, storage) {
  return {
    async snapshot(req,res,next) {
      try {
        const objects=storage.getObjectStore(req.repo.id);
        const hash=await resolveCommitHash(store,objects,req.repo,req.query.ref);
        if(!hash) return res.status(404).json({message:'Push a commit first.'});
        const commit=await objects.readCommit(hash);
        const tree=await flattenTree(objects,commit.tree);
        const languages=new Map();
        const archive=req.path.endsWith('/archive');
        const contents=Object.create(null);
        let bytes=0;
        for(const [file,entry] of tree) {
          if(archive) {
            if(file.split('/').some(s=>!s || s==='.' || s==='..' || /[\\:\x00]/.test(s)))
              return res.status(422).json({message:'Unsupported archive path.'});
            const data=await objects.readBlob(entry.hash);
            bytes+=data.length;
            if(bytes>64*1024*1024 || tree.size>10000) return res.status(413).json({message:'Snapshot exceeds the 64 MiB or 10,000 file limit. Use forge clone.'});
            contents[file]=data;
          } else {
            const ext=file.split('.').pop().toLowerCase();
            const names={js:'JavaScript',mjs:'JavaScript',jsx:'JavaScript',tsx:'TypeScript',ts:'TypeScript',py:'Python',cpp:'C++',hpp:'C++',java:'Java',html:'HTML',css:'CSS',rs:'Rust',c:'C',go:'Go',md:'Markdown',json:'JSON',sh:'Shell',sql:'SQL'};
            const language=Object.hasOwn(names,ext)?names[ext]:'Other';
            languages.set(language,(languages.get(language)||0)+1);
          }
        }
        if(!archive) return res.json({files:tree.size,languages:Object.fromEntries(languages)});
        const data=await new Promise((resolve,reject)=>zip(contents,{level:1},(err,buf)=>err?reject(err):resolve(buf)));
        res.attachment(req.repo.name+'-'+hash.slice(0,7)+'.zip').send(Buffer.from(data));
      } catch(err){next(err);}
    },

    async listBranches(req, res, next) {
      try {
        const refs = await store.listRepoReferences(req.repo.id);
        const objectStore = storage.getObjectStore(req.repo.id);

        const branches = [];
        const tags = [];

        for (const r of refs) {
          if (r.name.startsWith('refs/heads/')) {
            const name = r.name.slice('refs/heads/'.length);
            let commit = null;
            try {
              commit = await objectStore.readCommit(r.targetHash);
            } catch {
              commit = null;
            }
            branches.push({
              name,
              hash: r.targetHash,
              shortHash: r.targetHash.slice(0, 7),
              isDefault: name === req.repo.defaultBranch,
              isProtected: (req.repo.protectedBranches || []).includes(name),
              subject: commit ? commit.message.split('\n')[0] : '',
              author: commit?.author || '',
              timestamp: commit?.timestamp || r.updatedAt
            });
          } else if (r.name.startsWith('refs/tags/')) {
            tags.push({
              name: r.name.slice('refs/tags/'.length),
              hash: r.targetHash,
              shortHash: r.targetHash.slice(0, 7)
            });
          }
        }

        res.json({ ok: true, defaultBranch: req.repo.defaultBranch, branches, tags });
      } catch (error) {
        next(error);
      }
    },

    async listCommits(req, res, next) {
      try {
        const refParam = req.query.ref || req.repo.defaultBranch || 'main';
        const includeAll = req.query.all === 'true' || req.query.all === '1';
        const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit || '50', 10) || 50));
        const objectStore = storage.getObjectStore(req.repo.id);
        const refs = await store.listRepoReferences(req.repo.id);

        const startHashes = [];
        if (includeAll) {
          for (const r of refs) {
            if (r.name.startsWith('refs/heads/')) {
              startHashes.push(r.targetHash);
            }
          }
        } else {
          const single = await resolveCommitHash(store, objectStore, req.repo, refParam);
          if (single) startHashes.push(single);
        }

        if (startHashes.length === 0) {
          res.json({ ok: true, empty: true, commits: [] });
          return;
        }

        const refsByHash = new Map();
        for (const r of refs) {
          const label = r.name.startsWith('refs/heads/')
            ? r.name.slice('refs/heads/'.length)
            : r.name.startsWith('refs/tags/')
              ? `tag:${r.name.slice('refs/tags/'.length)}`
              : r.name;
          if (!refsByHash.has(r.targetHash)) refsByHash.set(r.targetHash, []);
          refsByHash.get(r.targetHash).push(label);
        }

        const visited = new Set();
        const frontier = [];
        const loaded = new Map();

        async function enqueue(hash) {
          if (visited.has(hash) || loaded.has(hash)) return;
          const commit = await objectStore.readCommit(hash);
          loaded.set(hash, {
            hash,
            shortHash: hash.slice(0, 7),
            ...commit,
            refs: refsByHash.get(hash) || [],
            timeMs: Date.parse(commit.timestamp) || 0
          });
          frontier.push(loaded.get(hash));
        }

        for (const h of startHashes) {
          await enqueue(h);
        }
        const commits = [];
        while (frontier.length > 0 && commits.length < limit) {
          frontier.sort((a, b) => b.timeMs - a.timeMs);
          const current = frontier.shift();
          if (visited.has(current.hash)) continue;
          visited.add(current.hash);
          commits.push(current);
          for (const p of current.parents) {
            await enqueue(p);
          }
        }

        res.json({ ok: true, empty: false, ref: includeAll ? 'all' : refParam, commits });
      } catch (error) {
        next(error);
      }
    },

    async getTree(req, res, next) {
      try {
        const refParam = req.query.ref || req.repo.defaultBranch || 'main';
        const subPath = String(req.query.path || '').replace(/^\/+|\/+$/g, '');
        const objectStore = storage.getObjectStore(req.repo.id);
        const commitHash = await resolveCommitHash(store, objectStore, req.repo, refParam);

        if (!commitHash) {
          res.json({ ok: true, empty: true, entries: [], readme: null });
          return;
        }

        const commit = await objectStore.readCommit(commitHash);
        const node = await navigateTreePath(objectStore, commit.tree, subPath);
        if (!node || node.type !== OBJECT_TYPES.TREE) {
          res.status(404).json({ ok: false, code: 'PATH_NOT_FOUND', message: `Tree path "${subPath}" not found.` });
          return;
        }

        const entries = node.entries
          .map((e) => ({
            ...e,
            shortHash: e.hash.slice(0, 7),
            path: subPath ? `${subPath}/${e.name}` : e.name
          }))
          .sort((a, b) => {
            if (a.type !== b.type) return a.type === OBJECT_TYPES.TREE ? -1 : 1;
            return a.name.localeCompare(b.name);
          });

        // Walk the selected branch's first-parent history once for all visible rows.
        const pending = new Set(entries);
        let cursor=commit, cursorHash=commitHash;
        for(let depth=0;pending.size && depth<250;depth++) {
          const parentHash=cursor.parents[0];
          const parent=parentHash ? await objectStore.readCommit(parentHash) : null;
          const previous=parent && await navigateTreePath(objectStore,parent.tree,subPath);
          const before=new Map((previous?.entries || []).map(e=>[e.name,e]));
          for(const row of pending) {
            const old=before.get(row.name);
            if(!old || old.hash!==row.hash || old.mode!==row.mode) {
              row.subject=cursor.message.split('\n')[0];
              row.updated=cursor.timestamp;
              row.commitHash=cursorHash;
              pending.delete(row);
            }
          }
          if(!parent) break;
          cursor=parent;
          cursorHash=parentHash;
        }
        let readme = null;
        const readmeEntry = entries.find((e) => e.type === OBJECT_TYPES.BLOB && /^readme\.md$/i.test(e.name));
        if (readmeEntry) {
          const buf = await objectStore.readBlob(readmeEntry.hash);
          if (!isBinaryBuffer(buf)) {
            readme = { name: readmeEntry.name, content: buf.toString('utf8') };
          }
        }

        res.json({
          ok: true,
          empty: false,
          ref: refParam,
          commitHash,
          commit: {
            hash: commitHash,
            shortHash: commitHash.slice(0, 7),
            author: commit.author,
            timestamp: commit.timestamp,
            message: commit.message
          },
          path: subPath,
          entries,
          readme
        });
      } catch (error) {
        next(error);
      }
    },

    async getBlob(req, res, next) {
      try {
        const refParam = req.query.ref || req.repo.defaultBranch || 'main';
        const filePath = String(req.query.path || '').replace(/^\/+|\/+$/g, '');
        if (!filePath) {
          res.status(400).json({ ok: false, code: 'PATH_REQUIRED', message: 'Query parameter "path" is required.' });
          return;
        }

        const objectStore = storage.getObjectStore(req.repo.id);
        const commitHash = await resolveCommitHash(store, objectStore, req.repo, refParam);
        if (!commitHash) {
          res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'Repository has no commits.' });
          return;
        }

        const commit = await objectStore.readCommit(commitHash);
        const node = await navigateTreePath(objectStore, commit.tree, filePath);
        if (!node || node.type !== OBJECT_TYPES.BLOB) {
          res.status(404).json({ ok: false, code: 'FILE_NOT_FOUND', message: `File "${filePath}" not found.` });
          return;
        }

        const buf = await objectStore.readBlob(node.entry.hash);
        if (req.query.image==='1') {
          const mime = {png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',avif:'image/avif'};
          const suffix=filePath.split('.').pop().toLowerCase();
          if (!Object.hasOwn(mime,suffix) || buf.length>5242880) return res.status(415).json({message:'Unsupported image.'});
          return res.set('Cache-Control','private, no-store').type(mime[suffix]).send(buf);
        }
        const binary = isBinaryBuffer(buf);

        res.json({
          ok: true,
          ref: refParam,
          commitHash,
          path: filePath,
          hash: node.entry.hash,
          mode: node.entry.mode,
          byteLength: buf.length,
          binary,
          content: binary ? null : buf.toString('utf8')
        });
      } catch (error) {
        next(error);
      }
    },

    async compareCommits(req, res, next) {
      try {
        const baseRef = String(req.query.base || '');
        const targetRef = String(req.query.target || '');
        if (!baseRef || !targetRef) {
          res.status(400).json({
            ok: false,
            code: 'REFS_REQUIRED',
            message: 'Query parameters "base" and "target" are required.'
          });
          return;
        }

        const objectStore = storage.getObjectStore(req.repo.id);
        const initial = baseRef === "~empty";
        const baseHash = initial ? null : await resolveCommitHash(store, objectStore, req.repo, baseRef);
        const targetHash = await resolveCommitHash(store, objectStore, req.repo, targetRef);

        if ((!initial && !baseHash) || !targetHash) {
          res.status(404).json({ ok: false, code: 'REVISION_NOT_FOUND', message: 'Base or target revision not found.' });
          return;
        }

        const baseCommit = initial ? null : await objectStore.readCommit(baseHash);
        const targetCommit = await objectStore.readCommit(targetHash);
        if(initial && targetCommit.parents.length) return res.status(400).json({ok:false,message:"Expected an initial commit."});
        const baseMap = initial ? new Map() : await flattenTree(objectStore, baseCommit.tree);
        const targetMap = await flattenTree(objectStore, targetCommit.tree);

        const allPaths = [...new Set([...baseMap.keys(), ...targetMap.keys()])].sort();
        const files = [];
        let additions = 0;
        let deletions = 0;

        for (const filePath of allPaths) {
          const oldEntry = baseMap.get(filePath) || null;
          const newEntry = targetMap.get(filePath) || null;
          if (oldEntry && newEntry && oldEntry.hash === newEntry.hash) continue;

          const status = !oldEntry ? 'added' : !newEntry ? 'deleted' : 'modified';
          const oldBuf = oldEntry ? await objectStore.readBlob(oldEntry.hash) : null;
          const newBuf = newEntry ? await objectStore.readBlob(newEntry.hash) : null;
          const diff = diffBuffers(oldBuf, newBuf, { filePath, status });
          if (diff.changed) {
            files.push(diff);
            additions += diff.additions;
            deletions += diff.deletions;
          }
        }

        res.json({
          ok: true,
          baseHash,
          targetHash,
          summary: { filesChanged: files.length, additions, deletions },
          files
        });
      } catch (error) {
        next(error);
      }
    },

    async getInsights(req, res, next) {
      try {
        const refs = await store.listRepoReferences(req.repo.id);
        const branchTips = refs
          .filter((r) => r.name.startsWith('refs/heads/'))
          .map((r) => ({
            name: r.name.slice('refs/heads/'.length),
            hash: r.targetHash
          }));

        await storage.initRepoStorage(req.repo.id);
        const objectStore = storage.getObjectStore(req.repo.id);
        const metrics = await computeStoreMetrics(objectStore, branchTips);
        res.json({ ok: true, ...metrics });
      } catch (error) {
        next(error);
      }
    }
  };
}
