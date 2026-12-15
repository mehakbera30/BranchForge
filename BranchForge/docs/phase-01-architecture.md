# Phase 01 — Monorepo, Object Storage Foundation & Repository Initialization

## 1. Content-Addressable Storage (CAS)

BranchForge stores immutable objects under `.forge/objects/<hh>/<62-char-rest>` using a deterministic binary framing:

```text
<type> <byteLength>\0<contentBytes>
```

1. **Deterministic Hashing:** SHA-256 is computed over the exact header + raw bytes **before** Zlib compression.
2. **Deduplication:** Identical content produces the exact same 64-character hex digest and is automatically reused.
3. **Integrity Verification:** Every `readObject` inflates Zlib bytes, checks header syntax and byte length, and recomputes SHA-256 to reject bit-rot or tampering (`CorruptObjectError`).
4. **Crash Safety:** Writes go to a temporary file in the same directory, flush (`fsync`), and atomically `rename()` into place.

## 2. `.forgeignore` Matching Rules

- `.forge/` is always ignored internally and never tracked.
- Blank lines and lines beginning with `#` are ignored.
- Leading `/` anchors a pattern to the repository root (e.g. `/root-only.txt`).
- Trailing `/` matches directories and all descendants (e.g. `dist/`), without ignoring a regular file of the same name.
- `*` matches within a path segment; `**` matches across segments; `?` matches a single non-slash character.
- Unanchored patterns without `/` match basenames at any depth (e.g. `*.log`).
