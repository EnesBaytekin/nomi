import { useSyncExternalStore } from "react";

/** Small global store for cross-cutting UI flags (entry in progress, app update ready). */
interface UiState {
  /** The entry form has an amount or a selected type: never offer/perform an app update now. */
  entryDirty: boolean;
  updateReady: boolean;
}

let state: UiState = { entryDirty: false, updateReady: false };
let applyUpdateFn: (() => void) | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<UiState>) {
  state = { ...state, ...patch };
  for (const l of [...listeners]) l();
}

export const ui = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  setEntryDirty: (v: boolean) => {
    if (state.entryDirty !== v) set({ entryDirty: v });
  },
  setUpdateReady(apply: () => void) {
    applyUpdateFn = apply;
    set({ updateReady: true });
  },
  /** Only applies when no entry is in progress. */
  applyUpdate() {
    if (!state.entryDirty) applyUpdateFn?.();
  },
};

export function useUiState(): UiState {
  return useSyncExternalStore(ui.subscribe, ui.get);
}
