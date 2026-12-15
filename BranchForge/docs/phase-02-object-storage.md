# Phase 02 — Object Types, Prefix Resolution & Integrity Verification

## 1. Object Formats

All four immutable object types share the framing `<type> <byteLength>\0<contentBytes>` before SHA-256 hashing and Zlib compression:

1. **`blob`**: Raw file bytes (`Buffer`). Binary content is detected via NUL-byte sampling (`isBinaryBuffer`) for safe CLI display.
2. **`tree`**: Entries sorted lexicographically by `name`:
   ```text
   <mode> <blob|tree> <64-hex-sha256>\t<entryName>
   ```
   Names containing `/`, `\`, `\0`, `.`, `..`, or duplicates within the same tree are rejected to prevent path traversal.
3. **`commit`**:
   ```text
   tree <root-tree-sha256>
   parent <parent-sha256>   # 0 for root, 1 for linear, 2+ for merge commits
   author <Name <email>>
   timestamp <ISO-8601>

   <commit message>
   ```
4. **`tag`**:
   ```text
   object <target-sha256>
   type <blob|tree|commit|tag>
   tag <tag-name>
   tagger <Name <email>>
   timestamp <ISO-8601>

   <annotation message>
   ```

## 2. Unambiguous Hash Prefix Resolution

`ObjectStore.resolveHash(prefix)` accepts 4–64 lowercase hex characters:
- Looks up `.forge/objects/<first2>/` and filters filenames starting with `<remaining>`.
- Rejects `< 4` chars (`INVALID_HASH_PREFIX`), `0` matches (`OBJECT_NOT_FOUND`), and `> 1` matches (`AMBIGUOUS_HASH_PREFIX`).

## 3. Repository Verification (`forge verify`)

`verifyRepository()` checks:
1. Every stored object's Zlib stream, header byte length, SHA-256 digest, and structured syntax.
2. Referential reachability: every tree child, commit root tree/parents, and tag target exists.
3. `HEAD`, all refs under `.forge/refs/{heads,remotes,tags}`, and all `.forge/index` hashes point to existing objects.
