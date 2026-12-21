// Wording and grouping for application statuses, shared by the client page, the client list and the dashboard.
import type { Application, AppStatus } from '../shared/types.ts';

export const STATUS_LABEL: Record<AppStatus, string> = {
  started: 'Started',
  submitted: 'Submitted to carrier',
  approved: 'Approved',
  placed: 'Policy placed',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
};

export const STATUS_CHIP: Record<AppStatus, string> = {
  started: 'amber',
  submitted: 'level',
  approved: 'level',
  placed: 'dark',
  declined: 'neutral',
  withdrawn: 'neutral',
};

/** Still waiting on the agent or the carrier. */
export const isOpen = (a: Application) => a.status === 'started' || a.status === 'submitted' || a.status === 'approved';

/** The application that best describes the client right now: a placed policy, else the newest open one, else the newest. */
export function leading(list: Application[] | undefined): Application | null {
  if (!list?.length) return null;
  const newest = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return newest.find((a) => a.status === 'placed') ?? newest.find(isOpen) ?? newest[0];
}
