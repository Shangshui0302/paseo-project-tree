import type { PluginProjectSnapshot, PluginTheme } from "@getpaseo/plugin";
import { useRpc, useTranslation } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { listSubdirectoriesRpc, registerProjectRpc } from "../shared/rpc";
import { messages } from "./i18n";
import { normalizeDisplayPath, wouldCreateCycle } from "./tree";

export interface ManageSubprojectModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  parentProject: PluginProjectSnapshot | null;
  allProjects: readonly PluginProjectSnapshot[];
  parentKeyByKey: Map<string, string | null>;
  autoScanSubdirs: boolean;
  theme: PluginTheme;
  onAttachProjectId: (childProjectId: string, parentProjectId: string) => Promise<void>;
}

export function ManageSubprojectModal({
  open,
  onOpenChange,
  parentProject,
  allProjects,
  parentKeyByKey,
  autoScanSubdirs,
  theme,
  onAttachProjectId,
}: ManageSubprojectModalProps) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const listSubdirs = useRpc(listSubdirectoriesRpc);
  const registerProject = useRpc(registerProjectRpc);

  const [manualPath, setManualPath] = useState("");
  const [createIfMissing, setCreateIfMissing] = useState(false);
  const [scanRequested, setScanRequested] = useState(false);

  const shouldScan = Boolean(open && parentProject && (autoScanSubdirs || scanRequested));

  const subdirsQuery = useQuery({
    queryKey: ["project-tree", "subdirs", parentProject?.rootPath],
    queryFn: () => listSubdirs({ parentPath: parentProject!.rootPath }),
    enabled: shouldScan,
  });

  const registeredByNormPath = useMemo(() => {
    const map = new Map<string, PluginProjectSnapshot>();
    if (!parentProject) return map;
    for (const p of allProjects) {
      if (p.hostId === parentProject.hostId) {
        map.set(normalizeDisplayPath(p.rootPath), p);
      }
    }
    return map;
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
      setManualPath("");
      onOpenChange(false);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setScanRequested(false);
      setManualPath("");
      setCreateIfMissing(false);
    }
    onOpenChange(nextOpen);
  };

  if (!parentProject) return null;

  return (
    <Modal
      title={t("subprojectModal.title", { name: parentProject.displayName })}
      icon={<Icon name="FolderPlus" size={16} color={theme.colors.foreground} />}
      open={open}
      onOpenChange={handleClose}
    >
      <Modal.Content>
        {/* Section 1: Add by directory path */}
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
            onChangeText={setManualPath}
            placeholder={t("subprojectModal.pathPlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            style={{
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
              color: theme.colors.foreground,
              borderRadius: 6,
              paddingHorizontal: 10,
              paddingVertical: 8,
              fontSize: 13,
            }}
          />

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: createIfMissing }}
              accessibilityLabel={t("subprojectModal.createIfMissing")}
              onPress={() => setCreateIfMissing((v) => !v)}
              style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 }}
            >
              <Icon
                name={createIfMissing ? "CheckSquare" : "Square"}
                size={16}
                color={createIfMissing ? theme.colors.accent : theme.colors.foregroundMuted}
              />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
                {t("subprojectModal.createIfMissing")}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("subprojectModal.a11yRegister")}
              disabled={!manualPath.trim() || registerMutation.isPending}
              onPress={() =>
                registerMutation.mutate({
                  targetPath: manualPath.trim(),
                  createIfMissing,
                })
              }
              style={{
                backgroundColor:
                  !manualPath.trim() || registerMutation.isPending
                    ? theme.colors.surface2
                    : theme.colors.accent,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderRadius: 6,
              }}
            >
              <Text
                style={{
                  color:
                    !manualPath.trim() || registerMutation.isPending
                      ? theme.colors.foregroundMuted
                      : theme.colors.accentForeground,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {registerMutation.isPending
                  ? t("subprojectModal.adding")
                  : t("subprojectModal.add")}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Section 2: Optional subdirectory scan */}
        <View
          style={{
            gap: 8,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            paddingTop: 12,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: 14,
                fontWeight: "600",
              }}
            >
              {t("subprojectModal.scanHeading")}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("subprojectModal.scan")}
              onPress={() => {
                if (shouldScan) {
                  void subdirsQuery.refetch();
                } else {
                  setScanRequested(true);
                }
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Icon name="FolderSearch" size={15} color={theme.colors.foreground} />
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
                {shouldScan ? t("subprojectModal.rescan") : t("subprojectModal.scan")}
              </Text>
            </Pressable>
          </View>

          {!shouldScan ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              {t("subprojectModal.scanIdleHint")}
            </Text>
          ) : subdirsQuery.isPending ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
              {t("subprojectModal.scanning")}
            </Text>
          ) : subdirsQuery.isError ? (
            <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>
              {t("subprojectModal.scanFailed", {
                error:
                  subdirsQuery.error instanceof Error
                    ? subdirsQuery.error.message
                    : t("subprojectModal.unknownError"),
              })}
            </Text>
          ) : subdirsQuery.data.entries.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
              {t("subprojectModal.scanEmpty")}
            </Text>
          ) : (
            <View style={{ gap: 4 }}>
              {subdirsQuery.data.entries.map((entry) => {
                const existing = registeredByNormPath.get(normalizeDisplayPath(entry.path));
                const alreadyChild =
                  existing && parentKeyByKey.get(existing.ref.key) === parentProject.ref.key;

                return (
                  <Pressable
                    key={entry.path}
                    accessibilityRole="button"
                    accessibilityLabel={t("subprojectModal.a11yAddSubdir", { name: entry.name })}
                    disabled={Boolean(alreadyChild) || registerMutation.isPending}
                    onPress={async () => {
                      if (existing) {
                        await onAttachProjectId(existing.ref.id, parentProject.ref.id);
                        toast.show(
                          t("subprojectModal.toastAttached", { name: existing.displayName }),
                          { variant: "success" },
                        );
                        handleClose(false);
                      } else {
                        registerMutation.mutate({
                          targetPath: entry.path,
                          createIfMissing: false,
                        });
                      }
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
                      opacity: alreadyChild ? 0.55 : 1,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                      <Icon
                        name={entry.isGitRepo ? "FolderGit2" : "Folder"}
                        size={16}
                        color={entry.isGitRepo ? theme.colors.accent : theme.colors.foregroundMuted}
                      />
                      <View style={{ flex: 1 }}>
                        <Text
                          numberOfLines={1}
                          style={{ color: theme.colors.foreground, fontSize: 13 }}
                        >
                          {entry.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}
                        >
                          {entry.isGitRepo
                            ? t("subprojectModal.kindGit")
                            : t("subprojectModal.kindDir")}
                        </Text>
                      </View>
                    </View>
                    <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "500" }}>
                      {alreadyChild
                        ? t("subprojectModal.statusAlreadyChild")
                        : existing
                          ? t("subprojectModal.statusAttach")
                          : t("subprojectModal.statusRegisterAndAdd")}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Section 3: Attach existing registered Paseo projects */}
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
