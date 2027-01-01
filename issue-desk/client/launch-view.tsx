import { openExternalUrl, type PluginScreenProps, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, ProviderIcon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { resolveMappedProject } from "../shared/mapping.js";
import { composeLaunchPrompt } from "../shared/prompts.js";
import {
  inspectProjectGitRpc,
  markInProgressRpc,
  matchProjectsToReposRpc,
} from "../shared/rpc.js";
import type { AgentMode, IssueDeskSettings, ProviderChoice, RepoConfig } from "../shared/settings.js";
import type { HostProject, IssueDetail, LaunchAction, ProjectGitInfo, ProviderId } from "../shared/types.js";
import {
  issueDetailKey,
  issuesKey,
  type IssueDeskSettingsHandle,
  ROOT_KEY,
  useAgentProfiles,
  useCatalog,
  useHostProjects,
  useIssueDetail,
  useUpdateIssue,
} from "./data.js";
import {
  type AgentChoice,
  type AgentProfile,
  availableCheckoutModes,
  buildWorkspaceCreateInput,
  type CheckoutMode,
  defaultCheckoutMode,
  defaultModelId,
  errorMessage,
  launchSummary,
  type LaunchTarget,
  resolveProfile,
} from "./helpers.js";
import { HostProjectIcon } from "./project-icon.js";
import {
  Badge,
  Button,
  Card,
  Chip,
  ErrorBanner,
  Field,
  FieldLabel,
  IconButton,
  InlineLoading,
  ListBox,
  MONO,
  Muted,
  RadioRow,
  type PluginTheme,
  SegmentedControl,
  SelectField,
  sizes,
  ToggleRow,
} from "./ui.js";

const PILL_LIMIT = 8;
const PROVIDER_DEFAULT = "";

type TargetMode = "worktree" | "existing" | "directory";

interface LaunchViewProps {
  theme: PluginTheme;
  compact: boolean;
  hostId: string;
  navigation: PluginScreenProps["navigation"];
  provider: ProviderId;
  issueId: string;
  action: LaunchAction;
  onActionChange: (action: LaunchAction) => void;
  settings: IssueDeskSettingsHandle;
  openSettings: (id: string) => void;
  onBack: () => void;
}

// 01 Repository

function RepositoryCard({
  theme,
  hostId,
  projects,
  selected,
  reason,
  repoConfig,
  onSelect,
  openSettings,
}: {
  theme: PluginTheme;
  hostId: string;
  projects: readonly HostProject[];
  selected: HostProject | null;
  reason: string | null;
  repoConfig: RepoConfig | null;
  onSelect: (projectId: string) => void;
  openSettings: (id: string) => void;
}) {
  const instructions = repoConfig?.instructions.trim();
  const icon = (project: HostProject) => <HostProjectIcon theme={theme} hostId={hostId} project={project} />;
  return (
    <Card
      theme={theme}
      step={1}
      title="Repository"
      trailing={reason ? <Badge theme={theme} label={reason} tone="success" /> : null}
    >
      {projects.length > PILL_LIMIT ? (
        <SelectField
          theme={theme}
          label="Project"
          value={selected?.id ?? ""}
          pinSelected
          placeholder="Choose a repository"
          options={projects.map((project) => ({
            value: project.id,
            label: project.name,
            detail: project.rootPath,
            leading: icon(project),
          }))}
          onChange={onSelect}
        />
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {projects.map((project) => (
            <Chip
              key={project.id}
              theme={theme}
              label={project.name}
              leading={icon(project)}
              selected={project.id === selected?.id}
              onPress={() => onSelect(project.id)}
            />
          ))}
        </View>
      )}
      {selected ? (
        <Text
          selectable
          numberOfLines={1}
          style={{ color: theme.colors.foregroundMuted, fontFamily: MONO, fontSize: sizes(theme).code }}
        >
          {selected.rootPath}
        </Text>
      ) : null}
      {instructions ? (
        <ListBox theme={theme} inset>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingLeft: 14,
              paddingRight: 4,
              paddingTop: 6,
            }}
          >
            <FieldLabel theme={theme}>Repository instructions</FieldLabel>
            <Button
              theme={theme}
              variant="subtle"
              size="sm"
              label="Edit in Settings"
              onPress={() => openSettings("repos")}
            />
          </View>
          <Text
            numberOfLines={6}
            style={{
              paddingHorizontal: 14,
              paddingTop: 2,
              paddingBottom: 12,
              color: theme.colors.foreground,
              fontSize: sizes(theme).sm,
              lineHeight: sizes(theme).sm * 1.5,
            }}
          >
            {instructions}
          </Text>
        </ListBox>
      ) : null}
    </Card>
  );
}

// 02 Workspace and branch

function useProjectWorkspaces(projectId: string | null, enabled: boolean) {
  const paseo = usePaseo();
  return useQuery({
    queryKey: [ROOT_KEY, "workspaces", projectId],
    enabled: enabled && projectId !== null,
    queryFn: async () => {
      const { entries } = await paseo.workspaces.list({
        filter: { projectId: projectId ?? undefined },
        sort: [{ key: "activity_at", direction: "desc" }],
        page: { limit: 200 },
      });
      return entries.filter((workspace) => !workspace.archivingAt);
    },
  });
}

