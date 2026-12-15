import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * Accessible copy button following modern-web-guidance:
 * - Minimum 24x24 tap target, type="button", explicit aria-label
 * - Live status region outside the button with non-disabling state feedback
 */
export function CopyButton({ text, label = 'Copy to clipboard', className = '' }) {
  const [status, setStatus] = useState('idle'); // 'idle' | 'copied' | 'failed'
  const [announcement, setAnnouncement] = useState('');
  const timerRef = useRef(null);
  const lastMsgRef = useRef('');

  useEffect(() => () => clearTimeout(timerRef.current), []);

  async function handleCopy() {
    if (!text) return;
    clearTimeout(timerRef.current);

    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }

    let msg = ok ? 'Copied' : 'Copy failed';
    if (msg === lastMsgRef.current) msg += '\u00A0';
    lastMsgRef.current = msg;

    setStatus(ok ? 'copied' : 'failed');
    setAnnouncement(msg);

    timerRef.current = setTimeout(() => {
      setStatus('idle');
      setAnnouncement('');
    }, 2000);
  }

  return (
    <span className="relative inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={handleCopy}
        aria-label={label}
        data-copied={status === 'copied' ? '' : undefined}
        data-failed={status === 'failed' ? '' : undefined}
        className={`inline-flex min-h-[28px] min-w-[28px] items-center justify-center rounded border border-[var(--bf-border)] bg-[var(--bf-elevated)] px-2 py-1 text-xs text-[var(--bf-text-muted)] transition-colors duration-150 hover:border-[var(--bf-accent)] hover:text-[var(--bf-text)] focus-visible:outline-2 focus-visible:outline-[var(--bf-accent)] ${className}`}
      >
        {status === 'copied' ? (
          <Check className="h-3.5 w-3.5 text-[var(--bf-success)]" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
      <span
        role="status"
        className={`text-xs font-medium transition-opacity duration-150 ${
          announcement ? 'opacity-100' : 'pointer-events-none opacity-0'
        } ${status === 'failed' ? 'text-[var(--bf-danger)]' : 'text-[var(--bf-success)]'}`}
      >
        {announcement}
      </span>
    </span>
  );
}
