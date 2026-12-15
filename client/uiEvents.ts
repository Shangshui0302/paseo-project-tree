import type { SidebarViewMode } from "../shared/settings";

export type ProjectTreeUiCommand =
  | { type: "set-view-mode"; mode: SidebarViewMode }
  | { type: "focus-key"; key: string | null }
  | { type: "toggle-only-active" }
  | { type: "toggle-background-projects" }
  | { type: "open-create-group" };

type Listener = (command: ProjectTreeUiCommand) => void;

const listeners = new Set<Listener>();

export function subscribeUiCommand(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitUiCommand(command: ProjectTreeUiCommand): void {
  for (const listener of listeners) {
    listener(command);
  }
}