function CheckoutOptions({
  theme,
  issue,
  gitInfo,
  mode,
  onModeChange,
  branchName,
  onBranchNameChange,
  baseBranch,
  onBaseBranchChange,
}: {
  theme: PluginTheme;
  issue: IssueDetail;
  gitInfo: ProjectGitInfo;
  mode: CheckoutMode;
  onModeChange: (mode: CheckoutMode) => void;
  branchName: string;
  onBranchNameChange: (value: string) => void;
  baseBranch: string;
  onBaseBranchChange: (value: string) => void;
}) {
  const content: Record<CheckoutMode, { title: string; detail: string; icon: string }> = {
    pr: {
      title: `Check out PR #${gitInfo.matchedPr?.number ?? ""}`,
      detail: gitInfo.matchedPr?.title ?? "",
      icon: "GitPullRequest",
    },
    branch: {
      title: `Check out ${issue.branchName}`,
      detail: gitInfo.issueBranchLocal ? "This branch already exists" : "This branch exists on origin",
      icon: "GitBranch",
    },
    new: { title: "New branch", detail: "Start from a base branch", icon: "GitBranchPlus" },
  };
  // A configured base branch may be missing from the reported list, so keep it selectable.
  const bases = [...new Set([baseBranch, ...gitInfo.branches])].filter(Boolean);
  return (
    <>
      <ListBox theme={theme} inset role="radiogroup">
        {availableCheckoutModes(gitInfo).map((option, index) => (
          <RadioRow
            key={option}
            theme={theme}
            title={content[option].title}
            detail={content[option].detail}
            leading={<Icon name={content[option].icon} size={15} color={theme.colors.foregroundMuted} />}
            selected={option === mode}
            divider={index > 0}
            onPress={() => onModeChange(option)}
          />
        ))}
      </ListBox>
      {mode === "new" ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          <View style={{ flexGrow: 3, flexShrink: 1, flexBasis: 220, gap: 6 }}>
            <FieldLabel theme={theme}>Branch name</FieldLabel>
            <Field
              theme={theme}
              value={branchName}
              onChangeText={onBranchNameChange}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Branch name"
              placeholder="Branch name"
            />
          </View>
          <View style={{ flexGrow: 2, flexShrink: 1, flexBasis: 150 }}>
            <SelectField
              theme={theme}
              label="Base branch"
              value={baseBranch}
              pinSelected
              placeholder="Repository default"
              options={bases.map((branch) => ({ value: branch, label: branch }))}
              onChange={onBaseBranchChange}
            />
          </View>
        </View>
      ) : null}
    </>
  );
}

