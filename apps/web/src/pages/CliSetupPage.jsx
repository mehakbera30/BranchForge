import { CopyButton } from '../components/CopyButton.jsx';

const COMMAND_GROUPS = [
  {
    title: 'Local Snapshots & History',
    code: `forge init
forge add .
forge commit -m "Initial commit"
forge status
forge log --graph
forge diff --staged
forge restore <file>`
  },
  {
    title: 'Branching & Three-Way Merging',
    code: `forge branch feature-auth
forge checkout feature-auth
forge branch --compare main feature-auth
forge checkout main
forge merge feature-auth`
  },
  {
    title: 'Remote Synchronization',
    code: `forge login --url http://localhost:4000
forge remote add origin http://localhost:4000/<user>/<repo>
forge push origin main
forge fetch origin
forge pull origin main
forge clone http://localhost:4000/<user>/<repo>`
  }
];

export function CliSetupPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="border-b border-[var(--bf-border)] pb-3">
        <h1 className="text-lg font-semibold">BranchForge CLI Setup</h1>
        <p className="mt-1 text-xs text-[var(--bf-text-muted)]">
          Run <code className="font-mono">forge</code> globally via npm workspaces link or directly via Node.js on Windows, Linux, and macOS.
        </p>
      </div>

      {COMMAND_GROUPS.map((group) => (
        <section
          key={group.title}
          className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold">{group.title}</h2>
            <CopyButton text={group.code} label={`Copy ${group.title} commands`} />
          </div>
          <pre className="overflow-x-auto rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-3 font-mono text-xs text-[var(--bf-text)]">
            <code>{group.code}</code>
          </pre>
        </section>
      ))}
    </div>
  );
}
