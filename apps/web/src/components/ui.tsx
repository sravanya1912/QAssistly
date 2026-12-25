import { Wifi, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';

const statusStyles: Record<string, string> = {
  AI_ACTIVE: 'bg-accent-soft text-accent',
  WAITING_FOR_AGENT: 'bg-warning/10 text-warning',
  AGENT_ACTIVE: 'bg-success/10 text-success',
  RESOLVED: 'bg-surface-muted text-muted',
  CLOSED: 'bg-surface-muted text-muted'
};

const statusLabel: Record<string, string> = {
  AI_ACTIVE: 'AI assistant',
  WAITING_FOR_AGENT: 'Waiting for agent',
  AGENT_ACTIVE: 'With an agent',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed'
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`status-pill ${statusStyles[status] ?? 'bg-surface-muted text-muted'}`}>{statusLabel[status] ?? status.replaceAll('_', ' ')}</span>;
}

export function ConnectionStatus({ online }: { online: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
      {online ? <Wifi size={13} className="text-success" /> : <WifiOff size={13} />}
      {online ? 'Live' : 'Reconnecting'}
    </span>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="m-auto max-w-sm px-6 py-10 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-md bg-accent-soft text-accent">{icon}</span>
      <h2 className="mt-4 text-lg font-semibold text-ink">{title}</h2>
      <div className="mt-2 text-sm leading-6 text-muted">{children}</div>
    </div>
  );
}

export function PageIntro({ kicker, title, description, actions }: { kicker: ReactNode; title: string; description: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <span className="eyebrow">{kicker}</span>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink">{title}</h1>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </div>
      {actions}
    </div>
  );
}
