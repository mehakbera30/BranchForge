import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

export function CreateRepoDialog({ open, onClose }) {
  const dialogRef = useRef(null);
  const nameRef = useRef(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const auth = useWorkspaceStore((s) => s.auth);
  const demoMode = useWorkspaceStore((s) => s.demoMode);
  const exitDemoMode = useWorkspaceStore((s) => s.exitDemoMode);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState('public');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setErrorMsg('');
      dialog.showModal();
      requestAnimationFrame(() => nameRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const createMutation = useMutation({
    mutationFn: (payload) => api.createRepo(payload),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['repos'] });
      onClose();
      setName('');
      setDescription('');
      const r = data.repository;
      navigate(`/repo/${r.ownerUsername}/${r.name}`);
    },
    onError: (err) => {
      setErrorMsg(err.message || 'Could not create repository.');
    }
  });

  function handleSubmit(e) {
    e.preventDefault();
    if (demoMode) {
      setErrorMsg('Demo mode is read-only for production repositories. Exit demo mode to create a live repository.');
      return;
    }
    if (!auth.accessToken) {
      setErrorMsg('Please sign in first to create a repository.');
      return;
    }
    createMutation.mutate({ name, description, visibility });
  }

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="create-repo-title"
      onClose={onClose}
      className="m-auto w-full max-w-md rounded-lg p-5 shadow-2xl"
    >
      <div className="mb-4 flex items-center justify-between border-b border-[var(--bf-border)] pb-2.5">
        <h1 id="create-repo-title" className="text-base font-semibold">
          Create Repository
        </h1>
        <button
          type="button"
          onClick={onClose}
          className="rounded px-2 py-0.5 text-xs text-[var(--bf-text-muted)] hover:bg-[var(--bf-elevated)] hover:text-[var(--bf-text)]"
        >
          Close
        </button>
      </div>

      {demoMode && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded border border-[var(--bf-warning)]/40 bg-[var(--bf-warning)]/10 px-3 py-2 text-xs text-[var(--bf-warning)]">
          <span>Demo mode cannot mutate live storage.</span>
          <button
            type="button"
            onClick={() => exitDemoMode()}
            className="rounded border border-[var(--bf-warning)]/50 px-2 py-0.5 font-semibold hover:bg-[var(--bf-warning)]/20"
          >
            Exit Demo
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label htmlFor="repo-name-input" className="mb-1 block text-xs font-medium text-[var(--bf-text-muted)]">
            Repository name
          </label>
          <input
            ref={nameRef}
            id="repo-name-input"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="FlowStudio"
            className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-3 py-1.5 font-mono text-sm text-[var(--bf-text)] focus:border-[var(--bf-accent)] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="repo-desc-input" className="mb-1 block text-xs font-medium text-[var(--bf-text-muted)]">
            Description (optional)
          </label>
          <input
            id="repo-desc-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Distributed version control engine..."
            className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-3 py-1.5 text-sm text-[var(--bf-text)] focus:border-[var(--bf-accent)] focus:outline-none"
          />
        </div>

        <fieldset className="flex gap-4">
          <legend className="mb-1 text-xs font-medium text-[var(--bf-text-muted)]">Visibility</legend>
          {['public', 'private'].map((v) => (
            <label key={v} className="flex cursor-pointer items-center gap-1.5 text-xs capitalize">
              <input
                type="radio"
                name="visibility"
                value={v}
                checked={visibility === v}
                onChange={() => setVisibility(v)}
                className="accent-[var(--bf-accent)]"
              />
              {v}
            </label>
          ))}
        </fieldset>

        {errorMsg && (
          <p className="rounded border border-[var(--bf-danger)]/40 bg-[var(--bf-danger)]/10 px-3 py-2 text-xs text-[var(--bf-danger)]">
            {errorMsg}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[var(--bf-border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bf-elevated)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={createMutation.isPending || demoMode}
            className="rounded bg-[var(--bf-accent)] px-3.5 py-1.5 text-xs font-semibold text-[#090C10] transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {createMutation.isPending ? 'Creating...' : 'Create Repository'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
