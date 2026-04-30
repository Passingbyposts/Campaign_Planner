// Open/close state for the Settings modal. Tab is sticky across opens.

export type SettingsTab = 'world' | 'map' | 'ruler' | 'branding' | 'pins' | 'terrain' | 'maps' | 'scenes';

interface SettingsState {
  open: boolean;
  tab: SettingsTab;
  /** When the user clicks "+ Create new sub-map" on a pin's side panel, we
   *  open Settings → Maps and pre-fill `parent_pin` for the new entry. */
  pendingParentPin: string | null;
}

export const settings: SettingsState = $state({
  open: false,
  tab: 'world',
  pendingParentPin: null
});

export function openSettings(tab?: SettingsTab, opts?: { parentPin?: string }) {
  if (tab) settings.tab = tab;
  if (opts?.parentPin !== undefined) settings.pendingParentPin = opts.parentPin;
  settings.open = true;
}

export function closeSettings() {
  settings.open = false;
}

/** Consumed by MapsEditor when it picks up a pending parent_pin so the
 *  hint doesn't persist across reopens. */
export function clearPendingParentPin() {
  settings.pendingParentPin = null;
}
