import type { PluginTheme } from "@getpaseo/plugin";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { Platform } from "react-native";

export interface MenuAnchorPoint {
  x: number;
  y: number;
}

export interface WebRectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface WorkspaceHoverDetails {
  kind: "workspace";
  title: string;
  hostLabel: string;
  branch: string | null;
  directory: string;
  directoryName: string;
  indicatorLabel: string | null;
  indicatorColor: string;
  diffStat: { additions: number; deletions: number } | null;
}

export interface ProjectHoverDetails {
  kind: "project";
  title: string;
  hostLabel: string;
  rootPath: string;
  isGit: boolean;
}

export type SidebarHoverDetails = WorkspaceHoverDetails | ProjectHoverDetails;

interface WebDomEventLike {
  preventDefault?: () => void;
  stopPropagation?: () => void;
  clientX?: number;
  clientY?: number;
  key?: string;
  target?: unknown;
}

interface WebStyleLike {
  [prop: string]: string;
}

interface WebElementLike {
  textContent: string | null;
  style: WebStyleLike;
  children?: WebElementLike[];
  appendChild: (child: WebElementLike) => void;
  replaceChildren: (...nodes: WebElementLike[]) => void;
  setAttribute: (name: string, value: string) => void;
  remove: () => void;
  getBoundingClientRect: () => WebRectLike;
}

interface WebDocumentLike {
  body?: WebElementLike;
  createElement: (tag: string) => WebElementLike;
  createElementNS: (ns: string, tag: string) => WebElementLike;
  addEventListener: (
    type: string,
    listener: (event: WebDomEventLike) => void,
    options?: boolean | { capture?: boolean; passive?: boolean },
  ) => void;
  removeEventListener: (
    type: string,
    listener: (event: WebDomEventLike) => void,
    options?: boolean | { capture?: boolean; passive?: boolean },
  ) => void;
}

interface WebWindowLike {
  innerWidth: number;
  innerHeight: number;
  addEventListener: (
    type: string,
    listener: (...args: unknown[]) => void,
    options?: boolean | { capture?: boolean; passive?: boolean },
  ) => void;
  removeEventListener: (
    type: string,
    listener: (...args: unknown[]) => void,
    options?: boolean | { capture?: boolean; passive?: boolean },
  ) => void;
}

interface WebDomNodeLike {
  getBoundingClientRect?: () => WebRectLike;
  addEventListener?: (type: string, listener: (event: WebDomEventLike) => void) => void;
  removeEventListener?: (type: string, listener: (event: WebDomEventLike) => void) => void;
}

