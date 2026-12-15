import { Platform } from "react-native";

export interface MenuAnchorPoint {
  x: number;
  y: number;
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
