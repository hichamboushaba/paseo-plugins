import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  ExternalLink,
  Icon,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  type SettingsInputHandle,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { DEFAULT_TEMPLATES, PROMPT_PLACEHOLDERS, resolveTemplate } from "../shared/prompts.js";
import {
  emptyRepoConfig,
  type Isolation,
  type IssueDeskSettings,
  parseCsvList,
  type RepoConfig,
  upsertRepoConfig,
} from "../shared/settings.js";
import type { HostProject, LaunchAction } from "../shared/types.js";
import {
  type IssueDeskSettingsHandle,
  ROOT_KEY,
  useAgentProfiles,
  useClearApiKey,
  useConnectionStatus,
  useEnableGhCli,
  useHostProjects,
  useIssueDeskSettings,
  useSaveApiKey,
} from "./data.js";
import { type AgentProfile, errorMessage, type Tone } from "./helpers.js";
import { HostProjectIcon } from "./project-icon.js";
import {
  Badge,
  Button,
  ErrorBanner,
  Field,
  FieldLabel,
  InlineLoading,
  LayoutProvider,
  MONO,
  Muted,
  type PluginTheme,
  sizes,
} from "./ui.js";

const NO_PROFILE = "";

function SettingsPage({
  theme,
  compact,
  settings,
  children,
}: {
  theme: PluginTheme;
  compact: boolean;
  settings: IssueDeskSettingsHandle;
  children: ReactNode;
}) {
  return (
    <LayoutProvider compact={compact}>
      {/* Each SettingsSection brings its own space below. */}
      <View>
        {settings.error ? (
          <View style={{ marginBottom: 16 }}>
            <ErrorBanner theme={theme} message={`Could not read the saved settings: ${settings.error}`} />
          </View>
        ) : null}
        {children}
        {settings.saveError ? <ErrorBanner theme={theme} message={`Could not save: ${settings.saveError}`} /> : null}
      </View>
    </LayoutProvider>
  );
}

/** `SettingsRow` puts its content beside the label. Long editors need the card's full width. */
function CardBlock({ children }: { children: ReactNode }) {
  return <View style={{ gap: 12, paddingHorizontal: 16, paddingVertical: 14 }}>{children}</View>;
}

/** `SettingsCard` draws lines between its direct children only. */
function Divided({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  return <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border }}>{children}</View>;
}

function BlockTitle({ theme, title, hint }: { theme: PluginTheme; title: string; hint?: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).base, fontWeight: "500" }}>{title}</Text>
      {hint ? <Muted theme={theme}>{hint}</Muted> : null}
    </View>
  );
}

function profileOptions(profiles: readonly AgentProfile[], emptyLabel: string, current: string | null) {
  const options = [
    { value: NO_PROFILE, label: emptyLabel },
    ...profiles.map((profile) => ({ value: profile.id, label: profile.name })),
  ];
  if (current && !profiles.some((profile) => profile.id === current)) {
    options.push({ value: current, label: "Profile not found" });
  }
  return options;
}

// Connection

function LinearConnectionSection({ theme }: { theme: PluginTheme }) {
  const toast = useToast();
  const status = useConnectionStatus();
  const save = useSaveApiKey();
  const clear = useClearApiKey();
  const input = useRef<SettingsInputHandle>(null);
  const [draft, setDraft] = useState("");
  const connection = status.data?.linear;

  const statusTone: Tone = connection?.connected ? "success" : status.isError ? "danger" : "muted";
  const statusText = !connection
    ? status.isError
      ? "Unavailable"
      : "Checking"
    : !connection.connected
      ? "Not connected"
      : connection.viewerName
        ? `Connected as ${connection.viewerName}`
        : "Connected";
  const sourceText = {
    saved: "Uses the API key saved here",
    environment: "Uses the LINEAR_API_KEY environment variable of the Paseo daemon",
    cli: "Uses CLI authentication",
    none: "Add an API key to connect",
  }[connection?.source ?? "none"];

  return (
    <SettingsSection
      title="Linear"
      trailing={<ExternalLink href="https://linear.app/settings/account/security">Create an API key</ExternalLink>}
    >
      <SettingsCard>
        <SettingsRow
          label="Status"
          hint={connection ? [sourceText, connection.keyHint].filter(Boolean).join(": ") : undefined}
          error={status.isError ? errorMessage(status.error) : null}
        >
          <Badge theme={theme} label={statusText} tone={statusTone} />
        </SettingsRow>
        <SettingsInput
          ref={input}
          label="API key"
          hint="A personal API key. It is stored on this Paseo host and is not shown again."
          placeholder="lin_api_…"
          secureTextEntry
          onChangeText={setDraft}
          error={save.isError ? errorMessage(save.error) : null}
          disabled={save.isPending}
        />
        <SettingsAction
          label="Save the API key above"
          hint="Linear checks the key first."
          actionLabel={save.isPending ? "Saving" : "Save"}
          disabled={save.isPending || draft.trim() === ""}
          onPress={() =>
            save.mutate(
              { provider: "linear", apiKey: draft },
              {
                onSuccess: () => {
                  setDraft("");
                  input.current?.replaceText("");
                  toast.show("Connected to Linear.", { variant: "success" });
                },
              },
            )
          }
        />
        {connection?.source === "saved" ? (
          <SettingsAction
            label="Disconnect"
            hint="Deletes the saved Linear API key from this host."
            actionLabel="Disconnect"
            error={clear.isError ? errorMessage(clear.error) : null}
            disabled={clear.isPending}
            onPress={() =>
              clear.mutate("linear", { onSuccess: () => toast.show("Deleted the saved Linear API key.") })
            }
          />
        ) : null}
      </SettingsCard>
    </SettingsSection>
  );
}