function ExistingWorkspaces({
  theme,
  workspaces,
  selectedId,
  onSelect,
}: {
  theme: PluginTheme;
  workspaces: ReturnType<typeof useProjectWorkspaces>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (workspaces.isPending) return <InlineLoading theme={theme} label="Loading workspaces" />;
  if (workspaces.isError) {
    return (
      <ErrorBanner
        theme={theme}
        message={`Could not load workspaces: ${errorMessage(workspaces.error)}`}
        onRetry={() => void workspaces.refetch()}
      />
    );
  }
  if (workspaces.data.length === 0) return <Muted theme={theme}>This project has no open workspaces.</Muted>;
  return (
    <ListBox theme={theme} inset role="radiogroup">
      {workspaces.data.map((workspace, index) => (
        <RadioRow
          key={workspace.id}
          theme={theme}
          title={workspace.name}
          detail={workspace.branch ?? workspace.workspaceDirectory}
          leading={<Icon name="PanelsTopLeft" size={15} color={theme.colors.foregroundMuted} />}
          selected={workspace.id === selectedId}
          divider={index > 0}
          onPress={() => onSelect(workspace.id)}
        />
      ))}
    </ListBox>
  );
}

// 03 Agent

function useProviders(cwd: string | undefined) {
  const paseo = usePaseo();
  return useQuery({
    queryKey: [ROOT_KEY, "providers", cwd],
    queryFn: async () => {
      const { entries } = await paseo.providers.snapshot({ cwd });
      return entries.filter((entry) => entry.enabled && (entry.status === "ready" || entry.status === "loading"));
    },
    // Paseo discovers providers lazily and first reports them as loading.
    refetchInterval: (query) => (query.state.data?.some((entry) => entry.status === "loading") ? 2_000 : false),
  });
}

/**
 * A provider's models and modes. They can depend on the project's folder.
 * A provider that is still loading can answer with an empty or failed list, which React Query would keep,
 * so nothing is requested until the provider is ready.
 */
function useProviderOptions(
  cwd: string | undefined,
  provider: string | null,
  { ready, includeModes }: { ready: boolean; includeModes: boolean },
) {
  const paseo = usePaseo();
  const models = useQuery({
    queryKey: [ROOT_KEY, "models", cwd, provider],
    enabled: provider !== null && ready,
    staleTime: 60_000,
    queryFn: async () => {
      const result = await paseo.providers.listModels(provider ?? "", { cwd });
      if (result.error) throw new Error(result.error);
      return (result.models ?? []).filter((model) => model.isSelectable !== false);
    },
  });
  const modes = useQuery({
    queryKey: [ROOT_KEY, "modes", cwd, provider],
    enabled: provider !== null && ready && includeModes,
    staleTime: 60_000,
    queryFn: async () => {
      const result = await paseo.providers.listModes(provider ?? "", { cwd });
      if (result.error) throw new Error(result.error);
      return result.modes ?? [];
    },
  });
  return { models, modes };
}

function profileSummary(profile: AgentProfile): string {
  const model = [profile.provider, profile.model].filter(Boolean).join(" / ");
  return [model, profile.modeId, profile.thinkingOptionId].filter(Boolean).join(" · ");
}

function ProfileList({
  theme,
  profiles,
  selectedId,
  onSelect,
}: {
  theme: PluginTheme;
  profiles: readonly AgentProfile[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (profiles.length === 0) {
    return <Muted theme={theme}>Paseo has no agent profiles yet. Use Manual to pick a provider and model.</Muted>;
  }
  return (
    <ListBox theme={theme} inset role="radiogroup">
      {profiles.map((profile, index) => (
        <RadioRow
          key={profile.id}
          theme={theme}
          title={profile.name}
          detail={profileSummary(profile)}
          leading={<ProviderIcon provider={profile.provider} size={18} color={theme.colors.foreground} />}
          selected={profile.id === selectedId}
          divider={index > 0}
          onPress={() => onSelect(profile.id)}
        />
      ))}
    </ListBox>
  );
}

/** Says why a profile that leaves the model to its provider cannot start yet, instead of only disabling Start. */
function ProfileModelStatus({
  theme,
  provider,
  missing,
  providers,
  models,
}: {
  theme: PluginTheme;
  provider: string;
  missing: boolean;
  providers: ReturnType<typeof useProviders>;
  models: ReturnType<typeof useProviderOptions>["models"];
}) {
  if (providers.isError) {
    return (
      <ErrorBanner
        theme={theme}
        message={`Could not load providers: ${errorMessage(providers.error)}`}
        onRetry={() => void providers.refetch()}
      />
    );
  }
  if (missing) {
    return <Muted theme={theme}>{`${provider} is not available on this host, so this profile cannot choose a model.`}</Muted>;
  }
  if (models.isError) {
    return (
      <ErrorBanner
        theme={theme}
        message={`Could not load models: ${errorMessage(models.error)}`}
        onRetry={() => void models.refetch()}
      />
    );
  }
  if (!models.data) return <InlineLoading theme={theme} label="Loading models" />;
  if (models.data.length === 0) {
    return <Muted theme={theme}>{`${provider} reported no models, so this profile cannot start an agent.`}</Muted>;
  }
  return null;
}

function ManualAgent({
  theme,
  providers,
  options,
  provider,
  choice,
  onProviderChange,
  onChoiceChange,
}: {
  theme: PluginTheme;
  providers: ReturnType<typeof useProviders>;
  options: ReturnType<typeof useProviderOptions>;
  provider: string | null;
  choice: ProviderChoice;
  onProviderChange: (provider: string) => void;
  onChoiceChange: (patch: Partial<ProviderChoice>) => void;
}) {
  const { models, modes } = options;
  if (providers.isPending) return <InlineLoading theme={theme} label="Loading providers" />;
  if (providers.isError) {
    return (
      <ErrorBanner
        theme={theme}
        message={`Could not load providers: ${errorMessage(providers.error)}`}
        onRetry={() => void providers.refetch()}
      />
    );
  }
  if (providers.data.length === 0) return <Muted theme={theme}>No agent provider is available on this host.</Muted>;
  const thinkingOptions = models.data?.find((model) => model.id === choice.model)?.thinkingOptions ?? [];
  return (
    <>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {providers.data.map((entry) => (
          <Chip
            key={entry.provider}
            theme={theme}
            label={entry.label ?? entry.provider}
            leading={<ProviderIcon provider={entry.provider} size={15} color={theme.colors.foreground} />}
            selected={entry.provider === provider}
            onPress={() => onProviderChange(entry.provider)}
          />
        ))}
      </View>
      {models.isError ? (
        <ErrorBanner
          theme={theme}
          message={`Could not load models: ${errorMessage(models.error)}`}
          onRetry={() => void models.refetch()}
        />
      ) : models.data ? (
        models.data.length === 0 ? (
          <Muted theme={theme}>This provider reported no models.</Muted>
        ) : (
          <SelectField
            theme={theme}
            label="Model"
            value={choice.model}
            options={models.data.map((model) => ({ value: model.id, label: model.label, detail: model.description }))}
            onChange={(model) => onChoiceChange({ model })}
          />
        )
      ) : (
        <InlineLoading theme={theme} label="Loading models" />
      )}
      {modes.data && modes.data.length > 0 ? (
        <SelectField
          theme={theme}
          label="Mode"
          value={choice.modeId}
          options={[
            { value: PROVIDER_DEFAULT, label: "Provider default" },
            ...modes.data.map((mode) => ({ value: mode.id, label: mode.label, detail: mode.description })),
          ]}
          onChange={(modeId) => onChoiceChange({ modeId })}
        />
      ) : null}
      {thinkingOptions.length > 0 ? (
        <SelectField
          theme={theme}
          label="Thinking"
          value={choice.thinkingOptionId}
          options={[
            { value: PROVIDER_DEFAULT, label: "Provider default" },
            ...thinkingOptions.map((option) => ({ value: option.id, label: option.label, detail: option.description })),
          ]}
          onChange={(thinkingOptionId) => onChoiceChange({ thinkingOptionId })}
        />
      ) : null}
    </>
  );
}

// 04 Prompt

function PromptPreview({ theme, prompt }: { theme: PluginTheme; prompt: string }) {
  const [open, setOpen] = useState(false);
  const sz = sizes(theme);
  return (
    <ListBox theme={theme} inset>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40, paddingHorizontal: 14 }}
      >
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={15} color={theme.colors.foregroundMuted} />
        <Text style={{ color: theme.colors.foreground, fontSize: sz.base }}>Preview final prompt</Text>
      </Pressable>
      {open ? (
        <View style={{ padding: 14, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
          <Text
            selectable
            style={{
              color: theme.colors.foreground,
              fontFamily: MONO,
              fontSize: sz.code,
              lineHeight: sz.code * 1.5,
            }}
          >
            {prompt}
          </Text>
        </View>
      ) : null}
    </ListBox>
  );
}

// Form

/** The choices of this launch, saved as the defaults for the next one. */
function rememberLaunch(
  settings: IssueDeskSettings,
  containerKey: string,
  projectId: string,
  agent: AgentChoice,
): IssueDeskSettings {
  const { remembered } = settings;
  return {
    ...settings,
    remembered: {
      ...remembered,
      lastProjectByTeam: { ...remembered.lastProjectByTeam, [containerKey]: projectId },
      agentMode: agent.kind,
      ...(agent.kind === "profile"
        ? { profileId: agent.profile.id }
        : {
            provider: agent.provider,
            perProvider: {
              ...remembered.perProvider,
              [agent.provider]: {
                model: agent.model,
                modeId: agent.modeId,
                thinkingOptionId: agent.thinkingOptionId,
              },
            },
          }),
    },
  };
}

function LaunchForm({
  theme,
  compact,
  hostId,
  navigation,
  provider,
  action,
  settings,
  openSettings,
  issue,
}: Omit<LaunchViewProps, "issueId" | "onActionChange" | "onBack"> & { issue: IssueDetail }) {
  const paseo = usePaseo();
  const toast = useToast();
  const queryClient = useQueryClient();
  const matchProjects = useRpc(matchProjectsToReposRpc);
  const inspectGit = useRpc(inspectProjectGitRpc);
  const markInProgress = useRpc(markInProgressRpc);
  const updateGitHubIssue = useUpdateIssue("github");
  const viewer = useCatalog(provider).data?.viewer ?? null;
  const { defaults, remembered, repos } = settings.values;

  // Each choice is null until the user makes it, so the defaults can still follow loaded data.
  const [projectChoice, setProjectChoice] = useState<string | null>(null);
  const [targetChoice, setTargetChoice] = useState<TargetMode | null>(null);
  const [checkoutChoice, setCheckoutChoice] = useState<{ action: LaunchAction; mode: CheckoutMode } | null>(null);
  const [branchChoice, setBranchChoice] = useState<string | null>(null);
  const [baseChoice, setBaseChoice] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [agentModeChoice, setAgentModeChoice] = useState<AgentMode | null>(null);
  const [profileChoice, setProfileChoice] = useState<string | null>(null);
  const [providerChoice, setProviderChoice] = useState<string | null>(null);
  const [manualChoices, setManualChoices] = useState<Record<string, Partial<ProviderChoice>>>({});
  const [markChoice, setMarkChoice] = useState<boolean | null>(null);
  const [assignChoice, setAssignChoice] = useState<boolean | null>(null);
  const [commentsChoice, setCommentsChoice] = useState<boolean | null>(null);
  const [notes, setNotes] = useState("");

  // Repository
  const projectsQuery = useHostProjects();
  const projects = projectsQuery.data ?? [];
  const prRepos = [...new Set(issue.linkedPrs.flatMap((pr) => (pr.repo ? [pr.repo] : [])))];
  const issueRepo = issue.provider === "github" ? issue.container.key : null;
  const canMatchRepos = (prRepos.length > 0 || issueRepo !== null) && projects.length > 0;
  const repoMatch = useQuery({
    queryKey: [ROOT_KEY, "repo-projects", prRepos, issueRepo, projects.map((entry) => entry.id)],
    enabled: canMatchRepos,
    staleTime: 60_000,
    queryFn: () => matchProjects({ prRepos, issueRepo }),
  });
  const matching = projectsQuery.isPending || (canMatchRepos && repoMatch.isPending);
  const match = resolveMappedProject({
    issue,
    projects,
    repos,
    lastProjectByTeam: remembered.lastProjectByTeam,
    prMatchedProjectIds: repoMatch.data?.prMatchedProjectIds,
    issueRepoMatchedProjectIds: repoMatch.data?.issueRepoMatchedProjectIds,
  });
  const projectId = projectChoice ?? (matching ? null : match.projectId);
  const project = projects.find((entry) => entry.id === projectId) ?? null;
  const repoConfig = repos.find((entry) => entry.projectId === projectId) ?? null;

  const selectProject = (id: string) => {
    setProjectChoice(id);
    setCheckoutChoice(null);
    setBaseChoice(null);
    setWorkspaceId(null);
  };

  // Workspace and branch
  const git = useQuery({
    queryKey: [ROOT_KEY, "git", project?.id, issue.branchName, issue.linkedPrs.map((pr) => pr.id)],
    enabled: project !== null,
    staleTime: 60_000,
    queryFn: () =>
      inspectGit({
        projectId: project?.id ?? "",
        branchName: issue.branchName,
        linkedPrs: issue.linkedPrs,
      }),
  });
  const gitInfo = git.data?.isGitRepo ? git.data : null;
  const preferredTarget = targetChoice ?? (defaults.isolation === "worktree" ? "worktree" : "directory");
  const targetMode: TargetMode =
    preferredTarget === "worktree" && !gitInfo && !git.isPending ? "directory" : preferredTarget;
  const workspaces = useProjectWorkspaces(projectId, targetMode === "existing");

  const checkoutMode = !gitInfo
    ? "new"
    : checkoutChoice?.action === action && availableCheckoutModes(gitInfo).includes(checkoutChoice.mode)
      ? checkoutChoice.mode
      : defaultCheckoutMode(action, gitInfo);
  const branchName = (branchChoice ?? issue.branchName).trim();
  const baseBranch = baseChoice ?? (repoConfig?.defaultBaseBranch || gitInfo?.defaultBranch || "");
  const branchExists =
    gitInfo !== null &&
    (gitInfo.branches.includes(branchName) ||
      (branchName === issue.branchName && (gitInfo.issueBranchLocal || gitInfo.issueBranchOrigin)));

  let target: LaunchTarget | null = null;
  let targetBlocker: string | null = null;
  if (targetMode === "directory") {
    target = { kind: "directory" };
  } else if (targetMode === "existing") {
    if (workspaceId) target = { kind: "workspace", workspaceId };
    else targetBlocker = "Choose a workspace.";
  } else if (!gitInfo) {
    targetBlocker = "Checking the repository.";
  } else if (checkoutMode === "pr" && gitInfo.matchedPr?.number) {
    target = { kind: "pr", number: gitInfo.matchedPr.number };
  } else if (checkoutMode === "branch") {
    target = { kind: "branch", branchName: issue.branchName };
  } else if (!branchName) {
    targetBlocker = "Enter a branch name.";
  } else if (branchExists) {
    targetBlocker = `The branch ${branchName} already exists. Check it out or enter another name.`;
  } else {
    target = { kind: "new-branch", branchName, baseBranch };
  }

  // Agent
  const profilesQuery = useAgentProfiles();
  const profiles = profilesQuery.data ?? [];
  const repoProfileId = repoConfig?.defaultProfileId ?? null;
  // A profile set for this repository wins over the last mode used elsewhere.
  const agentMode: AgentMode =
    agentModeChoice ??
    (profiles.length === 0
      ? "manual"
      : profiles.some((entry) => entry.id === repoProfileId)
        ? "profile"
        : remembered.agentMode);
  const profile = resolveProfile(profiles, [
    profileChoice,
    repoProfileId,
    remembered.profileId,
    defaults.profileId,
  ]);

  const providers = useProviders(project?.rootPath);
  const preferredProvider = providerChoice ?? remembered.provider;
  const manualProvider =
    (providers.data?.find((entry) => entry.provider === preferredProvider) ?? providers.data?.[0])?.provider ?? null;
  // A profile only needs the model list when it leaves the model to the provider.
  const optionsProvider =
    agentMode === "manual" ? manualProvider : profile && !profile.model ? profile.provider : null;
  const providerEntry = providers.data?.find((entry) => entry.provider === optionsProvider) ?? null;
  // A provider that is disabled or failed is missing from the list, and then it will never load.
  const providerMissing = optionsProvider !== null && providers.isSuccess && providerEntry === null;
  const options = useProviderOptions(project?.rootPath, optionsProvider, {
    ready: providerEntry?.status === "ready",
    includeModes: agentMode === "manual",
  });
  const models = options.models.data ?? [];
  const wanted: Partial<ProviderChoice> = manualProvider
    ? { ...remembered.perProvider[manualProvider], ...manualChoices[manualProvider] }
    : {};
  const model =
    models.find((entry) => entry.id === wanted.model) ?? models.find((entry) => entry.id === defaultModelId(models));
  const manualChoice: ProviderChoice = {
    model: model?.id ?? "",
    modeId: options.modes.data?.find((entry) => entry.id === wanted.modeId)?.id ?? PROVIDER_DEFAULT,
    thinkingOptionId:
      model?.thinkingOptions?.find((entry) => entry.id === wanted.thinkingOptionId)?.id ?? PROVIDER_DEFAULT,
  };

  let agent: AgentChoice | null = null;
  if (agentMode === "manual") {
    // Wait for the modes too, or a remembered mode would be dropped without a word.
    if (manualProvider && manualChoice.model && !options.modes.isPending)
      agent = { kind: "manual", provider: manualProvider, ...manualChoice };
  } else if (profile && (profile.model || models.length > 0)) {
    agent = { kind: "profile", profile, defaultModel: defaultModelId(models) };
  }
  const agentLoading =
    profilesQuery.isPending ||
    (agentMode === "manual" && providers.isPending) ||
    (optionsProvider !== null &&
      !providerMissing &&
      (options.models.isPending || (agentMode === "manual" && options.modes.isPending)));

  // Prompt and post-launch actions
  const markIssue = provider === "linear" && action === "implement" && (markChoice ?? defaults.markInProgress);
  const canOfferGitHubAssign =
    provider === "github" &&
    action === "implement" &&
    issue.canAssign &&
    viewer !== null &&
    !issue.assignees.some((assignee) => assignee.id === viewer.id);
  const assignOnGitHub = canOfferGitHubAssign && (assignChoice ?? defaults.assignOnLaunch);
  const includeComments = commentsChoice ?? defaults.includeComments;
  const targetBranch =
    target?.kind === "new-branch"
      ? target.branchName
      : target?.kind === "workspace"
        ? (workspaces.data?.find((entry) => entry.id === workspaceId)?.branch ?? undefined)
        : undefined;
  const prompt = composeLaunchPrompt({
    action,
    issue,
    settings: settings.values,
    repoConfig,
    includeComments,
    extraNotes: notes,
    branchName: targetBranch,
  });

  const openAgent = (agentId: string) => {
    if (navigation) navigation.openAgent({ agentId });
    else void openExternalUrl(`paseo://h/${encodeURIComponent(hostId)}/agent/${encodeURIComponent(agentId)}`);
  };

  /** Runs after the agent has started, so a failed launch never mutates the tracker. */
  const moveLinearIssue = async () => {
    try {
      const result = await markInProgress({ issueId: issue.id });
      if (result.warning) toast.show(result.warning, { variant: "warning", durationMs: 5_000 });
    } catch (error) {
      toast.show(`Could not mark ${issue.identifier} In Progress: ${errorMessage(error)}`, {
        variant: "warning",
        durationMs: 5_000,
      });
    }
    void queryClient.invalidateQueries({ queryKey: issuesKey("linear") });
    void queryClient.invalidateQueries({ queryKey: issueDetailKey("linear", issue.id) });
  };

  const assignGitHubIssue = async (viewerId: string) => {
    try {
      await updateGitHubIssue.mutateAsync({ issueId: issue.id, addAssigneeIds: [viewerId] });
    } catch {
      // useUpdateIssue already displays an error toast and keeps launch non-blocking.
    }
  };

  const launch = useMutation({
    mutationFn: async (input: {
      project: HostProject;
      target: LaunchTarget;
      agent: AgentChoice;
      markIssue: boolean;
      assignViewerId: string | null;
    }) => {
      const payload = buildWorkspaceCreateInput({ action, issue, prompt, ...input });
      if (payload.kind === "existing") {
        return paseo.workspaces.ref(payload.workspaceId).agents.create(payload.agent);
      }
      const workspace = await paseo.workspaces.create(payload.workspace);
      try {
        return await workspace.agents.create(payload.agent);
      } catch (error) {
        // Retry in the workspace that now exists. Creating it again would fail on the same branch.
        setTargetChoice("existing");
        setWorkspaceId(workspace.id);
        void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "workspaces"] });
        throw new Error(
          `The workspace was created, but the agent did not start: ${errorMessage(error)} Start again to use that workspace.`,
        );
      }
    },
    onSuccess: (created, input) => {
      if (input.markIssue) void moveLinearIssue();
      if (input.assignViewerId) void assignGitHubIssue(input.assignViewerId);
      // "Start another" offers the same branch and workspace choices, so they must show what this launch created.
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "git"] });
      void queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "workspaces"] });
      void settings.update((current) => rememberLaunch(current, issue.container.key, input.project.id, input.agent));
      if (navigation) openAgent(created.id);
    },
  });

  const agentName =
    agent?.kind === "profile" ? agent.profile.name : [providerEntry?.label ?? manualProvider, model?.label].join(" ");
  const summary =
    project && target && agent
      ? launchSummary({
          projectName: project.name,
          target,
          workspaceName: workspaces.data?.find((entry) => entry.id === workspaceId)?.name,
          agentName,
        })
      : null;
  const blocker = !project
    ? matching
      ? "Finding the repository."
      : "Choose a repository."
    : (targetBlocker ?? (agent ? null : agentLoading ? "Loading agent options." : "Choose an agent."));
  const status = launch.isSuccess
    ? { title: "Agent started", detail: `It is working on ${issue.identifier}.` }
    : launch.isPending
      ? { title: "Starting the agent", detail: "Creating the workspace first, if it needs one." }
      : blocker
        ? { title: "Not ready yet", detail: blocker }
        : { title: "Ready to start", detail: summary ?? "" };

  if (projectsQuery.isPending) return <Loading />;

  const sz = sizes(theme);
  const column = compact ? { gap: 12 } : { flexGrow: 1, flexShrink: 1, flexBasis: 380, minWidth: 0, gap: 12 };
  const footerSize = compact ? "lg" : "md";
  return (
    <>
      <ScrollView
        style={{ flex: 1, minHeight: 0 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{
          width: "100%",
          maxWidth: 1120,
          alignSelf: "center",
          gap: 12,
          padding: 16,
          paddingBottom: 32,
        }}
      >
        {compact ? (
          <Text
            accessibilityRole="header"
            style={{ color: theme.colors.foreground, fontSize: sz.lg, lineHeight: sz.lg * 1.35, fontWeight: "600" }}
          >
            {issue.title}
          </Text>
        ) : null}

        <View
          style={compact ? { gap: 12 } : { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 12 }}
        >
          <View style={column}>
            {projectsQuery.isError ? (
              <ErrorBanner
                theme={theme}
                message={`Could not load projects: ${errorMessage(projectsQuery.error)}`}
                onRetry={() => void projectsQuery.refetch()}
              />
            ) : projects.length === 0 ? (
              <ErrorBanner theme={theme} tone="warning" message="This host has no Paseo projects. Add one in Paseo first." />
            ) : (
              <RepositoryCard
                theme={theme}
                hostId={hostId}
                projects={projects}
                selected={project}
                reason={projectChoice === null && !matching ? match.reason : null}
                repoConfig={repoConfig}
                onSelect={selectProject}
                openSettings={openSettings}
              />
            )}

            {project ? (
              <Card theme={theme} step={2} title="Workspace and branch">
                {git.isPending ? (
                  <InlineLoading theme={theme} label="Checking the repository" />
                ) : git.isError ? (
                  <ErrorBanner
                    theme={theme}
                    message={`Could not read this repository, so new worktrees are unavailable: ${errorMessage(git.error)}`}
                    onRetry={() => void git.refetch()}
                  />
                ) : gitInfo ? null : (
                  <Muted theme={theme}>This folder is not a Git repository, so new worktrees are unavailable.</Muted>
                )}
                {git.isPending ? null : (
                  <SegmentedControl<TargetMode>
                    theme={theme}
                    label="Where the agent works"
                    value={targetMode}
                    options={[
                      ...(gitInfo
                        ? [{ value: "worktree" as const, label: compact ? "Worktree" : "New worktree" }]
                        : []),
                      { value: "existing", label: compact ? "Workspace" : "Existing workspace" },
                      { value: "directory", label: compact ? "Folder" : "Project folder" },
                    ]}
                    onChange={setTargetChoice}
                  />
                )}
                {targetMode === "worktree" && gitInfo ? (
                  <CheckoutOptions
                    theme={theme}
                    issue={issue}
                    gitInfo={gitInfo}
                    mode={checkoutMode}
                    onModeChange={(mode) => setCheckoutChoice({ action, mode })}
                    branchName={branchChoice ?? issue.branchName}
                    onBranchNameChange={setBranchChoice}
                    baseBranch={baseBranch}
                    onBaseBranchChange={setBaseChoice}
                  />
                ) : null}
                {targetMode === "existing" ? (
                  <ExistingWorkspaces
                    theme={theme}
                    workspaces={workspaces}
                    selectedId={workspaceId}
                    onSelect={setWorkspaceId}
                  />
                ) : null}
                {targetMode === "directory" && !git.isPending ? (
                  <Muted theme={theme}>
                    {gitInfo
                      ? "The agent works directly in the project folder, on the branch that is checked out there."
                      : "The agent works directly in the project folder."}
                  </Muted>
                ) : null}
              </Card>
            ) : null}
          </View>
          <View style={column}>
            <Card
              theme={theme}
              step={3}
              title="Agent"
              trailing={
                <SegmentedControl<AgentMode>
                  theme={theme}
                  label="How to choose the agent"
                  value={agentMode}
                  options={[
                    { value: "profile", label: "Profile" },
                    { value: "manual", label: "Manual" },
                  ]}
                  onChange={setAgentModeChoice}
                />
              }
            >
              {profilesQuery.isError ? (
                <ErrorBanner
                  theme={theme}
                  tone="warning"
                  message={`Could not load agent profiles: ${errorMessage(profilesQuery.error)}`}
                  onRetry={() => void profilesQuery.refetch()}
                />
              ) : null}
              {agentMode === "manual" ? (
                <ManualAgent
                  theme={theme}
                  providers={providers}
                  options={options}
                  provider={manualProvider}
                  choice={manualChoice}
                  onProviderChange={setProviderChoice}
                  onChoiceChange={(patch) => {
                    if (!manualProvider) return;
                    setManualChoices((current) => ({
                      ...current,
                      [manualProvider]: { ...current[manualProvider], ...patch },
                    }));
                  }}
                />
              ) : profilesQuery.isPending ? (
                <InlineLoading theme={theme} label="Loading profiles" />
              ) : (
                <>
                  <ProfileList
                    theme={theme}
                    profiles={profiles}
                    selectedId={profile?.id ?? null}
                    onSelect={setProfileChoice}
                  />
                  {optionsProvider !== null ? (
                    <ProfileModelStatus
                      theme={theme}
                      provider={optionsProvider}
                      missing={providerMissing}
                      providers={providers}
                      models={options.models}
                    />
                  ) : null}
                </>
              )}
            </Card>

            <Card theme={theme} step={4} title="Prompt and options">
              {provider === "linear" && action === "implement" ? (
                <ToggleRow
                  theme={theme}
                  label="Mark In Progress in Linear"
                  hint="Runs once the agent has started."
                  value={markIssue}
                  onChange={setMarkChoice}
                />
              ) : null}
              {canOfferGitHubAssign ? (
                <ToggleRow
                  theme={theme}
                  label="Assign to me on GitHub"
                  hint="Adds you as an assignee once the agent has started."
                  value={assignOnGitHub}
                  onChange={setAssignChoice}
                />
              ) : null}
              <ToggleRow
                theme={theme}
                label="Include issue comments"
                hint={issue.comments.length === 1 ? "1 comment" : `${issue.comments.length} comments`}
                value={includeComments}
                onChange={setCommentsChoice}
              />
              <View style={{ gap: 6 }}>
                <FieldLabel theme={theme}>Extra notes</FieldLabel>
                <Field
                  theme={theme}
                  multiline
                  value={notes}
                  onChangeText={setNotes}
                  accessibilityLabel="Extra notes"
                  placeholder="Anything else the agent should know"
                  style={{ minHeight: 88 }}
                />
              </View>
              <PromptPreview theme={theme} prompt={prompt} />
            </Card>
          </View>
        </View>
      </ScrollView>

      <View style={{ borderTopWidth: 1, borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface0 }}>
        {/* As wide as the form, so its edges line up with the cards. */}
        <View
          style={{
            width: "100%",
            maxWidth: 1120,
            alignSelf: "center",
            gap: 10,
            paddingHorizontal: 16,
            paddingVertical: 12,
          }}
        >
          {launch.isError ? <ErrorBanner theme={theme} message={errorMessage(launch.error)} /> : null}
          <View style={compact ? { gap: 10 } : { flexDirection: "row", alignItems: "center", gap: 16 }}>
            <View style={compact ? undefined : { flex: 1, minWidth: 0 }}>
              <Text
                style={{ color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.base * 1.4, fontWeight: "500" }}
              >
                {status.title}
              </Text>
              <Text
                numberOfLines={compact ? 2 : 1}
                style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, lineHeight: sz.sm * 1.45 }}
              >
                {status.detail}
              </Text>
            </View>
            <View style={{ flexDirection: "row", gap: 8 }}>
              {launch.isSuccess ? (
                <>
                  <Button
                    theme={theme}
                    variant="subtle"
                    size={footerSize}
                    grow={compact}
                    label="Start another"
                    onPress={() => launch.reset()}
                  />
                  <Button
                    theme={theme}
                    variant="primary"
                    size={footerSize}
                    grow={compact}
                    icon="ArrowRight"
                    label="Open agent"
                    onPress={() => openAgent(launch.data.id)}
                  />
                </>
              ) : (
                <Button
                  theme={theme}
                  variant="primary"
                  size={footerSize}
                  grow={compact}
                  icon="Play"
                  label={action === "review" ? "Start review" : "Start agent"}
                  disabled={blocker !== null}
                  loading={launch.isPending}
                  onPress={() => {
                    if (project && target && agent) {
                      launch.mutate({
                        project,
                        target,
                        agent,
                        markIssue,
                        assignViewerId: assignOnGitHub && viewer ? viewer.id : null,
                      });
                    }
                  }}
                />
              )}
            </View>
          </View>
        </View>
      </View>
    </>
  );
}

