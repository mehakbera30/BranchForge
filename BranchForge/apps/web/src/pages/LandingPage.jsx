import { MotionConfig, motion } from 'framer-motion';
import { Link, useOutletContext } from 'react-router-dom';
import { ArrowRight, Cpu, GitBranch, GitMerge, ShieldCheck, Terminal } from 'lucide-react';
import { CopyButton } from '../components/CopyButton.jsx';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

const CLI_SNIPPET = `$ npm install -g @branchforge/cli
$ forge init
Repository initialized
$ forge add .
24 files staged
$ forge commit -m "Build something incredible"
Commit created 8f2c91a`;

const GRAPH_NODES = [
  { id: 'a83fd21', x: 30, y: 80, label: 'a83fd21' },
  { id: 'bd391a2', x: 115, y: 80, label: 'bd391a2' },
  { id: 'c229ef1', x: 205, y: 34, label: 'c229ef1' },
  { id: 'd11fa82', x: 295, y: 34, label: 'd11fa82' },
  { id: 'e02dc71', x: 205, y: 124, label: 'e02dc71' },
  { id: 'f72ba91', x: 295, y: 124, label: 'f72ba91' },
  { id: 'a77de34', x: 385, y: 80, label: 'a77de34' },
  { id: 'b92cf16', x: 470, y: 80, label: 'b92cf16' }
];

const GRAPH_EDGES = [
  ['a83fd21', 'bd391a2'],
  ['bd391a2', 'c229ef1'],
  ['c229ef1', 'd11fa82'],
  ['bd391a2', 'e02dc71'],
  ['e02dc71', 'f72ba91'],
  ['bd391a2', 'f72ba91'],
  ['d11fa82', 'a77de34'],
  ['f72ba91', 'a77de34'],
  ['a77de34', 'b92cf16']
];

const CAPABILITIES = [
  {
    icon: Cpu,
    title: 'SHA-256 Content-Addressable Store',
    desc: 'Immutable blobs, trees, commits, and tags hashed before Zlib compression with automatic deduplication.'
  },
  {
    icon: GitMerge,
    title: 'LCS, Myers & 3-Way Merge',
    desc: 'Custom diff and three-way merge engine preserving overlapping, add-add, and modify-delete conflicts.'
  },
  {
    icon: GitBranch,
    title: 'Incremental Sync & CAS Refs',
    desc: 'Delta negotiation, resumable batch transfers, reachability verification, and atomic Compare-And-Swap updates.'
  },
  {
    icon: ShieldCheck,
    title: 'Zero-Cost Local Architecture',
    desc: 'Runs completely offline for local commits and connects to Node/Express/MongoDB for ₹0 team hosting.'
  }
];

export function LandingPage() {
  const outlet = useOutletContext() || {};
  const enterDemoMode = useWorkspaceStore((s) => s.enterDemoMode);
  const nodeMap = Object.fromEntries(GRAPH_NODES.map((n) => [n.id, n]));

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto max-w-6xl space-y-8">
      {/* Hero */}
      <section className="grid gap-6 rounded-lg border border-[var(--bf-border)] bg-[var(--bf-surface)] p-6 lg:grid-cols-2">
        <div className="flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--bf-accent)]">
              BranchForge Engine v0.1
            </span>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Understand every change. Own your history.
            </h1>
            <p className="text-sm text-[var(--bf-text-muted)]">
              Build, version, visualize, and collaborate on code with a distributed version control
              engine built from scratch in ES6+ JavaScript.
            </p>
          </div>

          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => outlet.openCreateRepo?.()}
              className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-accent)] px-3.5 py-2 text-xs font-semibold text-[#090C10] hover:opacity-90"
            >
              <span>Create Repository</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <Link
              to="/repo/demo/mehakbera30/FlowStudio"
              onClick={() => enterDemoMode()}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-3.5 py-2 text-xs font-medium hover:border-[var(--bf-accent)]"
            >
              <span>Explore Demo</span>
            </Link>
            <Link
              to="/cli-setup"
              className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] px-3.5 py-2 text-xs font-medium text-[var(--bf-text-muted)] hover:text-[var(--bf-text)]"
            >
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Install CLI</span>
            </Link>
          </div>
        </div>

        {/* Animated Commit Graph + CLI Preview */}
        <div className="space-y-3">
          <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-bg)] p-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--bf-text-muted)]">
              <span className="font-mono">Commit DAG Preview (left → right)</span>
              <span className="font-mono text-[var(--bf-accent)]">main • a77de34</span>
            </div>
            <svg viewBox="0 0 540 160" className="h-32 w-full">
              {GRAPH_EDGES.map(([from, to], idx) => {
                const a = nodeMap[from];
                const b = nodeMap[to];
                return (
                  <motion.line
                    key={`${from}-${to}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="var(--bf-border)"
                    strokeWidth="2"
                    initial={{ pathLength: 0.2, opacity: 0.4 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={{ duration: 0.25, delay: idx * 0.03 }}
                  />
                );
              })}
              {GRAPH_NODES.map((n, idx) => (
                <motion.g
                  key={n.id}
                  initial={{ scale: 0.85, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ duration: 0.2, delay: idx * 0.03 }}
                >
                  <rect
                    x={n.x - 28}
                    y={n.y - 13}
                    width="56"
                    height="26"
                    rx="5"
                    fill="var(--bf-elevated)"
                    stroke={n.id === 'b92cf16' ? 'var(--bf-accent)' : 'var(--bf-border)'}
                    strokeWidth="1.5"
                  />
                  <text
                    x={n.x}
                    y={n.y + 4}
                    textAnchor="middle"
                    fill="var(--bf-text)"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {n.label}
                  </text>
                </motion.g>
              ))}
            </svg>
          </div>

          <div className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-bg)] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[11px] text-[var(--bf-text-muted)]">
                Quick CLI Preview (proposed package @branchforge/cli)
              </span>
              <CopyButton text={CLI_SNIPPET} label="Copy CLI quickstart commands" />
            </div>
            <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-[var(--bf-text)]">
              <code>{CLI_SNIPPET}</code>
            </pre>
          </div>
        </div>
      </section>

      {/* Capabilities */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-[var(--bf-text)]">Core Engineering Capabilities</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <div
                key={cap.title}
                className="rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4"
              >
                <Icon className="mb-2 h-4 w-4 text-[var(--bf-accent)]" aria-hidden="true" />
                <h3 className="text-xs font-semibold">{cap.title}</h3>
                <p className="mt-1 text-xs text-[var(--bf-text-muted)]">{cap.desc}</p>
              </div>
            );
          })}
        </div>
      </section>
      </div>
    </MotionConfig>
  );
}
