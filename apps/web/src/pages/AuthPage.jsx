import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../services/apiClient.js';
import { useWorkspaceStore } from '../stores/useWorkspaceStore.js';

export function AuthPage() {
  const navigate = useNavigate();
  const setAuth = useWorkspaceStore((s) => s.setAuth);
  const sessionNotice = useWorkspaceStore((s) => s.sessionNotice);

  const [mode, setMode] = useState('login'); // 'login' | 'register'
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [code, setCode] = useState('');
  const [notice, setNotice] = useState('');
  const verifying = mode === 'verify';

  const mutation = useMutation({
    mutationFn: (action) =>
      action === 'resend' ? api.resend({ identifier: username, password }) :
      verifying ? api.login({ identifier: username, password, code }) :
      mode === 'login'
        ? api.login({ identifier: username, password })
        : api.register({ username, email, displayName: username, password }),
    onSuccess: (data) => {
      if (data.verificationRequired) {
        setMode('verify');
        setNotice('Check your inbox for a six-digit code. It expires in 10 minutes.');
        setCode('');
        return;
      }
      // Refresh token is stored in an HttpOnly cookie by the server
      setAuth({
        user: data.user,
        accessToken: data.accessToken,
        refreshToken: null
      });
      navigate('/dashboard');
    },
    onError: (err) => {
      setNotice('');
      if (['VERIFY_REQUIRED', 'MAIL_FAILED'].includes(err.code)) setMode('verify');
      setErrorMsg(err.code === 'VERIFY_REQUIRED' ? 'Enter the code from your email or request another.' : err.message);
    }
  });

  function handleSubmit(e) {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate();
  }

  return (
    <div className="mx-auto mt-8 max-w-md rounded-lg border border-[var(--bf-border)] bg-[var(--bf-surface)] p-6">
      <div className="mb-4 flex gap-2 border-b border-[var(--bf-border)] pb-3">
        {import.meta.env.VITE_BF_PREVIEW === 'true' && <p className="text-xs">Temporary preview · Owner sign-in only</p>}
        {(import.meta.env.VITE_BF_PREVIEW === 'true' ? ['login'] : ['login', 'register']).map((m) => (
          <button
            disabled={mutation.isPending}
            key={m}
            type="button"
            onClick={() => {
              setMode(m);
              setNotice('');
              setCode('');
              setPassword('');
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

      {sessionNotice && (
        <p className="mb-3 rounded border border-[var(--bf-warning)]/40 bg-[var(--bf-warning)]/10 px-3 py-2 text-xs text-[var(--bf-warning)]">
          {sessionNotice}
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        {verifying ? (
          <div className="space-y-3 text-sm">
            <h2 className="font-semibold">Verify your email</h2>
            <p role="status">{notice}</p>
            <label htmlFor="email-code">Verification code</label>
            <input id="email-code" required inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value)}
              className="w-full rounded border border-[var(--bf-border)] bg-[var(--bf-bg)] p-3 font-mono tracking-widest" />
            <button type="button" disabled={mutation.isPending} className="text-[var(--bf-accent)]"
              onClick={() => { setErrorMsg(''); mutation.mutate('resend'); }}>Resend code</button>
          </div>
        ) : <>
        <div>
          <label htmlFor="auth-user"  className="mb-1 block text-xs text-[var(--bf-text-muted)]">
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

        </>}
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
          {mutation.isPending ? 'Submitting...' : verifying ? 'Verify and sign in' : mode === 'login' ? 'Sign In' : 'Create Account'}
        </button>
      </form>
    </div>
  );
}
