import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import {
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { assignProjectRpc, deleteRuleRpc, resolvePreviewRpc } from "../shared/rpc.js";
import type { ProfileDto, ResolvePreview, RoutingRuleDto } from "../shared/types.js";
import { AUTO_VALUE, errorMessage, formatResolutionDetail, formatResolutionSource, formatRuleKind } from "./helpers.js";
import type { HostProps } from "./host.js";
import { Badge, Button, CardRow, ColorDot, ErrorText, HeaderActions, Muted, type PluginTheme, sizes } from "./parts.js";
import { type RuleModalTarget, RuleModal } from "./rule-modal.js";
import { SuggestedRules } from "./suggested-rules.js";
import {
  useAccountProfilesState,
  useProfileMutation,
  useProjects,
  useStateInvalidationSubscription,
} from "./state.js";

const NO_PROJECT = "__no_project__";
const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

export function RoutingSettingsScreen({ theme, layout, pluginHost }: PluginSurfaceProps & HostProps) {
  const state = useAccountProfilesState();
  useStateInvalidationSubscription(pluginHost);
  const projects = useProjects();
  const assignProject = useProfileMutation(assignProjectRpc);
  const deleteRule = useProfileMutation(deleteRuleRpc);
  const resolvePreview = useRpc(resolvePreviewRpc);
  const toast = useToast();
  const [ruleModal, setRuleModal] = useState<RuleModalTarget | null>(null);
  const [previewProject, setPreviewProject] = useState(NO_PROJECT);
  const [previewFolder, setPreviewFolder] = useState("");
  const [preview, setPreview] = useState<ResolvePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const nextKey = useRef(1);

  if (state.isPending) return <Loading />;
  if (state.error !== null && state.data === undefined) {
    return (
      <SettingsCard>
        <CardRow>
          <ErrorText message={errorMessage(state.error, "Could not load routing settings.")} theme={theme} />
        </CardRow>
      </SettingsCard>
    );
  }

  const profiles = state.data?.profiles ?? [];
  const rules = state.data?.routingRules ?? [];
  const assignments = state.data?.projectAssignments ?? {};
  const projectList = projects.data?.projects ?? [];

  const assign = (projectId: string, value: string) => {
    assignProject.mutate(
      { projectId, profileId: value === AUTO_VALUE ? null : value },
      { onError: (cause) => toast.error(errorMessage(cause, "Could not save project assignment.")) },
    );
  };

  const removeRule = (rule: RoutingRuleDto) => {
    deleteRule.mutate(
      { id: rule.id },
      { onError: (cause) => toast.error(errorMessage(cause, "Could not delete routing rule.")) },
    );
  };

  const testRouting = async () => {
    setPreviewError(null);
    const folder = previewFolder.trim();
    const input =
      previewProject !== NO_PROJECT
        ? { projectId: previewProject }
        : folder !== ""
          ? { cwd: folder }
          : null;
    if (input === null) {
      setPreviewError("Select a project or enter a folder path.");
      setPreview(null);
      return;
    }
    setPreviewBusy(true);
    try {
      const result = await resolvePreview(input);
      setPreview(result.resolved);
    } catch (cause) {
      setPreview(null);
      setPreviewError(errorMessage(cause, "Could not run routing check."));
    } finally {
      setPreviewBusy(false);
    }
  };

  return (
    <View style={{ gap: layout.compact ? 16 : 20 }}>
      <SuggestedRules theme={theme} />

      <SettingsSection
        title="Project assignments"
        info="Pick a project's profile, or leave it on Auto to use routing rules."
      >
        <SettingsCard>
          {projects.isPending ? (
            <CardRow>
              <Muted theme={theme}>Loading projects…</Muted>
            </CardRow>
          ) : projects.error ? (
            <CardRow>
              <ErrorText message={errorMessage(projects.error, "Could not load projects.")} theme={theme} />
            </CardRow>
          ) : projectList.length === 0 ? (
            <CardRow>
              <Muted theme={theme}>No projects yet.</Muted>
            </CardRow>
          ) : (
            projectList.map((project) => (
              <SettingsSelect
                key={project.projectId}
                label={project.projectDisplayName}
                hint={project.projectRootPath}
                value={assignments[project.projectId] ?? AUTO_VALUE}
                options={[
                  { label: "Auto", value: AUTO_VALUE },
                  ...profiles.map((profile) => ({ label: profile.name, value: profile.id })),
                ]}
                onValueChange={(value) => assign(project.projectId, value)}
              />
            ))
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Routing rules"
        info="Pick a profile by folder or Git remote. Lower priority numbers are checked first."
        trailing={
          <HeaderActions>
            <Button
              label="Add rule"
              icon="Plus"
              size="sm"
              variant="primary"
              theme={theme}
              disabled={profiles.length === 0}
              onPress={() => setRuleModal({ rule: null, key: nextKey.current++ })}
            />
          </HeaderActions>
        }
      >
        <SettingsCard>
          {rules.length === 0 ? (
            <CardRow>
              <Muted theme={theme}>No routing rules yet.</Muted>
            </CardRow>
          ) : (
            rules.map((rule) => (
              <RuleRow
                key={rule.id}
                rule={rule}
                profile={profiles.find((candidate) => candidate.id === rule.profileId) ?? null}
                theme={theme}
                compact={layout.compact}
                onEdit={() => setRuleModal({ rule, key: nextKey.current++ })}
                onDelete={() => removeRule(rule)}
              />
            ))
          )}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection
        title="Test routing"
        info="Check which profile a new chat would use."
      >
        <SettingsCard>
          <SettingsSelect
            label="Project"
            value={previewProject}
            options={[
              { label: "None (use folder below)", value: NO_PROJECT },
              ...projectList.map((project) => ({ label: project.projectDisplayName, value: project.projectId })),
            ]}
            onValueChange={setPreviewProject}
          />
          <SettingsInput
            label="Folder path"
            placeholder="~/DevProjects/Work"
            onChangeText={setPreviewFolder}
          />
          <SettingsAction
            label="Profile"
            actionLabel={previewBusy ? "Checking…" : "Check"}
            disabled={previewBusy}
            onPress={testRouting}
          />
          {previewError === null ? null : (
            <CardRow>
              <ErrorText message={previewError} theme={theme} />
            </CardRow>
          )}
          {preview === null ? null : <PreviewResult preview={preview} theme={theme} />}
        </SettingsCard>
      </SettingsSection>

      <RuleModal target={ruleModal} profiles={profiles} theme={theme} onClose={() => setRuleModal(null)} />
    </View>
  );
}

function RuleRow({
  rule,
  profile,
  theme,
  compact,
  onEdit,
  onDelete,
}: {
  rule: RoutingRuleDto;
  profile: ProfileDto | null;
  theme: PluginTheme;
  compact: boolean;
  onEdit(): void;
  onDelete(): void;
}) {
  const sz = sizes(theme);
  return (
    <CardRow vertical={12} gap={8}>
      <View
        style={{
          flexDirection: compact ? "column" : "row",
          alignItems: compact ? "stretch" : "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <View style={{ flex: compact ? undefined : 1, minWidth: 0, gap: 6 }}>
          <Text selectable style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500", fontFamily: MONO }}>
            {rule.pattern}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Badge label={formatRuleKind(rule.kind)} theme={theme} />
            {profile === null ? (
              <Badge label={`Missing profile (${rule.profileId})`} theme={theme} tone="danger" />
            ) : (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <ColorDot color={profile.color} theme={theme} size={8} />
                <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
                  {profile.name}
                </Text>
              </View>
            )}
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>{`Priority ${rule.priority}`}</Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <Button label="Edit" size="sm" theme={theme} onPress={onEdit} />
          <Button label="Delete" size="sm" variant="subtle" theme={theme} onPress={onDelete} />
        </View>
      </View>
    </CardRow>
  );
}

function PreviewResult({ preview, theme }: { preview: ResolvePreview; theme: PluginTheme }) {
  const sz = sizes(theme);
  return (
    <CardRow vertical={12} gap={6}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <ColorDot color={preview.profileColor} theme={theme} size={10} />
        <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}>
          {preview.profileName}
        </Text>
        <Badge label={formatResolutionSource(preview.source)} theme={theme} tone="success" />
      </View>
      <Muted theme={theme}>
        {formatResolutionDetail({ source: preview.source, matchedPattern: preview.matchedPattern })}
      </Muted>
    </CardRow>
  );
}
