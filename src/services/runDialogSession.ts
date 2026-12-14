/**
 * Epoch bookkeeping for the playbook run dialog's asynchronous work.
 *
 * Every dialog close, re-open or playbook switch (and every new run) bumps the
 * epoch and stops the current live-update session. Asynchronous work captures
 * the epoch it started under and drops its result once the epoch has moved on,
 * so a late response can't update a dialog that has since closed or changed.
 *
 * Extracted from `PlaybookRunDialog` without behaviour changes so the
 * late-response and cleanup paths can be unit-tested.
 */
export interface RunDialogSession {
  /** Current epoch. */
  epoch(): number;
  /** Bump the epoch and stop the current live-update session, if any. */
  stop(): void;
  /** True while `epoch` is still the current one. */
  isCurrent(epoch: number): boolean;
  /** Replace the live-update session; the previous one is stopped first. */
  startLive(start: () => () => void): void;
}

export function createRunDialogSession(): RunDialogSession {
  let current = 0;
  let liveStop: (() => void) | null = null;
  return {
    epoch: () => current,
    stop() {
      current += 1;
      const stop = liveStop;
      liveStop = null;
      stop?.();
    },
    isCurrent: (epoch) => epoch === current,
    startLive(start) {
      this.stop();
      liveStop = start();
    },
  };
}
