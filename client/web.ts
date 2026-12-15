import { useEffect, useRef } from "react";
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

interface WebDomEventLike {
  preventDefault?: () => void;
  stopPropagation?: () => void;
  clientX?: number;
  clientY?: number;
  dataTransfer?: {
    effectAllowed?: string;
    dropEffect?: string;
    setData?: (type: string, value: string) => void;
    getData?: (type: string) => string;
  };
}

interface WebDomNodeLike {
  draggable?: boolean;
  style?: Record<string, string>;
  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
  addEventListener?: (type: string, listener: (event: WebDomEventLike) => void) => void;
  removeEventListener?: (type: string, listener: (event: WebDomEventLike) => void) => void;
}

const DRAG_MIME = "application/x-paseo-project-tree";

/**
 * Computes a relative anchor inside the sidebar container from a press event.
 */
export function getPressAnchorPoint(
  event: { nativeEvent?: { pageX?: number; pageY?: number } },
  getContainer: () => unknown,
): MenuAnchorPoint {
  if (Platform.OS === "web") {
    const pageX = event.nativeEvent?.pageX ?? 180;
    const pageY = event.nativeEvent?.pageY ?? 80;
    const container = getContainer() as WebDomNodeLike | null;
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

export interface WebInteractiveOptions {
  getContainer?: () => unknown;
  onContextMenu?: (point: MenuAnchorPoint) => void;
  drag?: {
    payload: DragPayload;
    onDragStart: (payload: DragPayload) => void;
    onDragEnd: () => void;
  };
  drop?: {
    canDrop: () => boolean;
    onDragOver: () => void;
    onDragLeave: () => void;
    onDrop: (payload: DragPayload | null) => void;
  };
}

/**
 * Attaches real DOM listeners (`contextmenu`, `dragstart`, `dragover`, `drop`, `dragend`)
 * directly to a React Native Web `<View>` ref so events aren't stripped by RNW.
 * Complete no-op on iOS/Android.
 */
export function useWebInteractiveRef(options: WebInteractiveOptions) {
  const nodeRef = useRef<unknown>(null);
  const latestRef = useRef(options);
  latestRef.current = options;

  const hasDrag = Boolean(options.drag);
  const hasDrop = Boolean(options.drop);
  const hasContextMenu = Boolean(options.onContextMenu);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const el = nodeRef.current as WebDomNodeLike | null;
    if (!el?.addEventListener || !el.removeEventListener) return;

    const cleanups: Array<() => void> = [];

    if (hasContextMenu) {
      const handleContextMenu = (event: WebDomEventLike) => {
        const opts = latestRef.current;
        if (!opts.onContextMenu) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        const clientX = event.clientX ?? 16;
        const clientY = event.clientY ?? 60;
        const container = opts.getContainer?.() as WebDomNodeLike | null;
        const rect = container?.getBoundingClientRect?.();
        if (rect) {
          opts.onContextMenu({ x: clientX - rect.left, y: clientY - rect.top });
        } else {
          opts.onContextMenu({ x: 12, y: 60 });
        }
      };
      el.addEventListener("contextmenu", handleContextMenu);
      cleanups.push(() => el.removeEventListener?.("contextmenu", handleContextMenu));
    }

    if (hasDrag) {
      el.draggable = true;
      if (el.style) {
        el.style.userSelect = "none";
      }

      const handleDragStart = (event: WebDomEventLike) => {
        const dragOpts = latestRef.current.drag;
        if (!dragOpts) return;
        event.stopPropagation?.();
        const serialized = JSON.stringify(dragOpts.payload);
        try {
          event.dataTransfer?.setData?.(DRAG_MIME, serialized);
          event.dataTransfer?.setData?.("text/plain", serialized);
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
          }
        } catch {
          // Ignore restricted dataTransfer
        }
        dragOpts.onDragStart(dragOpts.payload);
      };

      const handleDragEnd = () => {
        latestRef.current.drag?.onDragEnd();
      };

      el.addEventListener("dragstart", handleDragStart);
      el.addEventListener("dragend", handleDragEnd);
      cleanups.push(() => {
        el.draggable = false;
        el.removeEventListener?.("dragstart", handleDragStart);
        el.removeEventListener?.("dragend", handleDragEnd);
      });
    }

    if (hasDrop) {
      const handleDragOver = (event: WebDomEventLike) => {
        const dropOpts = latestRef.current.drop;
        if (!dropOpts || !dropOpts.canDrop()) return;
        event.preventDefault?.();
        event.stopPropagation?.();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "move";
        }
        dropOpts.onDragOver();
      };

      const handleDragLeave = (event: WebDomEventLike) => {
        const dropOpts = latestRef.current.drop;
        if (!dropOpts) return;
        event.stopPropagation?.();
        dropOpts.onDragLeave();
      };

      const handleDrop = (event: WebDomEventLike) => {
        const dropOpts = latestRef.current.drop;
        if (!dropOpts || !dropOpts.canDrop()) return;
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
        dropOpts.onDrop(parsed);
      };

      el.addEventListener("dragover", handleDragOver);
      el.addEventListener("dragleave", handleDragLeave);
      el.addEventListener("drop", handleDrop);
      cleanups.push(() => {
        el.removeEventListener?.("dragover", handleDragOver);
        el.removeEventListener?.("dragleave", handleDragLeave);
        el.removeEventListener?.("drop", handleDrop);
      });
    }

    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  }, [hasContextMenu, hasDrag, hasDrop]);

  return nodeRef;
}
