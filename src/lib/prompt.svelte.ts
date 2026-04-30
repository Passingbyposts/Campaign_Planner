// Promise-based prompt() — drop-in replacement for window.prompt.
// Usage:  const tag = await promptDialog({ title: 'Add tag', placeholder: 'tag-name' });

export interface PromptOpts {
  title: string;
  body?: string;
  placeholder?: string;
  initial?: string;
  okLabel?: string;
  cancelLabel?: string;
}

interface ActivePrompt extends PromptOpts {
  resolve: (value: string | null) => void;
}

export const promptState: { active: ActivePrompt | null } = $state({ active: null });

export function promptDialog(opts: PromptOpts): Promise<string | null> {
  return new Promise((resolve) => {
    promptState.active = { ...opts, resolve };
  });
}

export function answerPrompt(value: string | null) {
  const a = promptState.active;
  if (!a) return;
  promptState.active = null;
  a.resolve(value);
}
