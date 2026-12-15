import { type PluginSurfaceProps, useSettings, useTranslation } from "@getpaseo/plugin/client";
import {
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import {
  DEFAULT_TREE_UI_STATE,
  type FontScalePreset,
  treeConfigSettings,
  treeUiStateSettings,
} from "../shared/settings";
import { messages } from "./i18n";

export function ProjectTreeSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const settings = useSettings(treeConfigSettings);
  const uiSettings = useSettings(treeUiStateSettings);
  const toast = useToast();

  const fontScaleOptions: ReadonlyArray<{ label: string; value: FontScalePreset }> = [
    { label: t("settings.fontCompact"), value: "compact" },
    { label: t("settings.fontDefault"), value: "default" },
    { label: t("settings.fontComfortable"), value: "comfortable" },
    { label: t("settings.fontLarge"), value: "large" },
  ];

  if (settings.status === "loading") {
    return (
      <View style={{ flex: 1, padding: layout.compact ? 16 : 24 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13 }}>
          {t("settings.loading")}
        </Text>
      </View>
    );
  }

  if (settings.status === "error" || settings.status === "invalid") {
    return (
      <View style={{ flex: 1, padding: layout.compact ? 16 : 24, gap: 12 }}>
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>
          {t("settings.readError", { error: settings.error })}
        </Text>
        <SettingsCard>
          <SettingsAction
            label={t("settings.resetLabel")}
            hint={t("settings.resetHint")}
            actionLabel={t("settings.resetAction")}
            onPress={() => {
              void settings.reset();
            }}
          />
        </SettingsCard>
      </View>
    );
  }

  const { values, revision, saving } = settings;
  const manualEntries = Object.entries(values.parentByProjectId).filter(
    ([, parentId]) => parentId !== null,
  );

  const currentFontScale: FontScalePreset =
    uiSettings.status === "ready" ? uiSettings.values.fontScale : DEFAULT_TREE_UI_STATE.fontScale;

  const currentShowBackground =
    uiSettings.status === "ready"
      ? uiSettings.values.showBackgroundProjects
      : DEFAULT_TREE_UI_STATE.showBackgroundProjects;

  const updateValues = async (patch: Partial<typeof values>) => {
    const ok = await settings.save({ ...values, ...patch }, revision);
    if (!ok) {
      toast.error(t("settings.saveFailed"));
    }
  };

  const updateFontScale = async (nextScale: FontScalePreset) => {
    if (uiSettings.status !== "ready") return;
    const ok = await uiSettings.save(
      { ...uiSettings.values, fontScale: nextScale },
      uiSettings.revision,
    );
    if (!ok) {
      toast.error(t("settings.saveDisplayFailed"));
    }
  };

  const updateShowBackground = async (next: boolean) => {
    if (uiSettings.status !== "ready") return;
    const ok = await uiSettings.save(
      { ...uiSettings.values, showBackgroundProjects: next },
      uiSettings.revision,
    );
    if (!ok) {
      toast.error(t("settings.saveDisplayFailed"));
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 16 : 24, gap: 20 }}
    >
      <SettingsSection title={t("settings.sectionDisplay")}>
        <SettingsCard>
          <SettingsSelect
            label={t("settings.fontScaleLabel")}
            hint={t("settings.fontScaleHint")}
            value={currentFontScale}
            options={fontScaleOptions}
            disabled={uiSettings.status !== "ready" || uiSettings.saving}
            onValueChange={(next) => {
              void updateFontScale(next);
            }}
          />
          <SettingsSwitch
            label={t("settings.showBackgroundProjectsLabel")}
            hint={t("settings.showBackgroundProjectsHint")}
            value={currentShowBackground}
            disabled={uiSettings.status !== "ready" || uiSettings.saving}
            onValueChange={(next) => {
              void updateShowBackground(next);
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.sectionBehavior")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.autoNestLabel")}
            hint={t("settings.autoNestHint")}
            value={values.autoNestByPath}
            disabled={saving}
            onValueChange={(next) => {
              void updateValues({ autoNestByPath: next });
            }}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settings.sectionManual")}>
        <SettingsCard>
          <SettingsRow
            label={t("settings.manualRelationsLabel")}
            hint={
              manualEntries.length === 0
                ? t("settings.manualRelationsEmpty")
                : t("settings.manualRelationsCount", { count: manualEntries.length })
            }
          />
          <SettingsRow
            label={t("settings.groupsLabel")}
            hint={
              values.groups.length === 0
                ? t("settings.groupsEmpty")
                : t("settings.groupsCount", {
                    count: values.groups.length,
                    names: values.groups.map((g) => g.name).join(", "),
                  })
            }
          />
          {manualEntries.length > 0 ? (
            <SettingsAction
              label={t("settings.clearManualLabel")}
              hint={t("settings.clearManualHint")}
              actionLabel={t("settings.clearAction")}
              disabled={saving}
              onPress={() => {
                void updateValues({ parentByProjectId: {} }).then(() => {
                  toast.show(t("settings.toastClearedManual"), { variant: "info" });
                });
              }}
            />
          ) : null}
          {values.groups.length > 0 ? (
            <SettingsAction
              label={t("settings.clearGroupsLabel")}
              hint={t("settings.clearGroupsHint")}
              actionLabel={t("settings.clearAction")}
              disabled={saving}
              onPress={() => {
                void updateValues({ groups: [], groupByProjectId: {} }).then(() => {
                  toast.show(t("settings.toastClearedGroups"), { variant: "info" });
                });
              }}
            />
          ) : null}
        </SettingsCard>
      </SettingsSection>
    </ScrollView>
  );
}
