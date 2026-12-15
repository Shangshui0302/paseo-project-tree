import { Platform } from "react-native";

export interface MenuAnchorPoint {
  x: number;
  y: number;
}

export type DragPayload =
  | {
      kind: "project";
      projectKey: string;
      projectId: string;
      hostId: string;
      displayName: string;
    }
  | {
      kind: "workspace";
      workspaceKey: string;
      workspaceId: string;
      hostId: string;
      originProjectKey: string;
      title: string;
      isPinned: boolean;
    };

interface WebDragEvent {
  preventDefault?: () => void;
  stopPropagation?: () => void;
  dataTransfer?: {
    effectAllowed?: string;
    dropEffect?: string;
    setData?: (type: string, value: string) => void;
    getData?: (type: string) => string;
  };
}

const DRAG_MIME = "application/x-paseo-project-tree";

export function getWebDragProps(
  payload: DragPayload,
  callbacks: {
    onDragStart: (payload: DragPayload) => void;
    onDragEnd: () => void;
  },
): Record<string, unknown> {
  if (Platform.OS !== "web") return {};

  return {
    draggable: true,
    onDragStart: (event: WebDragEvent) => {
      event.stopPropagation?.();
      const serialized = JSON.stringify(payload);
      try {
        event.dataTransfer?.setData?.(DRAG_MIME, serialized);
        event.dataTransfer?.setData?.("text/plain", serialized);
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = "move";
        }
      } catch {
        // Ignore restricted dataTransfer implementations
      }
      callbacks.onDragStart(payload);
    },
    onDragEnd: () => {
      callbacks.onDragEnd();
    },
  };
}

export function getWebDropProps(callbacks: {
  canDrop: () => boolean;
  onDragOver: () => void;
  onDragLeave: () => void;
  onDrop: (payload: DragPayload | null) => void;
}): Record<string, unknown> {
  if (Platform.OS !== "web") return {};

  return {
    onDragOver: (event: WebDragEvent) => {
      if (!callbacks.canDrop()) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
      callbacks.onDragOver();
    },
    onDragLeave: (event: WebDragEvent) => {
      event.stopPropagation?.();
      callbacks.onDragLeave();
    },
    onDrop: (event: WebDragEvent) => {
      if (!callbacks.canDrop()) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      let parsed: DragPayload | null = null;
      try {
        const raw =
          event.dataTransfer?.getData?.(DRAG_MIME) ||
          event.dataTransfer?.getData?.("text/plain") ||
          "";
        if (raw) {
          parsed = JSON.parse(raw) as DragPayload;
        }
      } catch {
        parsed = null;
      }
      callbacks.onDrop(parsed);
    },
  };
}

interface WebContextMenuEvent {
  preventDefault?: () => void;
  stopPropagation?: () => void;
  clientX?: number;
  clientY?: number;
  nativeEvent?: {
    clientX?: number;
    clientY?: number;
    pageX?: number;
    pageY?: number;
  };
}

interface WebElementLike {
  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
}

/**
 * Returns a web-only `onContextMenu` prop bundle so desktop/browser users can right-click
 * sidebar rows to open the floating context menu. No-op on iOS/Android.
 */
export function getWebContextMenuProps(
  onOpen: (point: MenuAnchorPoint) => void,
  getContainer: () => unknown,
): Record<string, unknown> {
  if (Platform.OS !== "web") {
    return {};
  }

  return {
    onContextMenu: (event: WebContextMenuEvent) => {
      event.preventDefault?.();
      event.stopPropagation?.();

      const clientX = event.clientX ?? event.nativeEvent?.clientX ?? event.nativeEvent?.pageX ?? 16;
      const clientY = event.clientY ?? event.nativeEvent?.clientY ?? event.nativeEvent?.pageY ?? 60;

      const container = getContainer() as WebElementLike | null;
      const rect = container?.getBoundingClientRect?.();
      if (rect) {
        onOpen({
          x: clientX - rect.left,
          y: clientY - rect.top,
        });
      } else {
        onOpen({ x: 12, y: 60 });
      }
    },
  };
}

/**
 * Computes a relative anchor inside the sidebar container from a button press event.
 */
export function getPressAnchorPoint(
  event: { nativeEvent?: { pageX?: number; pageY?: number; locationX?: number; locationY?: number } },
  getContainer: () => unknown,
): MenuAnchorPoint {
  if (Platform.OS === "web") {
    const pageX = event.nativeEvent?.pageX ?? 180;
    const pageY = event.nativeEvent?.pageY ?? 80;
    const container = getContainer() as WebElementLike | null;
    const rect = container?.getBoundingClientRect?.();
    if (rect) {
      return {
        x: pageX - rect.left,
        y: pageY - rect.top,
      };
    }
  }
  return { x: 16, y: 72 };
}
