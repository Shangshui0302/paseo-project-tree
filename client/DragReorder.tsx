import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { PanResponder, type ViewStyle, View } from "react-native";
import { useWebEscapeKey } from "./web";

export interface DragRowRect {
  top: number;
  height: number;
}

export interface DragController {
  begin: (scopeKey: string, key: string, startPageY: number) => void;
  update: (pageY: number) => void;
  finish: (commit: boolean) => void;
  registerRow: (scopeKey: string, key: string, rect: DragRowRect | null) => void;
}

const DragControllerContext = createContext<DragController | null>(null);
const DragActiveKeyContext = createContext<string | null>(null);
const DragSlotContext = createContext<{ scopeKey: string; slot: number } | null>(null);

export interface DragReorderProviderProps {
  /** Called once on drop when the order actually changed. */
  onCommit: (scopeKey: string, keys: readonly string[]) => void;
  /** Lets the host freeze list scrolling while a drag is in progress. */
  onActiveChange?: (active: boolean) => void;
  children: ReactNode;
}

interface DragSession {
  scopeKey: string;
  key: string;
  startPageY: number;
  startTop: number;
  /** Sibling keys in visual order at drag start. */
  keys: readonly string[];
  rects: Map<string, DragRowRect>;
}

/**
 * Drag-to-reorder for sibling rows that share one parent container.
 *
 * Rows register `{ top, height }` through `useDragRow`: `top` must be measured
 * against the shared parent, so it comes from the outermost element of the item
 * (the direct child of the list container), while `height` comes from the
 * visible title row so the midpoint comparison stays near the label. The
 * dragged row reports pointer movement and the drop slot is computed by
 * comparing the pointer against sibling midpoints. Everything runs on React
 * Native primitives (`PanResponder`) with no DOM access, so the same gesture
 * works on desktop/web, iOS, and Android.
 */
export function DragReorderProvider({
  onCommit,
  onActiveChange,
  children,
}: DragReorderProviderProps) {
  const rowsRef = useRef(new Map<string, Map<string, DragRowRect>>());
  const sessionRef = useRef<DragSession | null>(null);
  const slotRef = useRef<{ scopeKey: string; slot: number } | null>(null);
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const onActiveChangeRef = useRef(onActiveChange);
  onActiveChangeRef.current = onActiveChange;

  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ scopeKey: string; slot: number } | null>(null);

  const registerRow = useCallback((scopeKey: string, key: string, rect: DragRowRect | null) => {
    const scopes = rowsRef.current;
    if (rect === null) {
      const scope = scopes.get(scopeKey);
      scope?.delete(key);
      if (scope && scope.size === 0) scopes.delete(scopeKey);
      return;
    }
    let scope = scopes.get(scopeKey);
    if (!scope) {
      scope = new Map();
      scopes.set(scopeKey, scope);
    }
    scope.set(key, rect);
  }, []);

  const begin = useCallback((scopeKey: string, key: string, startPageY: number) => {
    const scope = rowsRef.current.get(scopeKey);
    const self = scope?.get(key);
    if (!scope || !self) return;
    const rects = new Map(scope);
    const keys = Array.from(rects.entries())
      .sort((a, b) => a[1].top - b[1].top)
      .map(([rowKey]) => rowKey);
    sessionRef.current = { scopeKey, key, startPageY, startTop: self.top, keys, rects };
    slotRef.current = null;
    setActiveKey(key);
    setSlot(null);
    onActiveChangeRef.current?.(true);
  }, []);

  const update = useCallback((pageY: number) => {
    const session = sessionRef.current;
    if (!session) return;
    const pointer = session.startTop + (pageY - session.startPageY);
    let nextSlot = 0;
    for (const otherKey of session.keys) {
      if (otherKey === session.key) continue;
      const rect = session.rects.get(otherKey);
      if (rect && rect.top + rect.height / 2 < pointer) nextSlot += 1;
    }
    slotRef.current = { scopeKey: session.scopeKey, slot: nextSlot };
    setSlot((prev) =>
      prev && prev.scopeKey === session.scopeKey && prev.slot === nextSlot
        ? prev
        : { scopeKey: session.scopeKey, slot: nextSlot },
    );
  }, []);

  const finish = useCallback((commit: boolean) => {
    const session = sessionRef.current;
    const currentSlot = slotRef.current;
    sessionRef.current = null;
    slotRef.current = null;
    setActiveKey(null);
    setSlot(null);
    onActiveChangeRef.current?.(false);
    if (!commit || !session) return;
    // No slot means the pointer never moved: a plain tap on the handle.
    if (!currentSlot || currentSlot.scopeKey !== session.scopeKey) return;
    const others = session.keys.filter((key) => key !== session.key);
    const next = [...others];
    next.splice(Math.max(0, Math.min(next.length, currentSlot.slot)), 0, session.key);
    if (next.length === session.keys.length && next.every((key, i) => key === session.keys[i])) {
      return;
    }
    onCommitRef.current(session.scopeKey, next);
  }, []);

  const controller = useMemo(
    () => ({ begin, update, finish, registerRow }),
    [begin, finish, registerRow, update],
  );

  // Escape cancels an in-progress drag on desktop/web.
  useWebEscapeKey(activeKey !== null, () => finish(false));

  return (
    <DragControllerContext.Provider value={controller}>
      <DragActiveKeyContext.Provider value={activeKey}>
        <DragSlotContext.Provider value={slot}>{children}</DragSlotContext.Provider>
      </DragActiveKeyContext.Provider>
    </DragControllerContext.Provider>
  );
}