function getWebGlobals(): { doc: WebDocumentLike; win: WebWindowLike } | null {
  if (Platform.OS !== "web") return null;
  const g = globalThis as unknown as { document?: WebDocumentLike; window?: WebWindowLike };
  if (!g.document?.body || !g.window) return null;
  return { doc: g.document, win: g.window };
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

export interface WebRowInteractionsOptions {
  onContextMenu?: (point: MenuAnchorPoint) => void;
  onHoverStart?: (rect: WebRectLike) => void;
  onHoverEnd?: () => void;
  getContainer: () => unknown;
}

/**
 * Attaches native DOM contextmenu and hover listeners to a React Native Web `<View>` ref.
 * Complete no-op on iOS/Android.
 */
export function useWebRowInteractionsRef({
  onContextMenu,
  onHoverStart,
  onHoverEnd,
  getContainer,
}: WebRowInteractionsOptions) {
  const nodeRef = useRef<unknown>(null);
  const latestRef = useRef({ onContextMenu, onHoverStart, onHoverEnd, getContainer });
  latestRef.current = { onContextMenu, onHoverStart, onHoverEnd, getContainer };

  const enabled = Boolean(onContextMenu || onHoverStart || onHoverEnd);

  useEffect(() => {
    if (Platform.OS !== "web" || !enabled) return;
    const el = nodeRef.current as WebDomNodeLike | null;
    if (!el?.addEventListener || !el.removeEventListener) return;

    let isHovered = false;

    const handleContextMenu = (event: WebDomEventLike) => {
      const { onContextMenu: cb, onHoverEnd: endHover, getContainer: getHost } = latestRef.current;
      if (isHovered) {
        isHovered = false;
        endHover?.();
      }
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

    const handleMouseEnter = () => {
      const { onHoverStart: startHover } = latestRef.current;
      if (!startHover || !el.getBoundingClientRect) return;
      isHovered = true;
      startHover(el.getBoundingClientRect());
    };

    const handleLeaveOrPress = () => {
      if (!isHovered) return;
      isHovered = false;
      latestRef.current.onHoverEnd?.();
    };

    el.addEventListener("contextmenu", handleContextMenu);
    el.addEventListener("mouseenter", handleMouseEnter);
    el.addEventListener("mouseleave", handleLeaveOrPress);
    el.addEventListener("pointerdown", handleLeaveOrPress);
    return () => {
      el.removeEventListener?.("contextmenu", handleContextMenu);
      el.removeEventListener?.("mouseenter", handleMouseEnter);
      el.removeEventListener?.("mouseleave", handleLeaveOrPress);
      el.removeEventListener?.("pointerdown", handleLeaveOrPress);
      if (isHovered) {
        isHovered = false;
        latestRef.current.onHoverEnd?.();
      }
    };
  }, [enabled]);

  return nodeRef;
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
  return useWebRowInteractionsRef({ onContextMenu, getContainer });
}

interface WebElementWithContains {
  contains?: (target: unknown) => boolean;
}

export interface WebMenuDismissOptions {
  open: boolean;
  onClose: () => void;
}
/**
 * Attach the returned ref to a floating menu panel to give it normal menu
 * dismissal on desktop/web: a click or right-click anywhere outside the panel,
 * Escape, or the window losing focus closes it. Presses inside the panel are
 * ignored, so toggle entries can keep the menu open.
 * Complete no-op on iOS/Android, where the in-container backdrop dismisses.
 */
export function useWebMenuDismiss({ open, onClose }: WebMenuDismissOptions) {
  const panelRef = useRef<unknown>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || Platform.OS !== "web") return;
    const globals = getWebGlobals();
    if (!globals) return;
    const { doc, win } = globals;

    const isInsidePanel = (target: unknown): boolean => {
      const panel = panelRef.current as WebElementWithContains | null;
      if (!panel || typeof panel.contains !== "function" || target == null) return false;
      return panel.contains(target);
    };

    const handleOutsidePress = (event: WebDomEventLike) => {
      if (isInsidePanel(event.target)) return;
      onCloseRef.current();
    };

    const handleKeyDown = (event: WebDomEventLike) => {
      if (event.key !== "Escape") return;
      event.preventDefault?.();
      onCloseRef.current();
    };

    const handleBlur = () => {
      onCloseRef.current();
    };

    doc.addEventListener("click", handleOutsidePress, true);
    doc.addEventListener("contextmenu", handleOutsidePress, true);
    doc.addEventListener("keydown", handleKeyDown, true);
    win.addEventListener("blur", handleBlur);

    return () => {
      doc.removeEventListener("click", handleOutsidePress, true);
      doc.removeEventListener("contextmenu", handleOutsidePress, true);
      doc.removeEventListener("keydown", handleKeyDown, true);
      win.removeEventListener("blur", handleBlur);
    };
  }, [open]);

  return panelRef;
}

type HoverSvgKind = "server" | "gitBranch" | "folder" | "folderGit2";

const SVG_NS = "http://www.w3.org/2000/svg";

function createHoverIconSvg(doc: WebDocumentLike, kind: HoverSvgKind, color: string): WebElementLike {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", color);
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.style.flexShrink = "0";
  svg.style.display = "block";

  const addShape = (tag: string, attrs: Record<string, string>) => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  };

  if (kind === "server") {
    addShape("rect", { width: "20", height: "8", x: "2", y: "2", rx: "2", ry: "2" });
    addShape("rect", { width: "20", height: "8", x: "2", y: "14", rx: "2", ry: "2" });
    addShape("line", { x1: "6", x2: "6.01", y1: "6", y2: "6" });
    addShape("line", { x1: "6", x2: "6.01", y1: "18", y2: "18" });
  } else if (kind === "gitBranch") {
    addShape("line", { x1: "6", x2: "6", y1: "3", y2: "15" });
    addShape("circle", { cx: "18", cy: "6", r: "3" });
    addShape("circle", { cx: "6", cy: "18", r: "3" });
    addShape("path", { d: "M18 9a9 9 0 0 1-9 9" });
  } else if (kind === "folder") {
    addShape("path", {
      d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
    });
  } else {
    addShape("path", {
      d: "M9 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v5",
    });
    addShape("circle", { cx: "13", cy: "12", r: "2" });
    addShape("path", { d: "M18 19c-2.8 0-5-2.2-5-5v8" });
    addShape("circle", { cx: "20", cy: "19", r: "2" });
  }

  return svg;
}

