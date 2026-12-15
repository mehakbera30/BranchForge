import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

export function AuthPage() {
  const navigate = useNavigate();
  const setAuth = useWorkspaceStore((s) => s.setAuth);

  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const mutation = useMutation({
    mutationFn: (action) =>
      mode === 'verify'
        ? api.login({ identifier: username, password, verificationCode: action === 'resend' ? undefined : code })
        : mode === 'login'
        ? api.login({ identifier: username, password })
        : api.register({ username, email, displayName: username, password }),
    onSuccess: (data) => {
      if (data.verificationRequired) {
        setMode('verify');
        setCode('');
        setNotice(data.sent ? 'Check your inbox and spam folder for your eight-digit code.' :
          'Use the most recent code. You can resend once every 60 seconds.');
        return;
      }
      setAuth({
        user: data.user,
        accessToken: data.accessToken,
        refreshToken: data.refreshToken
      });
      navigate('/dashboard');
    },
    onError: (err) => {
      if (err.code === 'MAIL_UNAVAILABLE') setMode('login');
      setErrorMsg(err.message || 'Authentication failed.');
    }
  });

  function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate();
  }

  if (mode === 'verify') {
    return <form onSubmit={handleSubmit} className="mx-auto mt-8 max-w-md space-y-4 rounded-lg border border-[var(--bf-border)] bg-[var(--bf-surface)] p-6 text-sm">
      <h1 className="text-lg font-semibold">Verify your email</h1>
      <p role="status">{notice} Codes expire in 10 minutes.</p>
      <label className="block">Verification code
        <input required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={8} pattern="[0-9]{8}"
          className="mt-2 w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-3 font-mono tracking-widest"
          value={code} onChange={e => setCode(e.target.value)} />
      </label>
      {errorMsg && <p role="alert" className="text-[var(--bf-danger)]">{errorMsg}</p>}
      <button disabled={mutation.isPending} className="w-full rounded bg-[var(--bf-accent)] py-2 font-semibold text-[#090C10]">Verify and sign in</button>
      <div className="flex justify-between text-xs text-[var(--bf-accent)]">
        <button type="button" disabled={mutation.isPending} onClick={() => { setErrorMsg(''); mutation.mutate('resend'); }}>Resend code</button>
        <button type="button" disabled={mutation.isPending} onClick={() => { setPassword(''); setCode(''); setErrorMsg(''); setMode('login'); }}>Back to sign in</button>
      </div>
    </form>;
  }

  return (
    <div className="mx-auto mt-8 max-w-md rounded-lg border border-[var(--bf-border)] bg-[var(--bf-surface)] p-6">
      <div className="mb-4 flex gap-2 border-b border-[var(--bf-border)] pb-3">
        {['login', 'register'].map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setMode(m);
              setErrorMsg('');
            }}
            className={`rounded px-3 py-1 text-xs font-medium capitalize ${
              mode === m
                ? 'bg-[var(--bf-elevated)] text-[var(--bf-accent)]'
                : 'text-[var(--bf-text-muted)]'
            }`}
          >
            {m === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <label htmlFor="auth-user" className="mb-1 block text-xs text-[var(--bf-text-muted)]">
            {mode === 'login' ? 'Username or email' : 'Username'}
          </label>
          <input
            id="auth-user"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-3 py-1.5 text-sm focus:border-[var(--bf-accent)] focus:outline-none"
          />
        </div>

        {mode === 'register' && (
          <div>
            <label htmlFor="auth-email" className="mb-1 block text-xs text-[var(--bf-text-muted)]">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-3 py-1.5 text-sm focus:border-[var(--bf-accent)] focus:outline-none"
            />
          </div>
        )}

        <div>
          <label htmlFor="auth-pass" className="mb-1 block text-xs text-[var(--bf-text-muted)]">
            Password (min 8 chars)
          </label>
          <input
            id="auth-pass"
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] px-3 py-1.5 text-sm focus:border-[var(--bf-accent)] focus:outline-none"
          />
        </div>

        {errorMsg && (
          <p className="rounded border border-[var(--bf-danger)]/40 bg-[var(--bf-danger)]/10 px-3 py-2 text-xs text-[var(--bf-danger)]">
            {errorMsg}
          </p>
        )}

        <button
          type="submit"
          disabled={mutation.isPending}
          className="w-full rounded bg-[var(--bf-accent)] py-2 text-xs font-semibold text-[#090C10] hover:opacity-90 disabled:opacity-50"
        >
          {mutation.isPending ? 'Submitting...' : mode === 'login' ? 'Sign In' : 'Create Account'}
        </button>
      </form>
    </div>
  );
}
