// Promise-based confirm() — drop-in replacement for window.confirm.
// Usage:  if (await confirmDialog({ title: 'Delete?', body: '...', danger: true })) { ... }

export interface ConfirmOpts {
  title: string;
  body?: string;
  okLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface ActiveConfirm extends ConfirmOpts {
  resolve: (ok: boolean) => void;
}

export const confirmState: { active: ActiveConfirm | null } = $state({ active: null });

export function confirmDialog(opts: ConfirmOpts): Promise<boolean> {
  return new Promise((resolve) => {
    confirmState.active = { ...opts, resolve };
  });
}

export function answerConfirm(ok: boolean) {
  const a = confirmState.active;
  if (!a) return;
  confirmState.active = null;
  a.resolve(ok);
}