function GitHubConnectionSection({
  theme,
  settings,
}: {
  theme: PluginTheme;
  settings: IssueDeskSettingsHandle;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const status = useConnectionStatus();
  const save = useSaveApiKey();
  const enableGh = useEnableGhCli();
  const clear = useClearApiKey();
  const input = useRef<SettingsInputHandle>(null);
  const [draft, setDraft] = useState("");
  const [extraReposDraft, setExtraReposDraft] = useState<string | null>(null);
  const connection = status.data?.github;

  const cliFailed = connection?.source === "cli" && !connection.connected;
  const statusTone: Tone = connection?.connected ? "success" : status.isError || cliFailed ? "danger" : "muted";

  const savedExtraRepos = settings.values.github.extraRepos.join(", ");
  const extraReposText = extraReposDraft ?? savedExtraRepos;
  const extraReposDirty = extraReposText.trim() !== savedExtraRepos.trim();

  const statusText = !connection
    ? status.isError
      ? "Unavailable"
      : "Checking"
    : !connection.connected
      ? cliFailed
        ? "GitHub CLI login failed"
        : "Not connected"
      : connection.viewerName
        ? `Connected as @${connection.viewerName}`
        : "Connected";
  const sourceText = {
    saved: "Uses the personal access token saved here",
    environment: "Uses GH_TOKEN or GITHUB_TOKEN from the Paseo daemon",
    cli: "Uses the GitHub CLI login of this host",
    none: connection?.cliAvailable ? "GitHub CLI is installed on this host" : "Add a token or enable GitHub CLI",
  }[connection?.source ?? "none"];

  const saveExtraRepos = async () => {
    const parsed = parseCsvList(extraReposText);
    const ok = await settings.update((current) => ({
      ...current,
      github: { ...current.github, extraRepos: parsed },
    }));
    if (!ok) {
      toast.error("Could not save extra GitHub repositories.");
      return;
    }
    setExtraReposDraft(null);
    void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "github"] });
    toast.show("Saved GitHub repositories.", { variant: "success" });
  };

  return (
    <>
      <SettingsSection
        title="GitHub"
        trailing={<ExternalLink href="https://github.com/settings/tokens">Create a token</ExternalLink>}
      >
        <SettingsCard>
          <SettingsRow
            label="Status"
            hint={connection ? [sourceText, connection.keyHint].filter(Boolean).join(": ") : undefined}
            error={status.isError ? errorMessage(status.error) : (connection?.error ?? null)}
          >
            <Badge theme={theme} label={statusText} tone={statusTone} />
          </SettingsRow>
          {!connection?.connected && connection?.source !== "cli" && connection?.cliAvailable ? (
            <SettingsAction
              label="Use GitHub CLI login"
              hint="Connects with the account you are signed in to on this host. There is no token to paste."
              actionLabel={enableGh.isPending ? "Connecting" : "Connect"}
              error={enableGh.isError ? errorMessage(enableGh.error) : null}
              disabled={enableGh.isPending}
              onPress={() =>
                enableGh.mutate(undefined, {
                  onSuccess: () => toast.show("Connected to GitHub via gh CLI.", { variant: "success" }),
                })
              }
            />
          ) : null}
          <SettingsInput
            ref={input}
            label="Personal access token"
            hint="Stored on this Paseo host. A classic token with the repo scope covers several organizations. A fine-grained token covers one owner."
            placeholder="ghp_… or github_pat_…"
            secureTextEntry
            onChangeText={setDraft}
            error={save.isError ? errorMessage(save.error) : null}
            disabled={save.isPending}
          />
          <SettingsAction
            label="Save the token above"
            hint="GitHub checks the token first."
            actionLabel={save.isPending ? "Saving" : "Save"}
            disabled={save.isPending || draft.trim() === ""}
            onPress={() =>
              save.mutate(
                { provider: "github", apiKey: draft },
                {
                  onSuccess: () => {
                    setDraft("");
                    input.current?.replaceText("");
                    toast.show("Connected to GitHub.", { variant: "success" });
                  },
                },
              )
            }
          />
          {connection?.source === "saved" || connection?.source === "cli" ? (
            <SettingsAction
              label="Disconnect"
              hint={
                connection.source === "cli"
                  ? "Stops using the host's GitHub CLI login."
                  : "Deletes the saved GitHub token from this host."
              }
              actionLabel="Disconnect"
              error={clear.isError ? errorMessage(clear.error) : null}
              disabled={clear.isPending}
              onPress={() => clear.mutate("github", { onSuccess: () => toast.show("Disconnected GitHub.") })}
            />
          ) : null}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Extra GitHub repositories">
        <SettingsCard>
          <CardBlock>
            <Muted theme={theme}>
              Paseo projects with a GitHub remote are found automatically. Add other `owner/repo` trackers here, separated by commas.
            </Muted>
            <Field
              theme={theme}
              value={extraReposText}
              onChangeText={setExtraReposDraft}
              placeholder="owner/repo, org/tracker"
              accessibilityLabel="Extra GitHub repositories"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button
                theme={theme}
                variant="primary"
                label="Save repositories"
                disabled={!extraReposDirty || !settings.canSave}
                onPress={() => void saveExtraRepos()}
              />
              <Button
                theme={theme}
                variant="subtle"
                label="Discard"
                disabled={!extraReposDirty}
                onPress={() => setExtraReposDraft(null)}
              />
            </View>
          </CardBlock>
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

const ISOLATION_OPTIONS: readonly { value: Isolation; label: string }[] = [
  { value: "worktree", label: "New worktree" },
  { value: "workspace", label: "Project folder" },
];

export function ConnectionSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useIssueDeskSettings();
  const profiles = useAgentProfiles();
  const { defaults } = settings.values;
  const disabled = !settings.canSave;
  const change = (patch: Partial<IssueDeskSettings["defaults"]>) =>
    void settings.update((current) => ({ ...current, defaults: { ...current.defaults, ...patch } }));
  return (
    <SettingsPage theme={theme} compact={layout.compact} settings={settings}>
      <LinearConnectionSection theme={theme} />
      <GitHubConnectionSection theme={theme} settings={settings} />
      <SettingsSection title="Launch defaults">
        <SettingsCard>
          <SettingsSwitch
            label="Mark In Progress in Linear"
            hint="Moves Linear issues after an Implement agent has started. You can change it for each launch."
            value={defaults.markInProgress}
            onValueChange={(markInProgress) => change({ markInProgress })}
            disabled={disabled}
          />
          <SettingsSwitch
            label="Assign to me on GitHub"
            hint="Adds you as an assignee after a GitHub Implement agent has started when you have permission."
            value={defaults.assignOnLaunch}
            onValueChange={(assignOnLaunch) => change({ assignOnLaunch })}
            disabled={disabled}
          />
          <SettingsSwitch
            label="Include issue comments"
            hint="Adds the comments to the issue text that the agent receives."
            value={defaults.includeComments}
            onValueChange={(includeComments) => change({ includeComments })}
            disabled={disabled}
          />
          <SettingsSelect<Isolation>
            label="Where agents work"
            hint="Folders that are not Git repositories always use the project folder."
            value={defaults.isolation}
            options={ISOLATION_OPTIONS}
            onValueChange={(isolation) => change({ isolation })}
            disabled={disabled}
          />
          <SettingsSelect
            label="Agent profile"
            hint="Used until you launch with another profile. A repository can set its own."
            error={profiles.isError ? errorMessage(profiles.error) : null}
            value={defaults.profileId ?? NO_PROFILE}
            options={profileOptions(profiles.data ?? [], "First profile", profiles.isSuccess ? defaults.profileId : null)}
            onValueChange={(profileId) => change({ profileId: profileId || null })}
            disabled={disabled || !profiles.isSuccess}
          />
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  );
}

