import type { PluginProjectSnapshot, PluginTheme } from "@getpaseo/plugin";
import { useRpc, useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { inspectPathRpc, pickDirectoryRpc, registerProjectRpc } from "../shared/rpc";
import { messages } from "./i18n";
import { normalizeDisplayPath, wouldCreateCycle } from "./tree";

export interface ManageSubprojectModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parentProject: PluginProjectSnapshot | null;
  allProjects: readonly PluginProjectSnapshot[];
  parentKeyByKey: Map<string, string | null>;
  theme: PluginTheme;
  onAttachProjectId: (childProjectId: string, parentProjectId: string) => Promise<void>;
}

/**
 * Computes a live resolved-path preview for relative subproject inputs without touching disk.
 */
export function previewResolvedPath(parentRootPath: string, rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    trimmed === "~" ||
    trimmed.startsWith("~/") ||
    trimmed.startsWith("~\\") ||
    /^[A-Za-z]:/.test(trimmed)
  ) {
    return null;
  }

  const useBackslash = parentRootPath.includes("\\") && !parentRootPath.includes("/");
  const normParent = parentRootPath.replace(/\\/g, "/");
  const driveMatch = normParent.match(/^([A-Za-z]:)(\/.*)?$/);
  const rootPrefix = driveMatch ? `${driveMatch[1]}/` : normParent.startsWith("/") ? "/" : "";
  const restParent = driveMatch ? (driveMatch[2] ?? "") : normParent;

  const stack = restParent.split("/").filter(Boolean);
  for (const seg of trimmed.replace(/\\/g, "/").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(seg);
    }
  }

  const joined = `${rootPrefix}${stack.join("/")}` || rootPrefix || ".";
  return useBackslash ? joined.replace(/\//g, "\\") : joined;
}

type InspectOutcome =
  | { kind: "error"; message: string }
  | { kind: "attached"; name: string }
  | { kind: "register_existing"; resolvedPath: string }
  | { kind: "confirm_create"; resolvedPath: string };

