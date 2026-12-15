import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { MenuAnchorPoint } from "./web";

export type ContextMenuEntry =
  | {
      type: "separator";
      id: string;
    }
  | {
      type: "heading";
      id: string;
      label: string;
    }
  | {
      type: "item";
      id: string;
      label: string;
      confirmLabel?: string;
      icon: string;
      tone?: "default" | "accent" | "danger";
      checked?: boolean;
      /** Keep the menu open after pressing, for toggle-style entries. */
      keepOpen?: boolean;
      disabled?: boolean;
      onPress: () => void | Promise<void>;
    };

export interface FloatingContextMenuProps {
  open: boolean;
  anchor: MenuAnchorPoint;
  containerSize: { width: number; height: number };
  entries: readonly ContextMenuEntry[];
  theme: PluginTheme;
  onClose: () => void;
}

export function FloatingContextMenu({
  open,
  anchor,
  containerSize,
  entries,
  theme,
  onClose,
}: FloatingContextMenuProps) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmingId(null);
      setBusy(false);
    }
  }, [open]);

  // Escape closes the menu on desktop/web.
  useEffect(() => {
    if (!open || Platform.OS !== "web") return;
    const doc = (
      globalThis as unknown as {
        document?: {
          addEventListener: (type: string, listener: (event: { key?: string }) => void) => void;
          removeEventListener: (type: string, listener: (event: { key?: string }) => void) => void;
        };
      }
    ).document;
    if (!doc) return;
    const onKeyDown = (event: { key?: string }) => {
      if (event.key === "Escape") onClose();
    };
    doc.addEventListener("keydown", onKeyDown);
    return () => doc.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open || entries.length === 0) return null;

  const menuWidth = Math.min(228, Math.max(184, containerSize.width - 16));
  const estimatedHeight = entries.reduce((sum, entry) => {
    if (entry.type === "separator") return sum + 9;
    if (entry.type === "heading") return sum + 24;
    return sum + 32;
  }, 16);

  const maxLeft = Math.max(8, containerSize.width - menuWidth - 8);
  const left = Math.min(Math.max(8, anchor.x), maxLeft);

  const maxTop = Math.max(8, containerSize.height - estimatedHeight - 8);
  const top = Math.min(Math.max(8, anchor.y), maxTop);

  return (
    <View
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 50,
      }}
    >
      {/* Transparent backdrop to dismiss on outside press */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close menu"
        onPress={onClose}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        }}
      />

      {/* Keeps presses inside the menu from reaching the dismiss backdrop. */}
      <Pressable
        accessible={false}
        onPress={() => {}}
        style={{
          position: "absolute",
          top,
          left,
          width: menuWidth,
          backgroundColor: theme.colors.surface1,
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 10,
          paddingVertical: 6,
          paddingHorizontal: 6,
          shadowColor: "#000000",
          shadowOpacity: 0.36,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 8 },
          elevation: 10,
        }}
      >
        {entries.map((entry) => {
          if (entry.type === "separator") {
            return (
              <View
                key={entry.id}
                style={{
                  height: 1,
                  backgroundColor: theme.colors.border,
                  marginVertical: 4,
                  marginHorizontal: 4,
                }}
              />
            );
          }

          if (entry.type === "heading") {
            return (
              <Text
                key={entry.id}
                numberOfLines={1}
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: 10,
                  fontWeight: "600",
                  paddingHorizontal: 8,
                  paddingTop: 4,
                  paddingBottom: 2,
                }}
              >
                {entry.label}
              </Text>
            );
          }

          const isConfirming = confirmingId === entry.id;
          const label = isConfirming && entry.confirmLabel ? entry.confirmLabel : entry.label;
          const color =
            entry.tone === "danger" || isConfirming
              ? theme.colors.statusDanger
              : entry.tone === "accent"
                ? theme.colors.accent
                : theme.colors.foreground;

          return (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityLabel={label}
              disabled={busy || entry.disabled}
              onPress={async () => {
                if (entry.confirmLabel && !isConfirming) {
                  setConfirmingId(entry.id);
                  return;
                }
                setBusy(true);
                try {
                  await entry.onPress();
                } finally {
                  setBusy(false);
                  if (!entry.keepOpen) onClose();
                }
              }}
              style={{
                minHeight: 32,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 6,
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                backgroundColor: isConfirming ? theme.colors.surface2 : undefined,
                opacity: busy || entry.disabled ? 0.5 : 1,
              }}
            >
              <Icon name={entry.icon} size={15} color={color} />
              <Text
                numberOfLines={1}
                style={{
                  flex: 1,
                  color,
                  fontSize: 13,
                  fontWeight: isConfirming ? "600" : "400",
                  lineHeight: 18,
                }}
              >
                {label}
              </Text>
              {entry.checked ? (
                <Icon name="Check" size={13} color={theme.colors.accent} />
              ) : null}
            </Pressable>
          );
        })}
      </Pressable>
    </View>
  );
}
