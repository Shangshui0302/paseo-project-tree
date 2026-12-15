import type {
  PluginProjectSnapshot,
  PluginTheme,
  PluginWorkspaceSnapshot,
} from "@getpaseo/plugin";
import { usePaseo, useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { VirtualGroup } from "../shared/settings";
import { messages } from "./i18n";

function ActionButton({
  icon,
  label,
  hint,
  tone = "default",
  onPress,
  theme,
  disabled = false,
}: {
  icon: string;
  label: string;
  hint?: string;
  tone?: "default" | "accent" | "danger";
  onPress: () => void;
  theme: PluginTheme;
  disabled?: boolean;
}) {
  const color =
    tone === "danger"
      ? theme.colors.statusDanger
      : tone === "accent"
        ? theme.colors.accent
        : theme.colors.foreground;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 10,
        paddingVertical: 9,
        borderRadius: 6,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Icon name={icon} size={16} color={color} />
      <View style={{ flex: 1 }}>
        <Text style={{ color, fontSize: 13, fontWeight: "500" }}>{label}</Text>
        {hint ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{hint}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export interface ProjectActionsModalProps {
  project: PluginProjectSnapshot | null;
  isChild: boolean;
  isFocused: boolean;
  currentGroupId: string | null;
  groups: readonly VirtualGroup[];
  theme: PluginTheme;
  onClose: () => void;
  onNewWorkspace: (project: PluginProjectSnapshot) => void;
  onToggleFocus: (project: PluginProjectSnapshot) => void;
  onOpenAddSubproject: (project: PluginProjectSnapshot) => void;
  onDetachToRoot: (project: PluginProjectSnapshot) => void;
  onAssignGroup: (projectId: string, groupId: string | null) => void;
}

export function ProjectActionsModal({
  project,
  isChild,
  isFocused,
  currentGroupId,
  groups,
  theme,
  onClose,
  onNewWorkspace,
  onToggleFocus,
  onOpenAddSubproject,
  onDetachToRoot,
  onAssignGroup,
}: ProjectActionsModalProps) {
  const { t } = useTranslation(messages);
  if (!project) return null;

  return (
    <Modal
      title={project.displayName}
      icon={
        <Icon
          name={project.kind === "git" ? "FolderGit2" : "Folder"}
          size={16}
          color={theme.colors.foreground}
        />
      }
      open={Boolean(project)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foregroundMuted, fontSize: 12, marginBottom: 4 }}
        >
          {project.rootPath}
        </Text>

        <View style={{ gap: 6 }}>
          <ActionButton
            icon="Plus"
            label={t("projectModal.newWorkspace")}
            hint={
              project.kind === "git"
                ? t("projectModal.newWorkspaceHintGit")
                : t("projectModal.newWorkspaceHintDir")
            }
            tone="accent"
            theme={theme}
            onPress={() => {
              onClose();
              onNewWorkspace(project);
            }}
          />

          <ActionButton
            icon="Crosshair"
            label={isFocused ? t("projectModal.unfocus") : t("projectModal.focus")}
            hint={isFocused ? t("projectModal.unfocusHint") : t("projectModal.focusHint")}
            theme={theme}
            onPress={() => {
              onToggleFocus(project);
              onClose();
            }}
          />

          <ActionButton
            icon="FolderPlus"
            label={t("projectModal.addSubproject")}
            hint={t("projectModal.addSubprojectHint")}
            theme={theme}
            onPress={() => {
              onClose();
              onOpenAddSubproject(project);
            }}
          />

          {isChild ? (
            <ActionButton
              icon="ArrowUpLeft"
              label={t("projectModal.detachToRoot")}
              hint={t("projectModal.detachToRootHint")}
              theme={theme}
              onPress={() => {
                onDetachToRoot(project);
                onClose();
              }}
            />
          ) : null}
        </View>

        {!isChild && groups.length > 0 ? (
          <View
            style={{
              gap: 6,
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
              paddingTop: 12,
            }}
          >
            <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
              {t("projectModal.virtualGroupHeading")}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("projectModal.a11yUngrouped")}
                onPress={() => {
                  onAssignGroup(project.ref.id, null);
                  onClose();
                }}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor:
                    currentGroupId === null ? theme.colors.accent : theme.colors.border,
                  backgroundColor:
                    currentGroupId === null ? theme.colors.surface2 : theme.colors.surface1,
                }}
              >
                <Text
                  style={{
                    color:
                      currentGroupId === null
                        ? theme.colors.accent
                        : theme.colors.foregroundMuted,
                    fontSize: 12,
                  }}
                >
                  {t("projectModal.ungrouped")}
                </Text>
              </Pressable>

              {groups.map((g) => {
                const selected = currentGroupId === g.id;
                return (
                  <Pressable
                    key={g.id}
                    accessibilityRole="button"
                    accessibilityLabel={t("projectModal.a11yAssignGroup", { name: g.name })}
                    onPress={() => {
                      onAssignGroup(project.ref.id, g.id);
                      onClose();
                    }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: selected ? theme.colors.accent : theme.colors.border,
                      backgroundColor: selected
                        ? theme.colors.surface2
                        : theme.colors.surface1,
                    }}
                  >
                    <Text
                      style={{
                        color: selected ? theme.colors.accent : theme.colors.foreground,
                        fontSize: 12,
                      }}
                    >
                      {g.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

export interface WorkspaceActionsModalProps {
  workspace: PluginWorkspaceSnapshot | null;
  theme: PluginTheme;
  onClose: () => void;
}

export function WorkspaceActionsModal({
  workspace,
  theme,
  onClose,
}: WorkspaceActionsModalProps) {
  const { t } = useTranslation(messages);
  const paseo = usePaseo();
  const toast = useToast();
  const [titleDraft, setTitleDraft] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (workspace) {
      setTitleDraft(workspace.title ?? workspace.name);
      setConfirmArchive(false);
      setBusy(false);
    }
  }, [workspace]);

  if (!workspace) return null;

  const isPinned = Boolean(workspace.pinnedAt);

  const handleTogglePin = async () => {
    setBusy(true);
    try {
      await paseo.workspaces.ref(workspace.ref).setPinned(!isPinned);
      toast.show(isPinned ? t("workspaceModal.toastUnpinned") : t("workspaceModal.toastPinned"), {
        variant: "success",
      });
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("workspaceModal.toastActionFailed"));
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async () => {
    setBusy(true);
    try {
      const trimmed = titleDraft.trim();
      await paseo.workspaces.ref(workspace.ref).setTitle(trimmed ? trimmed : null);
      toast.show(
        trimmed ? t("workspaceModal.toastRenamed") : t("workspaceModal.toastResetName"),
        { variant: "success" },
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("workspaceModal.toastRenameFailed"));
    } finally {
      setBusy(false);
    }
  };

  const handleArchive = async () => {
    if (!confirmArchive) {
      setConfirmArchive(true);
      return;
    }
    setBusy(true);
    try {
      await paseo.workspaces.ref(workspace.ref).archive();
      toast.show(t("workspaceModal.toastArchived"), { variant: "info" });
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("workspaceModal.toastArchiveFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={workspace.title ?? workspace.name}
      icon={<Icon name="TerminalSquare" size={16} color={theme.colors.foreground} />}
      open={Boolean(workspace)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          {t("workspaceModal.metaProject", { project: workspace.projectDisplayName })}
          {workspace.branch ? t("workspaceModal.metaBranch", { branch: workspace.branch }) : ""}
        </Text>

        {/* Rename section */}
        <View style={{ gap: 6 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {t("workspaceModal.renameHeading")}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <TextInput
              value={titleDraft}
              onChangeText={setTitleDraft}
              placeholder={t("workspaceModal.renamePlaceholder")}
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
              onPress={() => void handleRename()}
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
        </View>

        <View
          style={{
            gap: 6,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            paddingTop: 12,
          }}
        >
          <ActionButton
            icon={isPinned ? "PinOff" : "Pin"}
            label={isPinned ? t("workspaceModal.unpin") : t("workspaceModal.pin")}
            hint={isPinned ? t("workspaceModal.unpinHint") : t("workspaceModal.pinHint")}
            disabled={busy}
            theme={theme}
            onPress={() => void handleTogglePin()}
          />

          <ActionButton
            icon="Archive"
            label={
              confirmArchive ? t("workspaceModal.archiveConfirm") : t("workspaceModal.archive")
            }
            hint={
              confirmArchive
                ? t("workspaceModal.archiveConfirmHint")
                : t("workspaceModal.archiveHint")
            }
            tone="danger"
            disabled={busy}
            theme={theme}
            onPress={() => void handleArchive()}
          />
        </View>
      </Modal.Content>
    </Modal>
  );
}

export interface GroupModalProps {
  open: boolean;
  group: VirtualGroup | null;
  isFocused: boolean;
  topLevelProjects: readonly PluginProjectSnapshot[];
  groupByProjectId: Readonly<Record<string, string>>;
  theme: PluginTheme;
  onClose: () => void;
  onCreateGroup: (name: string) => Promise<void>;
  onRenameGroup: (groupId: string, name: string) => Promise<void>;
  onDeleteGroup: (groupId: string) => Promise<void>;
  onToggleFocusGroup: (groupId: string) => void;
  onToggleProjectInGroup: (projectId: string, groupId: string, assigned: boolean) => Promise<void>;
}

export function GroupModal({
  open,
  group,
  isFocused,
  topLevelProjects,
  groupByProjectId,
  theme,
  onClose,
  onCreateGroup,
  onRenameGroup,
  onDeleteGroup,
  onToggleFocusGroup,
  onToggleProjectInGroup,
}: GroupModalProps) {
  const { t } = useTranslation(messages);
  const [name, setName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (open) {
      setName(group?.name ?? "");
      setConfirmDelete(false);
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
      title={isEditing ? t("groupModal.titleEdit", { name: group!.name }) : t("groupModal.titleCreate")}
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
          <>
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

            <View
              style={{
                gap: 6,
                borderTopWidth: 1,
                borderTopColor: theme.colors.border,
                paddingTop: 12,
              }}
            >
              <ActionButton
                icon="Crosshair"
                label={isFocused ? t("groupModal.unfocusGroup") : t("groupModal.focusGroup")}
                hint={t("groupModal.focusGroupHint")}
                theme={theme}
                onPress={() => {
                  onToggleFocusGroup(group.id);
                  onClose();
                }}
              />
              <ActionButton
                icon="Trash2"
                label={
                  confirmDelete ? t("groupModal.deleteGroupConfirm") : t("groupModal.deleteGroup")
                }
                hint={t("groupModal.deleteGroupHint")}
                tone="danger"
                theme={theme}
                onPress={() => {
                  if (!confirmDelete) {
                    setConfirmDelete(true);
                    return;
                  }
                  void onDeleteGroup(group.id).then(onClose);
                }}
              />
            </View>
          </>
        ) : null}
      </Modal.Content>
    </Modal>
  );
}