export function ManageSubprojectModal({
  open,
  onOpenChange,
  parentProject,
  allProjects,
  parentKeyByKey,
  theme,
  onAttachProjectId,
}: ManageSubprojectModalProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const pickDirectory = useRpc(pickDirectoryRpc);
  const inspectPath = useRpc(inspectPathRpc);
  const registerProject = useRpc(registerProjectRpc);

  const [manualPath, setManualPath] = useState("");
  const [pendingCreatePath, setPendingCreatePath] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setManualPath("");
      setPendingCreatePath(null);
      setInlineError(null);
    }
  }, [open, parentProject?.ref.key]);

  const { registeredByNormPath, registeredById } = useMemo(() => {
    const byNormPath = new Map<string, PluginProjectSnapshot>();
    const byId = new Map<string, PluginProjectSnapshot>();
    if (!parentProject) {
      return { registeredByNormPath: byNormPath, registeredById: byId };
    }
    for (const p of allProjects) {
      if (p.hostId === parentProject.hostId) {
        byNormPath.set(normalizeDisplayPath(p.rootPath), p);
        byId.set(p.ref.id, p);
      }
    }
    return { registeredByNormPath: byNormPath, registeredById: byId };
  }, [allProjects, parentProject]);

  const attachableExistingProjects = useMemo(() => {
    if (!parentProject) return [];
    return allProjects
      .filter((candidate) => {
        if (candidate.hostId !== parentProject.hostId) return false;
        if (candidate.ref.key === parentProject.ref.key) return false;
        if (parentKeyByKey.get(candidate.ref.key) === parentProject.ref.key) return false;
        return !wouldCreateCycle(parentKeyByKey, candidate.ref.key, parentProject.ref.key);
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [allProjects, parentKeyByKey, parentProject]);

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setManualPath("");
      setPendingCreatePath(null);
      setInlineError(null);
    }
    onOpenChange(nextOpen);
  };

  const registerMutation = useMutation({
    mutationFn: async (input: { targetPath: string; createIfMissing: boolean }) => {
      if (!parentProject) throw new Error("No parent project selected.");
      const res = await registerProject({
        parentPath: parentProject.rootPath,
        targetPath: input.targetPath,
        createIfMissing: input.createIfMissing,
      });
      if (res.projectId) {
        await onAttachProjectId(res.projectId, parentProject.ref.id);
      }
      return res;
    },
    onSuccess: (res) => {
      toast.show(
        res.createdDir
          ? t("subprojectModal.toastCreatedAndAdded", { path: res.rootPath })
          : t("subprojectModal.toastAdded", { path: res.rootPath }),
        { variant: "success" },
      );
      handleClose(false);
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      setInlineError(msg);
      toast.error(msg);
    },
  });

  const inspectMutation = useMutation({
    mutationFn: async (targetPath: string): Promise<InspectOutcome> => {
      if (!parentProject) throw new Error("No parent project selected.");
      const info = await inspectPath({
        parentPath: parentProject.rootPath,
        targetPath,
      });

      const resolvedNorm = normalizeDisplayPath(info.resolvedPath);
      const parentNorm = normalizeDisplayPath(parentProject.rootPath);
      if (resolvedNorm === parentNorm) {
        return { kind: "error", message: t("subprojectModal.errorSameAsParent") };
      }

      if (info.exists && !info.isDirectory) {
        return {
          kind: "error",
          message: t("subprojectModal.errorNotDirectory", { path: info.resolvedPath }),
        };
      }

      const existing =
        (info.alreadyRegisteredProjectId
          ? registeredById.get(info.alreadyRegisteredProjectId)
          : undefined) ?? registeredByNormPath.get(resolvedNorm);

      if (existing) {
        if (parentKeyByKey.get(existing.ref.key) === parentProject.ref.key) {
          return { kind: "error", message: t("subprojectModal.errorAlreadyChild") };
        }
        if (wouldCreateCycle(parentKeyByKey, existing.ref.key, parentProject.ref.key)) {
          return { kind: "error", message: t("sidebar.toastCannotNestCycle") };
        }
        await onAttachProjectId(existing.ref.id, parentProject.ref.id);
        return { kind: "attached", name: existing.displayName };
      }

      if (info.exists && info.isDirectory) {
        return { kind: "register_existing", resolvedPath: info.resolvedPath };
      }

      return { kind: "confirm_create", resolvedPath: info.resolvedPath };
    },
    onSuccess: (outcome) => {
      switch (outcome.kind) {
        case "error":
          setPendingCreatePath(null);
          setInlineError(outcome.message);
          break;
        case "attached":
          toast.show(t("subprojectModal.toastAttached", { name: outcome.name }), {
            variant: "success",
          });
          handleClose(false);
          break;
        case "register_existing":
          setPendingCreatePath(null);
          setInlineError(null);
          registerMutation.mutate({ targetPath: outcome.resolvedPath, createIfMissing: false });
          break;
        case "confirm_create":
          setInlineError(null);
          setPendingCreatePath(outcome.resolvedPath);
          break;
      }
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      setPendingCreatePath(null);
      setInlineError(msg);
    },
  });

  const pickDirectoryMutation = useMutation({
    mutationFn: async () => {
      if (!parentProject) throw new Error("No parent project selected.");
      return pickDirectory({
        initialPath: parentProject.rootPath,
        title: t("subprojectModal.pickerTitle"),
      });
    },
    onSuccess: (res) => {
      if (!res.cancelled && res.path) {
        setManualPath(res.path);
        setPendingCreatePath(null);
        setInlineError(null);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t("subprojectModal.errorPickerFailed"));
    },
  });

  if (!parentProject) return null;

  const resolvedPreview = previewResolvedPath(parentProject.rootPath, manualPath);
  const isBusy =
    pickDirectoryMutation.isPending || inspectMutation.isPending || registerMutation.isPending;
  const canSubmit = Boolean(manualPath.trim()) && !isBusy;

  return (
    <Modal
      title={t("subprojectModal.title", { name: parentProject.displayName })}
      icon={<Icon name="FolderPlus" size={16} color={theme.colors.foreground} />}
      open={open}
      onOpenChange={handleClose}
    >
      <Modal.Content>
        {/* Section 1: Pick directory or add by path */}
        <View style={{ gap: 8 }}>
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: 14,
              fontWeight: "600",
            }}
          >
            {t("subprojectModal.byPathHeading")}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {t("subprojectModal.parentPath", { path: parentProject.rootPath })}
          </Text>

          <TextInput
            value={manualPath}
            editable={!isBusy}
            onChangeText={(next) => {
              setManualPath(next);
              if (pendingCreatePath) setPendingCreatePath(null);
              if (inlineError) setInlineError(null);
            }}
            placeholder={t("subprojectModal.pathPlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{
              borderWidth: 1,
              borderColor: inlineError ? theme.colors.statusDanger : theme.colors.border,
              backgroundColor: theme.colors.surface1,
              color: theme.colors.foreground,
              borderRadius: 6,
              paddingHorizontal: 10,
              paddingVertical: 8,
              fontSize: 13,
            }}
          />

          {resolvedPreview ? (
            <Text
              numberOfLines={2}
              style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}
            >
              {t("subprojectModal.resolvedPathPreview", { path: resolvedPreview })}
            </Text>
          ) : null}

          {inlineError ? (
            <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{inlineError}</Text>
          ) : null}

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("subprojectModal.a11yBrowse")}
              disabled={isBusy}
              onPress={() => pickDirectoryMutation.mutate()}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.border,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 6,
                opacity: isBusy ? 0.55 : 1,
              }}
            >
              <Icon name="FolderOpen" size={14} color={theme.colors.foreground} />
              <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "500" }}>
                {pickDirectoryMutation.isPending
                  ? t("subprojectModal.browsing")
                  : t("subprojectModal.browse")}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("subprojectModal.a11yRegister")}
              disabled={!canSubmit}
              onPress={() => {
                setInlineError(null);
                setPendingCreatePath(null);
                inspectMutation.mutate(manualPath.trim());
              }}
              style={{
                backgroundColor: canSubmit ? theme.colors.accent : theme.colors.surface2,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 6,
              }}
            >
              <Text
                style={{
                  color: canSubmit
                    ? theme.colors.accentForeground
                    : theme.colors.foregroundMuted,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {inspectMutation.isPending
                  ? t("subprojectModal.checking")
                  : registerMutation.isPending
                    ? t("subprojectModal.adding")
                    : t("subprojectModal.add")}
              </Text>
            </Pressable>
          </View>

          {pendingCreatePath ? (
            <View
              style={{
                backgroundColor: theme.colors.surface2,
                borderWidth: 1,
                borderColor: theme.colors.statusWarning,
                borderRadius: 8,
                padding: 10,
                gap: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Icon name="AlertTriangle" size={16} color={theme.colors.statusWarning} />
                <Text
                  style={{
                    flex: 1,
                    color: theme.colors.foreground,
                    fontSize: 13,
                    fontWeight: "600",
                  }}
                >
                  {t("subprojectModal.confirmCreateTitle")}
                </Text>
              </View>

              <View
                style={{
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  borderRadius: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 6,
                }}
              >
                <Text selectable style={{ color: theme.colors.foreground, fontSize: 12 }}>
                  {pendingCreatePath}
                </Text>
              </View>

              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {t("subprojectModal.confirmCreateHint")}
              </Text>

              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("subprojectModal.a11yCancelCreate")}
                  disabled={registerMutation.isPending}
                  onPress={() => setPendingCreatePath(null)}
                  style={{
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 6,
                    opacity: registerMutation.isPending ? 0.55 : 1,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "500" }}>
                    {t("subprojectModal.confirmCreateCancel")}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("subprojectModal.a11yConfirmCreate")}
                  disabled={registerMutation.isPending}
                  onPress={() =>
                    registerMutation.mutate({
                      targetPath: pendingCreatePath,
                      createIfMissing: true,
                    })
                  }
                  style={{
                    backgroundColor: theme.colors.accent,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    borderRadius: 6,
                    opacity: registerMutation.isPending ? 0.55 : 1,
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.accentForeground,
                      fontSize: 12,
                      fontWeight: "600",
                    }}
                  >
                    {registerMutation.isPending
                      ? t("subprojectModal.adding")
                      : t("subprojectModal.confirmCreateSubmit")}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>

        {/* Section 2: Attach existing registered Paseo projects */}
        <View
          style={{
            gap: 8,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            paddingTop: 12,
          }}
        >
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: 14,
              fontWeight: "600",
            }}
          >
            {t("subprojectModal.existingHeading")}
          </Text>
          {attachableExistingProjects.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
              {t("subprojectModal.existingEmpty")}
            </Text>
          ) : (
            <View style={{ gap: 4 }}>
              {attachableExistingProjects.map((project) => (
                <Pressable
                  key={project.ref.key}
                  accessibilityRole="button"
                  accessibilityLabel={t("subprojectModal.a11yAttachProject", {
                    name: project.displayName,
                  })}
                  disabled={isBusy}
                  onPress={async () => {
                    await onAttachProjectId(project.ref.id, parentProject.ref.id);
                    toast.show(
                      t("subprojectModal.toastMovedUnder", {
                        child: project.displayName,
                        parent: parentProject.displayName,
                      }),
                      { variant: "success" },
                    );
                    handleClose(false);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    opacity: isBusy ? 0.55 : 1,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                    <Icon
                      name={project.kind === "git" ? "FolderGit2" : "Folder"}
                      size={16}
                      color={
                        project.kind === "git" ? theme.colors.accent : theme.colors.foregroundMuted
                      }
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        numberOfLines={1}
                        style={{ color: theme.colors.foreground, fontSize: 13 }}
                      >
                        {project.displayName}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}
                      >
                        {project.rootPath}
                      </Text>
                    </View>
                  </View>
                  <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "500" }}>
                    {t("subprojectModal.statusAttach")}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </View>
      </Modal.Content>
    </Modal>
  );
}
