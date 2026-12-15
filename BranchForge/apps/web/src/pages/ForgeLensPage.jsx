import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { MotionConfig, motion } from 'framer-motion';
import {
  Activity,
  CheckCircle2,
  FlaskConical,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipBack,
  SkipForward,
  Upload
} from 'lucide-react';
import { api } from '../services/apiClient.js';
import { DEMO_FORGELENS_TRACES } from '../features/forgeLens/demoTraces.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

export function ForgeLensPage() {
  const openInspector = useWorkspaceStore((s) => s.openInspector);
  const demoMode = useWorkspaceStore((s) => s.demoMode);
  const enterDemoMode = useWorkspaceStore((s) => s.enterDemoMode);
  const auth = useWorkspaceStore((s) => s.auth);

  const [traces, setTraces] = useState(() => (demoMode ? DEMO_FORGELENS_TRACES : []));
  const [selectedRepoFull, setSelectedRepoFull] = useState('');
  const [selectedOpIdx, setSelectedOpIdx] = useState(0);
  const [stepIdx, setStepIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  const [bridgeUrl, setBridgeUrl] = useState('http://127.0.0.1:4100/events');
  const [bridgeStatus, setBridgeStatus] = useState('disconnected'); // disconnected | connecting | connected | error
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState('');

  const reposQuery = useQuery({
    queryKey: ['repos', auth.user?.id || 'visitor'],
    queryFn: api.listRepos,
    enabled: !demoMode,
    retry: false
  });

  useEffect(() => {
    if (demoMode) {
      setTraces(DEMO_FORGELENS_TRACES);
      setSelectedOpIdx(0);
    }
  }, [demoMode]);

  async function loadLiveRepoEvents(fullName) {
    setSelectedRepoFull(fullName);
    if (!fullName) return;
    const [owner, repo] = fullName.split('/');
    try {
      const data = await api.listEvents(owner, repo);
      setTraces(data.traces || []);
      setSelectedOpIdx(0);
    } catch {
      setTraces([]);
    }
  }

  const activeTrace = traces[selectedOpIdx] || traces[0];
  const stages = activeTrace?.stages || [];
  const activeStage = stages[stepIdx] || stages[0];

  useEffect(() => {
    setStepIdx(0);
    setIsPlaying(false);
  }, [selectedOpIdx]);

  useEffect(() => {
    if (!isPlaying || stages.length === 0) return undefined;
    const ms = Math.round(1200 / speed);
    const timer = setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= stages.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, ms);
    return () => clearInterval(timer);
  }, [isPlaying, speed, stages.length]);

  async function connectBridge() {
    setBridgeStatus('connecting');
    try {
      const res = await fetch(bridgeUrl);
      const data = await res.json();
      if (Array.isArray(data.traces) && data.traces.length > 0) {
        setTraces(data.traces);
        setSelectedOpIdx(0);
      }
      setBridgeStatus('connected');

      const es = new EventSource(`${bridgeUrl.replace(/\/$/, '')}/stream`);
      es.onmessage = (event) => {
        try {
          const incoming = JSON.parse(event.data);
          setTraces((prev) => [incoming, ...prev]);
          setSelectedOpIdx(0);
        } catch {
          // ignore malformed frames
        }
      };
      es.onerror = () => setBridgeStatus('error');
    } catch {
      setBridgeStatus('error');
    }
  }

  function handleLoadJson() {
    setPasteError('');
    try {
      const parsed = JSON.parse(pasteText);
      const loaded = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.traces)
          ? parsed.traces
          : [parsed];
      if (!loaded.length || !loaded[0].stages) {
        setPasteError('Expected JSON output from "forge visualize --json".');
        return;
      }
      setTraces(loaded);
      setSelectedOpIdx(0);
      setPasteOpen(false);
      setPasteText('');
    } catch (err) {
      setPasteError(err.message);
    }
  }

  const reused = activeTrace?.summary?.objectsReused ?? 0;
  const totalObjects = reused + (activeTrace?.summary?.newObjects ?? 0);
  const reusedRatio = totalObjects ? Math.round(100 * reused / totalObjects) : 0;

  return (
    <MotionConfig reducedMotion="user">
      <div className="mx-auto max-w-6xl space-y-5">
      {/* Header & Trace Source Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--bf-border)] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--bf-accent)]" />
            <h1 className="text-lg font-semibold">ForgeLens Engine Visualizer</h1>
            {activeTrace?.isDemo && (
              <span className="rounded border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-1.5 py-0.5 font-mono text-[10px] text-[var(--bf-warning)]">
                DEMO DATA
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--bf-text-muted)]">
            Step through internal engine stages, inspect SHA-256 object reuse, and compare repository state before & after each command.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!demoMode && (reposQuery.data?.repositories || []).length > 0 && (
            <select
              aria-label="Load telemetry from hosted repository"
              value={selectedRepoFull}
              onChange={(e) => loadLiveRepoEvents(e.target.value)}
              className="rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 py-1 font-mono text-xs"
            >
              <option value="">Select repository events...</option>
              {reposQuery.data.repositories.map((r) => (
                <option key={r.id} value={r.fullName}>
                  {r.fullName}
                </option>
              ))}
            </select>
          )}
          <input
            type="url"
            value={bridgeUrl}
            onChange={(e) => setBridgeUrl(e.target.value)}
            aria-label="Local ForgeLens bridge URL"
            className="w-56 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 py-1 font-mono text-xs"
          />
          <button
            type="button"
            onClick={connectBridge}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-2.5 py-1 hover:border-[var(--bf-accent)]"
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                bridgeStatus === 'connected' ? 'text-[var(--bf-success)]' : 'text-[var(--bf-text-muted)]'
              }`}
            />
            <span>{bridgeStatus === 'connected' ? 'Live Bridge' : 'Connect Bridge'}</span>
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] px-2.5 py-1 hover:border-[var(--bf-accent)]"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Load CLI Trace</span>
          </button>
          {!demoMode && (
            <button
              type="button"
              onClick={() => {
                enterDemoMode();
                setTraces(DEMO_FORGELENS_TRACES);
                setSelectedOpIdx(0);
              }}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--bf-warning)]/50 bg-[var(--bf-warning)]/10 px-2.5 py-1 text-[var(--bf-warning)]"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>Demo Traces</span>
            </button>
          )}
        </div>
      </div>

      {traces.length === 0 && (
        <div className="space-y-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-6 text-center text-xs">
          <p className="font-medium text-[var(--bf-text)]">No ForgeLens traces loaded</p>
          <p className="text-[var(--bf-text-muted)]">
            Select a repository above, connect a live CLI bridge (<code className="font-mono">forge visualize --serve</code>), paste JSON (<code className="font-mono">forge visualize --json</code>), or open Demo Traces.
          </p>
        </div>
      )}

      {pasteOpen && (
        <div className="space-y-2 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
          <p className="font-medium">
            Paste JSON from <code className="font-mono text-[var(--bf-accent)]">forge visualize --json</code>:
          </p>
          <textarea
            rows={4}
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder='{"ok":true,"traces":[...]}'
            className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-2 font-mono text-xs"
          />
          {pasteError && <p className="text-[var(--bf-danger)]">{pasteError}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              className="rounded border border-[var(--bf-border)] px-3 py-1"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleLoadJson}
              className="rounded bg-[var(--bf-accent)] px-3 py-1 font-semibold text-[#090C10]"
            >
              Import Trace
            </button>
          </div>
        </div>
      )}

      {/* Operation Selector & Playback Controls */}
      {activeTrace && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="op-select" className="text-[var(--bf-text-muted)]">
            Operation:
          </label>
          <select
            id="op-select"
            value={selectedOpIdx}
            onChange={(e) => setSelectedOpIdx(Number(e.target.value))}
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2.5 py-1 font-mono text-xs text-[var(--bf-accent)]"
          >
            {traces.map((t, idx) => (
              <option key={t.operationId || idx} value={idx}>
                {t.command} ({t.durationMs} ms)
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setStepIdx((s) => Math.max(0, s - 1));
            }}
            disabled={stepIdx === 0}
            aria-label="Previous step"
            className="rounded border border-[var(--bf-border)] px-2 py-1 hover:bg-[var(--bf-elevated)] disabled:opacity-40"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (!isPlaying && stepIdx >= stages.length - 1) setStepIdx(0);
              setIsPlaying((p) => !p);
            }}
            className="inline-flex items-center gap-1.5 rounded bg-[var(--bf-accent)] px-3 py-1 font-semibold text-[#090C10] hover:opacity-90"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setStepIdx((s) => Math.min(stages.length - 1, s + 1));
            }}
            disabled={stepIdx >= stages.length - 1}
            aria-label="Next step"
            className="rounded border border-[var(--bf-border)] px-2 py-1 hover:bg-[var(--bf-elevated)] disabled:opacity-40"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setStepIdx(0);
              setIsPlaying(true);
            }}
            aria-label="Replay from start"
            className="inline-flex items-center gap-1 rounded border border-[var(--bf-border)] px-2 py-1 hover:bg-[var(--bf-elevated)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Replay</span>
          </button>

          <select
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            aria-label="Playback speed"
            className="rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-2 py-1 font-mono text-xs"
          >
            <option value={0.5}>0.5×</option>
            <option value={1}>1×</option>
            <option value={2}>2×</option>
            <option value={4}>4×</option>
          </select>
        </div>
      </div>

      {/* Stage Stepper + Animated Objects Canvas */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 lg:col-span-2">
          <div className="flex flex-wrap gap-2">
            {stages.map((st, idx) => {
              const current = idx === stepIdx;
              const passed = idx < stepIdx;
              return (
                <button
                  key={`${st.stage}-${idx}`}
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setStepIdx(idx);
                  }}
                  className={`rounded border px-2.5 py-1.5 text-left text-xs transition-colors duration-150 ${
                    current
                      ? 'border-[var(--bf-accent)] bg-[var(--bf-accent)]/15 text-[var(--bf-accent)]'
                      : passed
                        ? 'border-[var(--bf-success)]/40 bg-[var(--bf-elevated)] text-[var(--bf-text)]'
                        : 'border-[var(--bf-border)] bg-[var(--bf-bg)] text-[var(--bf-text-muted)]'
                  }`}
                >
                  <span className="font-mono text-[10px]">0{idx + 1}</span> {st.stage}
                </button>
              );
            })}
          </div>

          {activeStage && (
            <motion.div
              key={`${activeTrace.operationId}-${stepIdx}`}
              initial={{ opacity: 0.4, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              className="space-y-3 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[var(--bf-accent)]">
                  Stage {stepIdx + 1}: {activeStage.stage}
                </h2>
                <span className="font-mono text-xs text-[var(--bf-text-muted)]">
                  {activeStage.durationMs} ms
                </span>
              </div>
              <p className="text-xs text-[var(--bf-text)]">{activeStage.detail}</p>
              <p className="rounded border border-[var(--bf-border)] bg-[var(--bf-surface)] p-2.5 text-xs text-[var(--bf-text-muted)]">
                <strong className="text-[var(--bf-text)]">Algorithm Note:</strong> {activeStage.explanation}
              </p>

              {activeStage.nodes && activeStage.nodes.length > 0 && (
                <div>
                  <p className="mb-2 text-[11px] font-medium text-[var(--bf-text-muted)]">
                    Interactive Objects (click node to inspect)
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {activeStage.nodes.map((node) => (
                      <button
                        key={`${node.id}-${node.label}`}
                        type="button"
                        onClick={() =>
                          openInspector({
                            hash: node.id,
                            shortHash: node.shortHash,
                            message: `${node.type.toUpperCase()} — ${node.label}`,
                            author: node.reused ? 'Reused from CAS object store' : 'Newly created object'
                          })
                        }
                        className={`flex items-center justify-between rounded border px-3 py-2 text-left text-xs transition-colors duration-150 ${
                          node.reused
                            ? 'border-[var(--bf-success)]/50 bg-[var(--bf-success)]/10'
                            : 'border-[var(--bf-accent)]/50 bg-[var(--bf-accent)]/10'
                        }`}
                      >
                        <div>
                          <div className="font-mono text-[11px] font-semibold">
                            [{node.type}] {node.shortHash}
                          </div>
                          <div className="truncate text-[11px] text-[var(--bf-text-muted)]">
                            {node.label}
                          </div>
                        </div>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                            node.reused
                              ? 'text-[var(--bf-success)]'
                              : 'text-[var(--bf-accent)]'
                          }`}
                        >
                          {node.reused ? 'REUSED' : 'NEW'}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </div>

        {/* Before / After State & Deduplication Summary */}
        <div className="space-y-3 rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)] p-4 text-xs">
          <h2 className="font-semibold">Repository State Comparison</h2>
          <div className="space-y-2 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-3 font-mono text-[11px]">
            <div>
              <span className="text-[var(--bf-text-muted)]">Before HEAD: </span>
              <span>{activeTrace?.beforeState?.headHash?.slice(0, 7) || 'unborn'}</span>
            </div>
            <div>
              <span className="text-[var(--bf-text-muted)]">After HEAD:  </span>
              <span className="text-[var(--bf-accent)]">
                {activeTrace?.afterState?.headHash?.slice(0, 7) || 'unborn'}
              </span>
            </div>
            <div>
              <span className="text-[var(--bf-text-muted)]">Branch:      </span>
              <span>{activeTrace?.afterState?.branch || activeTrace?.beforeState?.branch || 'main'}</span>
            </div>
          </div>

          <div className="space-y-1.5 rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-3">
            <div className="flex justify-between">
              <span className="text-[var(--bf-text-muted)]">Files processed</span>
              <span className="font-mono">{activeTrace?.summary?.filesProcessed ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--bf-text-muted)]">Objects reused</span>
              <span className="font-mono text-[var(--bf-success)]">
                {activeTrace?.summary?.objectsReused ?? 0} ({reusedRatio}%)
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--bf-text-muted)]">New objects</span>
              <span className="font-mono text-[var(--bf-accent)]">
                {activeTrace?.summary?.newObjects ?? 0}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--bf-text-muted)]">Bytes deduplicated</span>
              <span className="font-mono">
                {Math.round((activeTrace?.summary?.bytesSaved ?? 0) / 1024)} KB
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Measured Execution Timeline Table */}
      <section className="overflow-hidden rounded-md border border-[var(--bf-border)] bg-[var(--bf-surface)]">
        <div className="border-b border-[var(--bf-border)] px-4 py-2 text-xs font-semibold">
          Execution Timeline ({activeTrace?.command})
        </div>
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[var(--bf-border)] bg-[var(--bf-elevated)] text-[var(--bf-text-muted)]">
            <tr>
              <th className="px-4 py-2 font-medium">Operation</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--bf-border)]">
            {stages.map((st, idx) => (
              <tr
                key={`${st.stage}-${idx}`}
                onClick={() => setStepIdx(idx)}
                className={`cursor-pointer ${
                  idx === stepIdx ? 'bg-[var(--bf-accent)]/10' : 'hover:bg-[var(--bf-elevated)]/50'
                }`}
              >
                <td className="px-4 py-2 font-medium">{st.stage}</td>
                <td className="px-4 py-2">
                  <span className="inline-flex items-center gap-1 capitalize text-[var(--bf-success)]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {st.status}
                  </span>
                </td>
                <td className="px-4 py-2 font-mono text-[var(--bf-text-muted)]">{st.durationMs} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
        </>
      )}
      </div>
    </MotionConfig>
  );
}