/** Gesture handlers, registration, and drag visuals for one draggable row. */
export interface DragRowBinding {
  dragging: boolean;
  /**
   * Attach to the outermost element of the item, the direct child of the list
   * container, so `y` is measured against the shared parent.
   */
  onSlotLayout: (event: DragLayoutEvent) => void;
  /**
   * Attach to the visible title row so its height bounds the drop band.
   * Optional: without it the whole slot height is used.
   */
  onRowLayout: (event: DragLayoutEvent) => void;
  /** Attach to the drag handle view. */
  panHandlers: ReturnType<typeof PanResponder.create>["panHandlers"];
}

interface DragLayoutEvent {
  nativeEvent: { layout: { x: number; y: number; width: number; height: number } };
}

const HANDLE_STYLE: ViewStyle = {
  padding: 4,
  borderRadius: 4,
  cursor: "pointer",
};

export function useDragRow(scopeKey: string | null, key: string): DragRowBinding | null {
  const controller = useContext(DragControllerContext);
  const activeKey = useContext(DragActiveKeyContext);
  const slotTopRef = useRef<number | null>(null);
  const rowHeightRef = useRef<number | null>(null);

  useEffect(() => {
    if (!scopeKey || !controller) return;
    return () => {
      controller.registerRow(scopeKey, key, null);
    };
  }, [controller, key, scopeKey]);

  const onSlotLayout = useCallback(
    (event: DragLayoutEvent) => {
      if (!scopeKey || !controller) return;
      const { y, height } = event.nativeEvent.layout;
      slotTopRef.current = y;
      controller.registerRow(scopeKey, key, { top: y, height: rowHeightRef.current ?? height });
    },
    [controller, key, scopeKey],
  );

  const onRowLayout = useCallback(
    (event: DragLayoutEvent) => {
      if (!scopeKey || !controller) return;
      const height = event.nativeEvent.layout.height;
      rowHeightRef.current = height;
      const top = slotTopRef.current;
      if (top === null) return;
      controller.registerRow(scopeKey, key, { top, height });
    },
    [controller, key, scopeKey],
  );

  const panResponder = useMemo(() => {
    if (!scopeKey || !controller) return null;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (_event, gesture) => {
        controller.begin(scopeKey, key, gesture.y0);
      },
      onPanResponderMove: (_event, gesture) => {
        controller.update(gesture.moveY);
      },
      onPanResponderRelease: () => {
        controller.finish(true);
      },
      onPanResponderTerminate: () => {
        controller.finish(false);
      },
    });
  }, [controller, key, scopeKey]);

  if (!scopeKey || !controller || !panResponder) return null;

  return {
    dragging: activeKey === key,
    onSlotLayout,
    onRowLayout,
    panHandlers: panResponder.panHandlers,
  };
}

/** Small grip handle that starts a row drag. */
export function DragHandle({
  binding,
  children,
}: {
  binding: DragRowBinding;
  children: ReactNode;
}) {
  return (
    <View {...binding.panHandlers} style={HANDLE_STYLE} accessibilityElementsHidden>
      {children}
    </View>
  );
}

/** Returns the drop slot index for a scope while it is being dragged. */
export function useDragSlot(scopeKey: string): number | null {
  const slot = useContext(DragSlotContext);
  return slot && slot.scopeKey === scopeKey ? slot.slot : null;
}

export function useDragActiveKey(): string | null {
  return useContext(DragActiveKeyContext);
}

/** Thin accent bar drawn between rows at the drop position. */
export function DragIndicator({ color }: { color: string }) {
  return (
    <View
      style={{
        height: 2,
        borderRadius: 1,
        backgroundColor: color,
        marginHorizontal: 10,
        marginVertical: 2,
      }}
    />
  );
}
