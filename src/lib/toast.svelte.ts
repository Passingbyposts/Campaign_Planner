// Tiny toast bus — call toast.ok('saved') / toast.err('boom') from anywhere.
// Toasts auto-dismiss after `ms` (default 2500); errors stick longer.

export interface Toast {
  id: number;
  kind: 'ok' | 'err' | 'info';
  text: string;
  expires: number;
}

let nextId = 1;

export const toasts: { items: Toast[] } = $state({ items: [] });

function push(kind: Toast['kind'], text: string, ms: number) {
  const id = nextId++;
  const t: Toast = { id, kind, text, expires: Date.now() + ms };
  toasts.items = [...toasts.items, t];
  setTimeout(() => dismiss(id), ms);
}

export function dismiss(id: number) {
  toasts.items = toasts.items.filter((t) => t.id !== id);
}

export const toast = {
  ok: (text: string, ms = 2500) => push('ok', text, ms),
  err: (text: string, ms = 5000) => push('err', text, ms),
  info: (text: string, ms = 2500) => push('info', text, ms)
};