// Prompts

function TemplateSection({
  theme,
  title,
  action,
  settings,
}: {
  theme: PluginTheme;
  title: string;
  action: LaunchAction;
  settings: IssueDeskSettingsHandle;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const saved = resolveTemplate(settings.values, action);
  const text = draft ?? saved;
  const unsaved = text !== saved;
  const store = async (template: string, message: string) => {
    // An empty value means "use the built-in template", so later improvements to it still apply.
    const value = template.trim() === DEFAULT_TEMPLATES[action] ? "" : template;
    const ok = await settings.update((current) => ({
      ...current,
      templates: { ...current.templates, [action]: value },
    }));
    if (!ok) {
      toast.error("Could not save the template.");
      return;
    }
    setDraft(null);
    toast.show(message, { variant: "success" });
  };
  return (
    <SettingsSection
      title={title}
      trailing={
        <Badge
          theme={theme}
          label={unsaved ? "Unsaved" : saved === DEFAULT_TEMPLATES[action] ? "Built-in" : "Customized"}
          tone={unsaved ? "warning" : "muted"}
        />
      }
    >
      <SettingsCard>
        <CardBlock>
          <Field
            theme={theme}
            multiline
            value={text}
            onChangeText={setDraft}
            editable={!settings.loading}
            accessibilityLabel={title}
            autoCapitalize="none"
            style={{
              minHeight: 240,
              paddingVertical: 10,
              fontFamily: MONO,
              fontSize: sizes(theme).code,
              lineHeight: sizes(theme).code * 1.5,
            }}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button
              theme={theme}
              variant="primary"
              label="Save"
              disabled={!settings.canSave || !unsaved || text.trim() === ""}
              onPress={() => void store(text, "Template saved.")}
            />
            <Button
              theme={theme}
              variant="subtle"
              label="Reset to built-in"
              disabled={!settings.canSave || text === DEFAULT_TEMPLATES[action]}
              onPress={() => void store("", "Template reset.")}
            />
          </View>
        </CardBlock>
      </SettingsCard>
    </SettingsSection>
  );
}

export function PromptsSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useIssueDeskSettings();
  const sz = sizes(theme);
  return (
    <SettingsPage theme={theme} compact={layout.compact} settings={settings}>
      <TemplateSection theme={theme} title="Implement template" action="implement" settings={settings} />
      <TemplateSection theme={theme} title="Review template" action="review" settings={settings} />
      <SettingsSection title="Placeholders">
        <SettingsCard>
          <CardBlock>
            {PROMPT_PLACEHOLDERS.map(({ token, description }) => (
              <View
                key={token}
                style={{ flexDirection: layout.compact ? "column" : "row", gap: layout.compact ? 2 : 16 }}
              >
                <Text
                  selectable
                  style={{ width: 210, color: theme.colors.foreground, fontFamily: MONO, fontSize: sz.code }}
                >
                  {token}
                </Text>
                <Text style={{ flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: sz.sm }}>
                  {description}
                </Text>
              </View>
            ))}
          </CardBlock>
          <CardBlock>
            <Muted theme={theme}>
              The issue, the repository instructions and your extra notes are added at the end when the template leaves them out. GitHub Implement prompts also add a `Closes owner/repo#N` reminder.
            </Muted>
          </CardBlock>
        </SettingsCard>
      </SettingsSection>
    </SettingsPage>
  );
}

