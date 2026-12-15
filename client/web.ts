import { useEffect, useRef } from "react";
import { Platform } from "react-native";

export interface MenuAnchorPoint {
  x: number;
  y: number;
}

interface WebDomEventLike {
  preventDefault?: () => void;
  stopPropagation?: () => void;
  clientX?: number;
  clientY?: number;
}

interface WebDomNodeLike {
  getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
  addEventListener?: (type: string, listener: (event: WebDomEventLike) => void) => void;
  removeEventListener?: (type: string, listener: (event: WebDomEventLike) => void) => void;
}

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

/**
 * Attaches a native DOM `contextmenu` listener to a React Native Web `<View>` ref
 * so desktop/browser users can right-click rows to open the floating menu.
 * Complete no-op on iOS/Android.
 */
export function useWebContextMenuRef(
  onContextMenu: ((point: MenuAnchorPoint) => void) | undefined,
  getContainer: () => unknown,
) {
  const nodeRef = useRef<unknown>(null);
  const latestRef = useRef({ onContextMenu, getContainer });
  latestRef.current = { onContextMenu, getContainer };

  const enabled = Boolean(onContextMenu);

  useEffect(() => {
    if (Platform.OS !== "web" || !enabled) return;
    const el = nodeRef.current as WebDomNodeLike | null;
    if (!el?.addEventListener || !el.removeEventListener) return;

    const handleContextMenu = (event: WebDomEventLike) => {
      const { onContextMenu: cb, getContainer: getHost } = latestRef.current;
      if (!cb) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      const clientX = event.clientX ?? 16;
      const clientY = event.clientY ?? 60;
      const container = getHost() as WebDomNodeLike | null;
      const rect = container?.getBoundingClientRect?.();
      if (rect) {
        cb({ x: clientX - rect.left, y: clientY - rect.top });
      } else {
        cb({ x: 12, y: 60 });
      }
    };

    el.addEventListener("contextmenu", handleContextMenu);
    return () => {
      el.removeEventListener?.("contextmenu", handleContextMenu);
    };
  }, [enabled]);

  return nodeRef;
}
