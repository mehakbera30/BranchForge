export function ArchitecturePage({ title = 'Architecture & Internals', phaseNote = null }) {
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="border-b border-[var(--bf-border)] pb-3">
        <h1 className="text-lg font-semibold">{title}</h1>
        {phaseNote && (
          <p className="mt-1 text-xs text-[var(--bf-accent)]">{phaseNote}</p>
        )}
      </div>
      <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs leading-relaxed text-[var(--bf-text-muted)]">
        <p>
          BranchForge stores immutable <code className="font-mono text-[var(--bf-text)]">blob</code>,{' '}
          <code className="font-mono text-[var(--bf-text)]">tree</code>,{' '}
          <code className="font-mono text-[var(--bf-text)]">commit</code>, and{' '}
          <code className="font-mono text-[var(--bf-text)]">tag</code> objects in a two-level
          SHA-256 content-addressable store (<code className="font-mono text-[var(--bf-text)]">.forge/objects/</code>)
          with Zlib compression, exclusive lockfiles, and atomic renames.
        </p>
      </div>
    </div>
  );
}