function createMetaRow(
  doc: WebDocumentLike,
  icon: HoverSvgKind,
  label: string,
  color: string,
  extra?: WebElementLike,
): WebElementLike {
  const row = doc.createElement("div");
  row.style.display = "flex";
  row.style.alignItems = "center";
  row.style.gap = "6px";
  row.style.fontSize = "12px";
  row.style.lineHeight = "1.35";
  row.style.color = color;
  row.style.minWidth = "0";

  row.appendChild(createHoverIconSvg(doc, icon, color));

  const text = doc.createElement("span");
  text.textContent = label;
  text.style.minWidth = "0";
  text.style.wordBreak = "break-word";
  row.appendChild(text);

  if (extra) {
    row.appendChild(extra);
  }

  return row;
}

function populateHoverCardDom(
  doc: WebDocumentLike,
  cardEl: WebElementLike,
  details: SidebarHoverDetails,
  theme: PluginTheme,
): void {
  const fg = theme.colors.foreground;
  const muted = theme.colors.foregroundMuted;

  cardEl.style.backgroundColor = theme.colors.surface1;
  cardEl.style.border = `1px solid ${theme.colors.border}`;
  cardEl.style.color = fg;

  const children: WebElementLike[] = [];

  const titleEl = doc.createElement("div");
  titleEl.textContent = details.title;
  titleEl.style.fontSize = "13px";
  titleEl.style.fontWeight = "500";
  titleEl.style.lineHeight = "1.4";
  titleEl.style.color = fg;
  titleEl.style.wordBreak = "break-word";
  children.push(titleEl);

  const metaWrap = doc.createElement("div");
  metaWrap.style.display = "flex";
  metaWrap.style.flexDirection = "column";
  metaWrap.style.gap = "4px";
  metaWrap.style.marginTop = "6px";

  if (details.kind === "workspace") {
    if (details.indicatorLabel) {
      const statusRow = doc.createElement("div");
      statusRow.style.display = "flex";
      statusRow.style.alignItems = "center";
      statusRow.style.gap = "6px";
      statusRow.style.fontSize = "12px";
      statusRow.style.lineHeight = "1.35";
      statusRow.style.color = muted;

      const dot = doc.createElement("span");
      dot.style.width = "6px";
      dot.style.height = "6px";
      dot.style.borderRadius = "9999px";
      dot.style.backgroundColor = details.indicatorColor;
      dot.style.flexShrink = "0";
      dot.style.display = "inline-block";
      statusRow.appendChild(dot);

      const statusText = doc.createElement("span");
      statusText.textContent = details.indicatorLabel;
      statusText.style.wordBreak = "break-word";
      statusRow.appendChild(statusText);
      metaWrap.appendChild(statusRow);
    }

    metaWrap.appendChild(createMetaRow(doc, "server", details.hostLabel, muted));

    if (details.branch) {
      let diffEl: WebElementLike | undefined;
      if (details.diffStat && (details.diffStat.additions > 0 || details.diffStat.deletions > 0)) {
        diffEl = doc.createElement("span");
        diffEl.style.display = "inline-flex";
        diffEl.style.alignItems = "center";
        diffEl.style.gap = "4px";
        diffEl.style.marginLeft = "auto";
        diffEl.style.fontSize = "11px";
        diffEl.style.fontWeight = "600";
        diffEl.style.flexShrink = "0";

        if (details.diffStat.additions > 0) {
          const add = doc.createElement("span");
          add.textContent = `+${details.diffStat.additions}`;
          add.style.color = theme.colors.statusSuccess;
          diffEl.appendChild(add);
        }
        if (details.diffStat.deletions > 0) {
          const del = doc.createElement("span");
          del.textContent = `-${details.diffStat.deletions}`;
          del.style.color = theme.colors.statusDanger;
          diffEl.appendChild(del);
        }
      }
      metaWrap.appendChild(createMetaRow(doc, "gitBranch", details.branch, muted, diffEl));
    }

    const folderLabel = details.directoryName || details.directory;
    metaWrap.appendChild(createMetaRow(doc, "folder", folderLabel, muted));

    if (details.directory && details.directory !== folderLabel) {
      const fullPathEl = doc.createElement("div");
      fullPathEl.textContent = details.directory;
      fullPathEl.style.fontSize = "11px";
      fullPathEl.style.lineHeight = "1.35";
      fullPathEl.style.color = muted;
      fullPathEl.style.opacity = "0.72";
      fullPathEl.style.paddingLeft = "19px";
      fullPathEl.style.wordBreak = "break-all";
      metaWrap.appendChild(fullPathEl);
    }
  } else {
    metaWrap.appendChild(createMetaRow(doc, "server", details.hostLabel, muted));
    const pathRow = createMetaRow(
      doc,
      details.isGit ? "folderGit2" : "folder",
      details.rootPath,
      muted,
    );
    pathRow.style.alignItems = "flex-start";
    metaWrap.appendChild(pathRow);
  }

  children.push(metaWrap);
  cardEl.replaceChildren(...children);
}

