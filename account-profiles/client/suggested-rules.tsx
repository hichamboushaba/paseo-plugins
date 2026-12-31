import { SettingsCard, SettingsSection, useToast } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { createRuleRpc, updateSettingsRpc } from "../shared/rpc.js";
import { suggestRules, type RuleSuggestion } from "../shared/suggestions.js";
import type { ProfileDto } from "../shared/types.js";
import { errorMessage } from "./helpers.js";
import { Button, CardRow, Muted, type PluginTheme, sizes } from "./parts.js";
import { useAccountProfilesState, useProfileMutation, useProjects } from "./state.js";

/** Folder rules the plugin suggests from the projects already sorted. Renders nothing when there are none. */
export function SuggestedRules({ theme }: { theme: PluginTheme }) {
  const state = useAccountProfilesState();
  const projects = useProjects();
  const createRule = useProfileMutation(createRuleRpc);
  const updateSettings = useProfileMutation(updateSettingsRpc);
  const toast = useToast();

  const data = state.data;
  const host = data?.host ?? null;
  if (data === undefined || host === null || projects.data === undefined) return null;

  const suggestions = suggestRules({
    projects: projects.data.projects,
    profiles: data.profiles,
    assignments: data.projectAssignments,
    rules: data.routingRules,
    homeDir: host.homeDir,
    caseInsensitive: host.platform === "darwin",
    dismissed: data.settings.dismissedSuggestions,
  });
  if (suggestions.length === 0) return null;

  const defaultProfile = data.profiles.find((profile) => profile.isDefault) ?? null;
  const dismiss = (suggestion: RuleSuggestion) => {
    updateSettings.mutate(
      { dismissSuggestion: `${suggestion.pattern}=>${suggestion.profileId}` },
      { onError: (cause) => toast.error(errorMessage(cause, "Could not dismiss the suggestion.")) },
    );
  };
  const add = (suggestion: RuleSuggestion) => {
    createRule.mutate(
      {
        kind: "path_prefix",
        pattern: suggestion.pattern,
        profileId: suggestion.profileId,
        priority: suggestion.priority,
      },
      { onError: (cause) => toast.error(errorMessage(cause, "Could not add the rule.")) },
    );
  };

  return (
    <SettingsSection title="Suggested rules" info="Based on your folder names and project assignments.">
      <SettingsCard>
        {suggestions.map((suggestion) => (
          <SuggestionRow
            key={`${suggestion.pattern}=>${suggestion.profileId}`}
            suggestion={suggestion}
            profile={data.profiles.find((profile) => profile.id === suggestion.profileId) ?? null}
            defaultProfile={defaultProfile}
            theme={theme}
            onAdd={() => add(suggestion)}
            onDismiss={() => dismiss(suggestion)}
          />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}

function SuggestionRow({
  suggestion,
  profile,
  defaultProfile,
  theme,
  onAdd,
  onDismiss,
}: {
  suggestion: RuleSuggestion;
  profile: ProfileDto | null;
  defaultProfile: ProfileDto | null;
  theme: PluginTheme;
  onAdd(): void;
  onDismiss(): void;
}) {
  const sz = sizes(theme);
  const defaultName = defaultProfile?.name ?? "the default profile";
  const count = suggestion.projectCount;
  const hint = count === 1 ? `1 project uses ${defaultName} now.` : `${count} projects use ${defaultName} now.`;
  return (
    <CardRow vertical={12} gap={8}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <View style={{ flexShrink: 1, gap: 4 }}>
          <Text selectable style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
            {`${suggestion.pattern} → ${profile?.name ?? suggestion.profileId}`}
          </Text>
          <Muted theme={theme}>{hint}</Muted>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <Button label="Add rule" size="sm" variant="secondary" theme={theme} onPress={onAdd} />
          <Button label="Dismiss" size="sm" variant="subtle" theme={theme} onPress={onDismiss} />
        </View>
      </View>
    </CardRow>
  );
}