export function LaunchView({ provider, issueId, onActionChange, onBack, ...form }: LaunchViewProps) {
  const { theme, compact, action } = form;
  const detail = useIssueDetail(provider, issueId);
  const issue = detail.data;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          minHeight: 52,
          paddingLeft: 8,
          paddingRight: 16,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <IconButton
          theme={theme}
          icon="ArrowLeft"
          label={issue ? `Back to ${issue.identifier}` : "Back"}
          compact={compact}
          onPress={onBack}
        />
        {issue ? (
          <Text
            numberOfLines={1}
            style={{
              flexGrow: compact ? 1 : 0,
              flexShrink: 1,
              // Gives way before the switcher has to wrap.
              flexBasis: compact ? 0 : "auto",
              color: theme.colors.foregroundMuted,
              fontSize: sizes(theme).base,
              fontWeight: "500",
            }}
          >
            {compact ? (issue.cardIdentifier ?? issue.identifier) : issue.identifier}
          </Text>
        ) : null}
        {issue && !compact ? (
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              color: theme.colors.foreground,
              fontSize: sizes(theme).base,
              fontWeight: "500",
            }}
          >
            {issue.title}
          </Text>
        ) : null}
        <SegmentedControl<LaunchAction>
          theme={theme}
          label="What the agent does"
          value={action}
          options={[
            { value: "implement", label: "Implement", icon: compact ? undefined : "Play" },
            { value: "review", label: "Review", icon: compact ? undefined : "Eye" },
          ]}
          onChange={onActionChange}
        />
      </View>
      {issue ? (
        <LaunchForm {...form} provider={provider} issue={issue} />
      ) : detail.isError ? (
        <View style={{ padding: 16 }}>
          <ErrorBanner
            theme={theme}
            message={`Could not load this issue: ${errorMessage(detail.error)}`}
            onRetry={() => void detail.refetch()}
          />
        </View>
      ) : (
        <Loading />
      )}
    </View>
  );
}
