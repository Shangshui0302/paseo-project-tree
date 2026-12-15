import type { PluginProjectSnapshot, PluginTheme } from "@getpaseo/plugin";
import { useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { VirtualGroup } from "../shared/settings";
import { messages } from "./i18n";

export interface RenameModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  initialValue: string;
  placeholder: string;
  theme: PluginTheme;
  onClose: () => void;
  onSubmit: (nextName: string | null) => Promise<void>;
}

export function RenameModal({
  open,
  title,
  subtitle,
  initialValue,
  placeholder,
  theme,
  onClose,
  onSubmit,
}: RenameModalProps) {
  const { t } = useTranslation(messages);
  const [draft, setDraft] = useState(initialValue);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(initialValue);
      setBusy(false);
    }
  }, [open, initialValue]);

  if (!open) return null;

  const handleSave = async () => {
    setBusy(true);
    try {
      const trimmed = draft.trim();
      await onSubmit(trimmed ? trimmed : null);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={title}
      icon={<Icon name="Pencil" size={16} color={theme.colors.foreground} />}
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content>
        {subtitle ? (
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {subtitle}
          </Text>
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={placeholder}
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{
              flex: 1,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
              color: theme.colors.foreground,
              borderRadius: 6,
              paddingHorizontal: 10,
              paddingVertical: 7,
              fontSize: 13,
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("workspaceModal.a11ySaveName")}
            disabled={busy}
            onPress={() => void handleSave()}
            style={{
              backgroundColor: theme.colors.accent,
              paddingHorizontal: 12,
              paddingVertical: 7,
              borderRadius: 6,
              opacity: busy ? 0.5 : 1,
            }}
          >
            <Text
              style={{
                color: theme.colors.accentForeground,
                fontSize: 13,
                fontWeight: "600",
              }}
            >
              {t("workspaceModal.save")}
            </Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}

export interface GroupModalProps {
  open: boolean;
  group: VirtualGroup | null;
  topLevelProjects: readonly PluginProjectSnapshot[];
  groupByProjectId: Readonly<Record<string, string>>;
  theme: PluginTheme;
  onClose: () => void;
  onCreateGroup: (name: string) => Promise<void>;
  onRenameGroup: (groupId: string, name: string) => Promise<void>;
  onToggleProjectInGroup: (projectId: string, groupId: string, assigned: boolean) => Promise<void>;
}

export function GroupModal({
  open,
  group,
  topLevelProjects,
  groupByProjectId,
  theme,
  onClose,
  onCreateGroup,
  onRenameGroup,
  onToggleProjectInGroup,
}: GroupModalProps) {
  const { t } = useTranslation(messages);
  const [name, setName] = useState("");

  useEffect(() => {
    if (open) {
      setName(group?.name ?? "");
    }
  }, [open, group]);

  if (!open) return null;

  const isEditing = Boolean(group);

  const handleSubmitName = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (group) {
      await onRenameGroup(group.id, trimmed);
    } else {
      await onCreateGroup(trimmed);
      onClose();
    }
  };

  return (
    <Modal
      title={
        isEditing
          ? t("groupModal.titleEdit", { name: group!.name })
          : t("groupModal.titleCreate")
      }
      icon={<Icon name="Layers" size={16} color={theme.colors.foreground} />}
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Modal.Content>
        <View style={{ gap: 6 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {isEditing ? t("groupModal.nameLabelEdit") : t("groupModal.nameLabelCreate")}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder={t("groupModal.namePlaceholder")}
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                flex: 1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
                color: theme.colors.foreground,
                borderRadius: 6,
                paddingHorizontal: 10,
                paddingVertical: 7,
                fontSize: 13,
              }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isEditing ? t("groupModal.a11ySave") : t("groupModal.a11yCreate")}
              disabled={!name.trim()}
              onPress={() => void handleSubmitName()}
              style={{
                backgroundColor: name.trim() ? theme.colors.accent : theme.colors.surface2,
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 6,
              }}
            >
              <Text
                style={{
                  color: name.trim()
                    ? theme.colors.accentForeground
                    : theme.colors.foregroundMuted,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {isEditing ? t("groupModal.save") : t("groupModal.create")}
              </Text>
            </Pressable>
          </View>
        </View>

        {group ? (
          <View
            style={{
              gap: 6,
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
              paddingTop: 12,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
              {t("groupModal.projectsHeading")}
            </Text>
            {topLevelProjects.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {t("groupModal.noTopLevelProjects")}
              </Text>
            ) : (
              <View style={{ gap: 4 }}>
                {topLevelProjects.map((proj) => {
                  const assigned = groupByProjectId[proj.ref.id] === group.id;
                  return (
                    <Pressable
                      key={proj.ref.key}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: assigned }}
                      accessibilityLabel={t("groupModal.a11yToggleProject", {
                        name: proj.displayName,
                      })}
                      onPress={() => void onToggleProjectInGroup(proj.ref.id, group.id, !assigned)}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        borderRadius: 6,
                        backgroundColor: theme.colors.surface1,
                        borderWidth: 1,
                        borderColor: assigned ? theme.colors.accent : theme.colors.border,
                      }}
                    >
                      <Icon
                        name={assigned ? "CheckSquare" : "Square"}
                        size={16}
                        color={assigned ? theme.colors.accent : theme.colors.foregroundMuted}
                      />
                      <Text
                        numberOfLines={1}
                        style={{ flex: 1, color: theme.colors.foreground, fontSize: 13 }}
                      >
                        {proj.displayName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