// Repositories

interface RepoDraft {
  instructions: string;
  teamKeys: string;
  linearProjects: string;
  labels: string;
  githubRepos: string;
  defaultBaseBranch: string;
  defaultProfileId: string | null;
}

function toDraft(config: RepoConfig): RepoDraft {
  return {
    instructions: config.instructions,
    teamKeys: config.teamKeys.join(", "),
    linearProjects: config.linearProjects.join(", "),
    labels: config.labels.join(", "),
    githubRepos: config.githubRepos.join(", "),
    defaultBaseBranch: config.defaultBaseBranch,
    defaultProfileId: config.defaultProfileId,
  };
}

/** Whether the edits change anything from the saved config. Reverting an edit makes this false again. */
function hasRepoChanges(config: RepoConfig, edits: Partial<RepoDraft>): boolean {
  const saved = toDraft(config);
  return JSON.stringify({ ...saved, ...edits }) !== JSON.stringify(saved);
}

function RepoField({
  theme,
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  theme: PluginTheme;
  label: string;
  hint: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 260, gap: 6 }}>
      <FieldLabel theme={theme}>{label}</FieldLabel>
      <Field
        theme={theme}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Muted theme={theme}>{hint}</Muted>
    </View>
  );
}

function RepoEditor({
  theme,
  project,
  config,
  dirty,
  edits,
  onEditsChange,
  settings,
  profiles,
}: {
  theme: PluginTheme;
  project: HostProject;
  config: RepoConfig;
  dirty: boolean;
  edits: Partial<RepoDraft>;
  onEditsChange: (edits: Partial<RepoDraft>) => void;
  settings: IssueDeskSettingsHandle;
  profiles: ReturnType<typeof useAgentProfiles>;
}) {
  const toast = useToast();
  const draft = { ...toDraft(config), ...edits };
  const edit = (patch: Partial<RepoDraft>) => onEditsChange({ ...edits, ...patch });

  const save = async () => {
    const next: RepoConfig = {
      projectId: project.id,
      displayName: project.name,
      rootPath: project.rootPath,
      instructions: draft.instructions.trim(),
      teamKeys: parseCsvList(draft.teamKeys),
      linearProjects: parseCsvList(draft.linearProjects),
      labels: parseCsvList(draft.labels),
      githubRepos: parseCsvList(draft.githubRepos),
      defaultBaseBranch: draft.defaultBaseBranch.trim(),
      defaultProfileId: draft.defaultProfileId,
    };
    const ok = await settings.update((current) => ({ ...current, repos: upsertRepoConfig(current.repos, next) }));
    if (!ok) {
      toast.error(`Could not save ${project.name}.`);
      return;
    }
    onEditsChange({});
    toast.show(`Saved ${project.name}.`, { variant: "success" });
  };

  return (
    <>
      <Divided theme={theme}>
        <CardBlock>
          <BlockTitle
            theme={theme}
            title="Instructions"
            hint="Added to every prompt for this repository, from Linear and from GitHub."
          />
          <Field
            theme={theme}
            multiline
            value={draft.instructions}
            onChangeText={(instructions) => edit({ instructions })}
            placeholder="Run the unit tests before you finish."
            accessibilityLabel="Repository instructions"
            style={{ minHeight: 120 }}
          />
        </CardBlock>
      </Divided>
      <Divided theme={theme}>
        <CardBlock>
          <BlockTitle
            theme={theme}
            title="Matching"
            hint="Issues that match one of these open with this repository selected. Separate several values with commas."
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>
            <RepoField
              theme={theme}
              label="GitHub repositories"
              hint="Other `owner/repo` trackers. This project's own remote already matches."
              placeholder="org/tracker"
              value={draft.githubRepos}
              onChange={(githubRepos) => edit({ githubRepos })}
            />
            <RepoField
              theme={theme}
              label="Linear team keys"
              hint="The letters before the issue number."
              placeholder="ENG, OPS"
              value={draft.teamKeys}
              onChange={(teamKeys) => edit({ teamKeys })}
            />
            <RepoField
              theme={theme}
              label="Linear projects"
              hint="Project names. They win over team keys."
              placeholder="Checkout redesign"
              value={draft.linearProjects}
              onChange={(linearProjects) => edit({ linearProjects })}
            />
            <RepoField
              theme={theme}
              label="Linear labels"
              hint="Label names. They win over projects and team keys."
              placeholder="android, mobile"
              value={draft.labels}
              onChange={(labels) => edit({ labels })}
            />
          </View>
        </CardBlock>
      </Divided>
      <Divided theme={theme}>
        <CardBlock>
          <BlockTitle theme={theme} title="Launch defaults" />
          <View style={{ flexDirection: "row" }}>
            <RepoField
              theme={theme}
              label="Base branch"
              hint="New branches start here. Leave it empty to use the repository's default branch."
              placeholder="main"
              value={draft.defaultBaseBranch}
              onChange={(defaultBaseBranch) => edit({ defaultBaseBranch })}
            />
          </View>
        </CardBlock>
      </Divided>
      <Divided theme={theme}>
        <SettingsSelect
          label="Agent profile"
          hint="Selected when you launch an issue in this repository."
          value={draft.defaultProfileId ?? NO_PROFILE}
          options={profileOptions(
            profiles.data ?? [],
            "Last used",
            profiles.isSuccess ? draft.defaultProfileId : null,
          )}
          onValueChange={(profileId) => edit({ defaultProfileId: profileId || null })}
          disabled={!profiles.isSuccess}
        />
      </Divided>
      <Divided theme={theme}>
        <CardBlock>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              theme={theme}
              variant="primary"
              label="Save"
              disabled={!dirty || !settings.canSave}
              onPress={() => void save()}
            />
            <Button theme={theme} variant="subtle" label="Discard" disabled={!dirty} onPress={() => onEditsChange({})} />
          </View>
        </CardBlock>
      </Divided>
    </>
  );
}