export interface HoverCardController {
  showHover: (details: SidebarHoverDetails, rowRect: WebRectLike) => void;
  scheduleHide: () => void;
  hideImmediately: () => void;
}

/**
 * Renders a floating hover detail card mounted directly on `document.body` (desktop/web only)
 * so hovered workspace and project details appear beside the sidebar without overflow clipping.
 */
export function useWebHoverCard(
  theme: PluginTheme,
  getContainer: () => unknown,
): HoverCardController {
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const getContainerRef = useRef(getContainer);
  getContainerRef.current = getContainer;

  const stateRef = useRef<{
    cardEl: WebElementLike | null;
    showTimer: ReturnType<typeof setTimeout> | null;
    hideTimer: ReturnType<typeof setTimeout> | null;
    isVisible: boolean;
    pending: { details: SidebarHoverDetails; rowRect: WebRectLike } | null;
  }>({
    cardEl: null,
    showTimer: null,
    hideTimer: null,
    isVisible: false,
    pending: null,
  });

  const renderCard = useCallback((details: SidebarHoverDetails, rowRect: WebRectLike) => {
    const globals = getWebGlobals();
    if (!globals) return;
    const { doc, win } = globals;
    const st = stateRef.current;

    let cardEl = st.cardEl;
    if (!cardEl) {
      cardEl = doc.createElement("div");
      cardEl.style.position = "fixed";
      cardEl.style.pointerEvents = "none";
      cardEl.style.zIndex = "10000";
      cardEl.style.minWidth = "196px";
      cardEl.style.maxWidth = "300px";
      cardEl.style.boxSizing = "border-box";
      cardEl.style.borderRadius = "8px";
      cardEl.style.padding = "10px 12px";
      cardEl.style.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.36)";
      cardEl.style.fontFamily = "system-ui, -apple-system, sans-serif";
      doc.body?.appendChild(cardEl);
      st.cardEl = cardEl;
    }

    populateHoverCardDom(doc, cardEl, details, themeRef.current);
    cardEl.style.visibility = "hidden";
    cardEl.style.display = "block";
    cardEl.style.left = "0px";
    cardEl.style.top = "0px";

    const cardRect = cardEl.getBoundingClientRect();
    const sidebarEl = getContainerRef.current() as WebDomNodeLike | null;
    const sidebarRect = sidebarEl?.getBoundingClientRect?.();

    const anchorRight = sidebarRect ? sidebarRect.right : rowRect.right;
    const anchorLeft = sidebarRect ? sidebarRect.left : rowRect.left;

    let left = anchorRight + 8;
    if (left + cardRect.width > win.innerWidth - 12) {
      left = Math.max(8, anchorLeft - cardRect.width - 8);
    }

    const maxTop = Math.max(8, win.innerHeight - cardRect.height - 8);
    const top = Math.min(Math.max(8, rowRect.top), maxTop);

    cardEl.style.left = `${Math.round(left)}px`;
    cardEl.style.top = `${Math.round(top)}px`;
    cardEl.style.visibility = "visible";
    st.isVisible = true;
  }, []);

  const hideImmediately = useCallback(() => {
    const st = stateRef.current;
    if (st.showTimer !== null) {
      clearTimeout(st.showTimer);
      st.showTimer = null;
    }
    if (st.hideTimer !== null) {
      clearTimeout(st.hideTimer);
      st.hideTimer = null;
    }
    st.isVisible = false;
    st.pending = null;
    if (st.cardEl) {
      st.cardEl.style.display = "none";
    }
  }, []);

  const scheduleHide = useCallback(() => {
    const st = stateRef.current;
    if (st.showTimer !== null) {
      clearTimeout(st.showTimer);
      st.showTimer = null;
    }
    if (!st.isVisible) {
      st.pending = null;
      return;
    }
    if (st.hideTimer !== null) {
      clearTimeout(st.hideTimer);
    }
    st.hideTimer = setTimeout(() => {
      st.hideTimer = null;
      st.isVisible = false;
      st.pending = null;
      if (st.cardEl) {
        st.cardEl.style.display = "none";
      }
    }, 80);
  }, []);

  const showHover = useCallback(
    (details: SidebarHoverDetails, rowRect: WebRectLike) => {
      if (Platform.OS !== "web") return;
      const st = stateRef.current;
      if (st.hideTimer !== null) {
        clearTimeout(st.hideTimer);
        st.hideTimer = null;
      }
      if (st.showTimer !== null) {
        clearTimeout(st.showTimer);
        st.showTimer = null;
      }
      st.pending = { details, rowRect };
      const delay = st.isVisible ? 60 : 260;
      st.showTimer = setTimeout(() => {
        st.showTimer = null;
        if (!st.pending) return;
        renderCard(st.pending.details, st.pending.rowRect);
      }, delay);
    },
    [renderCard],
  );

  useEffect(() => {
    const st = stateRef.current;
    if (st.isVisible && st.pending) {
      renderCard(st.pending.details, st.pending.rowRect);
    }
  }, [renderCard, theme]);

  useEffect(() => {
    const globals = getWebGlobals();
    if (!globals) return;
    const { win } = globals;

    win.addEventListener("scroll", hideImmediately, { capture: true, passive: true });
    win.addEventListener("wheel", hideImmediately, { passive: true });
    win.addEventListener("pointerdown", hideImmediately);
    win.addEventListener("blur", hideImmediately);
    win.addEventListener("keydown", hideImmediately);

    return () => {
      win.removeEventListener("scroll", hideImmediately, true);
      win.removeEventListener("wheel", hideImmediately);
      win.removeEventListener("pointerdown", hideImmediately);
      win.removeEventListener("blur", hideImmediately);
      win.removeEventListener("keydown", hideImmediately);
      hideImmediately();
      stateRef.current.cardEl?.remove();
      stateRef.current.cardEl = null;
    };
  }, [hideImmediately]);

  return useMemo(
    () => ({ showHover, scheduleHide, hideImmediately }),
    [hideImmediately, scheduleHide, showHover],
  );
}

/**
 * Calls `onEscape` on Escape while `active` is true (desktop/web only).
 * Complete no-op on iOS/Android.
 */
export function useWebEscapeKey(active: boolean, onEscape: () => void): void {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active || Platform.OS !== "web") return;
    const globals = getWebGlobals();
    if (!globals) return;
    const { doc } = globals;

    const handleKeyDown = (event: WebDomEventLike) => {
      if (event.key !== "Escape") return;
      event.preventDefault?.();
      event.stopPropagation?.();
      onEscapeRef.current();
    };

    doc.addEventListener("keydown", handleKeyDown, true);
    return () => doc.removeEventListener("keydown", handleKeyDown, true);
  }, [active]);
}