function configSummary(config: RepoConfig | undefined): string {
  if (!config) return "Not configured";
  const parts = [
    config.instructions ? "Instructions" : null,
    ...[config.githubRepos, config.teamKeys, config.linearProjects, config.labels].map((values) => values.join(", ")),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "No instructions or matching rules";
}

function RepoItem({
  theme,
  hostId,
  project,
  open,
  onToggle,
  settings,
  profiles,
}: {
  theme: PluginTheme;
  hostId: string;
  project: HostProject;
  open: boolean;
  onToggle: () => void;
  settings: IssueDeskSettingsHandle;
  profiles: ReturnType<typeof useAgentProfiles>;
}) {
  const sz = sizes(theme);
  // Kept here, so closing the editor does not drop what was typed.
  const [edits, setEdits] = useState<Partial<RepoDraft>>({});
  const config = settings.values.repos.find((entry) => entry.projectId === project.id);
  const editorConfig =
    config ?? emptyRepoConfig({ projectId: project.id, displayName: project.name, rootPath: project.rootPath });
  const dirty = hasRepoChanges(editorConfig, edits);
  return (
    <SettingsCard>
      {/* One child, so the card adds no line of its own. */}
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={dirty ? `${project.name}, unsaved changes` : project.name}
          accessibilityState={{ expanded: open }}
          onPress={onToggle}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingHorizontal: 16,
            paddingVertical: 12,
            backgroundColor: pressed ? theme.colors.surface2 : "transparent",
          })}
        >
          <HostProjectIcon theme={theme} hostId={hostId} project={project} size={20} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}>
              {project.name}
            </Text>
            <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>
              {configSummary(config)}
            </Text>
          </View>
          {dirty ? <Badge theme={theme} label="Unsaved" tone="warning" /> : null}
          <Icon name={open ? "ChevronDown" : "ChevronRight"} size={16} color={theme.colors.foregroundMuted} />
        </Pressable>
        {open ? (
          <RepoEditor
            theme={theme}
            project={project}
            config={editorConfig}
            dirty={dirty}
            edits={edits}
            onEditsChange={setEdits}
            settings={settings}
            profiles={profiles}
          />
        ) : null}
      </View>
    </SettingsCard>
  );
}

export function ReposSettingsScreen({ theme, layout, host }: PluginSurfaceProps) {
  const settings = useIssueDeskSettings();
  const projects = useHostProjects();
  const profiles = useAgentProfiles();
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <SettingsPage theme={theme} compact={layout.compact} settings={settings}>
      <SettingsSection title="Repositories">
        {projects.isPending || settings.loading ? (
          <InlineLoading theme={theme} label="Loading projects" />
        ) : projects.isError ? (
          <ErrorBanner
            theme={theme}
            message={`Could not load projects: ${errorMessage(projects.error)}`}
            onRetry={() => void projects.refetch()}
          />
        ) : projects.data.length === 0 ? (
          <Muted theme={theme}>This host has no Paseo projects. Add one in Paseo to configure it here.</Muted>
        ) : (
          <View style={{ gap: 8 }}>
            {projects.data.map((project) => (
              <RepoItem
                key={project.id}
                theme={theme}
                hostId={host.id}
                project={project}
                open={project.id === openId}
                onToggle={() => setOpenId(project.id === openId ? null : project.id)}
                settings={settings}
                profiles={profiles}
              />
            ))}
          </View>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
