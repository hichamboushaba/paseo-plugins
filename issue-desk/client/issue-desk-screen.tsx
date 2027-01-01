import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { ANY, PROVIDER_META } from "../shared/providers.js";
import { listIssuesRpc } from "../shared/rpc.js";
import {
  type IssueDeskSettings,
  type ProviderUiState,
  readProviderUi,
  writeProviderUi,
} from "../shared/settings.js";
import { sortIssues } from "../shared/sort.js";
import type {
  AssigneeScope,
  ConnectionStatus,
  FilterCatalog,
  LaunchAction,
  ProviderId,
  SortField,
  ViewMode,
} from "../shared/types.js";
import { IssueBoardView } from "./board-view.js";
import {
  issuesKey,
  useCatalog,
  useConnectionStatus,
  useContainerFacets,
  useEnableGhCli,
  useIssueDeskSettings,
  type IssueDeskSettingsHandle,
  useSaveApiKey,
} from "./data.js";
import { dedupeCatalogLabels, errorMessage, filtersForContainer, pickActiveProvider } from "./helpers.js";
import { IssueDetailView } from "./issue-detail.js";
import { LaunchView } from "./launch-view.js";
import { IssueListView } from "./list-view.js";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorBanner,
  FieldClearButton,
  fieldStyle,
  FilterPicker,
  IconButton,
  InlineLoading,
  LayoutProvider,
  Muted,
  type PluginTheme,
  SegmentedControl,
} from "./ui.js";

export type IssueDeskScreenProps = PluginScreenProps & { openSettings: (id: string) => void };

type UiSettings = IssueDeskSettings["ui"];

const SEARCH_DELAY_MS = 300;

const SCOPES: readonly { value: AssigneeScope; label: string }[] = [
  { value: "mine", label: "Mine" },
  { value: "all", label: "All" },
  { value: "unassigned", label: "Unassigned" },
];

const ALL_SORTS: readonly { value: SortField; label: string }[] = [
  { value: "updated", label: "Updated" },
  { value: "priority", label: "Priority" },
  { value: "due", label: "Due" },
  { value: "created", label: "Created" },
];

const NO_LABEL = "";
const NO_FILTERS = {
  containerId: null,
  period: ANY,
  labelName: null,
  showClosed: false,
} satisfies Partial<ProviderUiState>;

function useDebounced(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * View preferences change at once here and are saved behind. Kept above the provider-keyed body
 * so switching providers never drops an in-flight save.
 */
function useViewPreferences(settings: IssueDeskSettingsHandle) {
  const [local, setLocal] = useState<UiSettings | null>(null);
  const [unsaved, setUnsaved] = useState<UiSettings | null>(null);
  const toast = useToast();
  const { canSave, update } = settings;
  useEffect(() => {
    if (!unsaved || !canSave) return;
    void update((current) => ({ ...current, ui: unsaved })).then((ok) => {
      setUnsaved((pending) => (pending === unsaved ? null : pending));
      if (!ok) toast.error("Could not save view settings. Make another change to try again.");
    });
  }, [unsaved, canSave]);
  const ui = local ?? settings.values.ui;
  const change = (next: UiSettings) => {
    setLocal(next);
    setUnsaved(next);
  };
  return [ui, change] as const;
}

function Onboarding({
  theme,
  compact,
  github,
}: {
  theme: PluginTheme;
  compact: boolean;
  github: ConnectionStatus;
}) {
  const [linearKey, setLinearKey] = useState("");
  const [githubToken, setGithubToken] = useState("");
  const saveLinear = useSaveApiKey();
  const saveGitHub = useSaveApiKey();
  const enableGh = useEnableGhCli();

  const submitLinear = () => {
    if (linearKey.trim()) saveLinear.mutate({ provider: "linear", apiKey: linearKey });
  };
  const submitGitHub = () => {
    if (githubToken.trim()) saveGitHub.mutate({ provider: "github", apiKey: githubToken });
  };

  const column = compact ? { width: "100%" as const } : { flex: 1, minWidth: 320, maxWidth: 460 };

  return (
    <ScrollView
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 16 }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: 960,
          alignSelf: "center",
          flexDirection: compact ? "column" : "row",
          flexWrap: "wrap",
          justifyContent: "center",
          gap: 16,
        }}
      >
        <View style={column}>
          <Card theme={theme} title="Connect Linear">
            <Muted theme={theme}>
              Connect with a Linear personal API key. Create one in Linear under Settings, Security and access, then paste it here. It is stored on this Paseo host.
            </Muted>
            <TextInput
              value={linearKey}
              onChangeText={setLinearKey}
              onSubmitEditing={submitLinear}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="lin_api_…"
              placeholderTextColor={theme.colors.foregroundMuted}
              accessibilityLabel="Linear API key"
              style={fieldStyle(theme)}
            />
            {saveLinear.isError ? <ErrorBanner theme={theme} message={errorMessage(saveLinear.error)} /> : null}
            <Button
              theme={theme}
              variant="primary"
              label="Connect Linear"
              disabled={linearKey.trim() === ""}
              loading={saveLinear.isPending}
              onPress={submitLinear}
            />
            <Muted theme={theme}>
              You can set the LINEAR_API_KEY environment variable for the Paseo daemon instead.
            </Muted>
          </Card>
        </View>

        <View style={column}>
          <Card theme={theme} title="Connect GitHub">
            {github.cliAvailable ? (
              <>
                <Muted theme={theme}>
                  GitHub CLI (`gh`) is installed on this host. Connect with one click using your `gh` login, or paste a personal access token below.
                </Muted>
                {github.error ? <ErrorBanner theme={theme} tone="warning" message={github.error} /> : null}
                {enableGh.isError ? <ErrorBanner theme={theme} message={errorMessage(enableGh.error)} /> : null}
                <Button
                  theme={theme}
                  variant="primary"
                  label="Use GitHub CLI login"
                  loading={enableGh.isPending}
                  onPress={() => enableGh.mutate()}
                />
              </>
            ) : (
              <Muted theme={theme}>
                Connect with a GitHub personal access token (`repo` scope for private repos or classic multi-org access). It is stored on this Paseo host.
              </Muted>
            )}
            <TextInput
              value={githubToken}
              onChangeText={setGithubToken}
              onSubmitEditing={submitGitHub}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="ghp_… or github_pat_…"
              placeholderTextColor={theme.colors.foregroundMuted}
              accessibilityLabel="GitHub token"
              style={fieldStyle(theme)}
            />
            {saveGitHub.isError ? <ErrorBanner theme={theme} message={errorMessage(saveGitHub.error)} /> : null}
            <Button
              theme={theme}
              variant={github.cliAvailable ? "secondary" : "primary"}
              label="Connect with token"
              disabled={githubToken.trim() === ""}
              loading={saveGitHub.isPending}
              onPress={submitGitHub}
            />
            <Muted theme={theme}>
              You can set GH_TOKEN or GITHUB_TOKEN for the Paseo daemon instead.
            </Muted>
          </Card>
        </View>
      </View>
    </ScrollView>
  );
}

function Toolbar({
  theme,
  compact,
  provider,
  showProviderSwitcher,
  onProviderChange,
  search,
  onSearchChange,
  ui,
  onUiChange,
  refreshing,
  onRefresh,
  openSettings,
}: {
  theme: PluginTheme;
  compact: boolean;
  provider: ProviderId;
  showProviderSwitcher: boolean;
  onProviderChange: (provider: ProviderId) => void;
  search: string;
  onSearchChange: (value: string) => void;
  ui: ProviderUiState;
  onUiChange: (patch: Partial<ProviderUiState>) => void;
  refreshing: boolean;
  onRefresh: () => void;
  openSettings: (id: string) => void;
}) {
  const meta = PROVIDER_META[provider];
  const actions = (
    <View style={{ flexDirection: "row" }}>
      <IconButton theme={theme} icon="RefreshCw" label="Refresh" disabled={refreshing} compact={compact} onPress={onRefresh} />
      <IconButton theme={theme} icon="Settings" label="Issue Desk settings" compact={compact} onPress={() => openSettings("connection")} />
    </View>
  );
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 16,
        paddingTop: 14,
      }}
    >
      {showProviderSwitcher ? (
        <SegmentedControl<ProviderId>
          theme={theme}
          label="Issue source"
          value={provider}
          options={[
            { value: "linear", label: "Linear" },
            { value: "github", label: "GitHub" },
          ]}
          onChange={onProviderChange}
        />
      ) : null}
      <View style={{ flexGrow: 1, flexBasis: 220, maxWidth: compact ? undefined : 340, justifyContent: "center" }}>
        <TextInput
          value={search}
          onChangeText={onSearchChange}
          placeholder={provider === "github" ? "Search issues or owner/repo#123" : "Search issues"}
          placeholderTextColor={theme.colors.foregroundMuted}
          accessibilityLabel="Search issues"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={{ ...fieldStyle(theme), paddingLeft: 36, paddingRight: 36 }}
        />
        <View pointerEvents="none" style={{ position: "absolute", left: 13 }}>
          <Icon name="Search" size={15} color={theme.colors.foregroundMuted} />
        </View>
        {search.length > 0 ? <FieldClearButton theme={theme} onPress={() => onSearchChange("")} /> : null}
      </View>
      {compact ? actions : null}
      <SegmentedControl<AssigneeScope>
        theme={theme}
        label="Assignee"
        value={ui.assigneeScope}
        options={SCOPES}
        onChange={(assigneeScope) => onUiChange({ assigneeScope })}
      />
      {compact ? null : <View style={{ flex: 1 }} />}
      {meta.supportsBoard ? (
        <SegmentedControl<ViewMode>
          theme={theme}
          label="View"
          value={ui.viewMode}
          options={[
            { value: "list", label: "List", icon: compact ? undefined : "List" },
            { value: "board", label: "Board", icon: compact ? undefined : "Columns3" },
          ]}
          onChange={(viewMode) => onUiChange({ viewMode })}
        />
      ) : null}
      {compact ? null : actions}
    </View>
  );
}

/** Joins lists and keeps one entry per id; a later list wins when ids repeat. */
function mergeById<T extends { id: string }>(...lists: T[][]): T[] {
  return [...new Map(lists.flat().map((item) => [item.id, item])).values()];
}

function FilterBar({
  theme,
  provider,
  catalog,
  ui,
  onUiChange,
  canClear,
  onClear,
}: {
  theme: PluginTheme;
  provider: ProviderId;
  catalog: FilterCatalog | undefined;
  ui: ProviderUiState;
  onUiChange: (patch: Partial<ProviderUiState>) => void;
  canClear: boolean;
  onClear: () => void;
}) {
  const meta = PROVIDER_META[provider];
  const { containerId } = ui;
  const facets = useContainerFacets(provider, containerId);
  const periods = useMemo(
    () => mergeById(catalog?.periods ?? [], facets.data?.periods ?? []),
    [catalog?.periods, facets.data?.periods],
  );
  const allLabels = useMemo(
    () => mergeById(catalog?.labels ?? [], facets.data?.labels ?? []),
    [catalog?.labels, facets.data?.labels],
  );
  const containerPeriods = containerId ? periods.filter((period) => period.containerId === containerId) : [];
  const labelOptions = useMemo(
    () => [
      { value: NO_LABEL, label: "Any" },
      ...dedupeCatalogLabels(allLabels, containerId).map((label) => ({
        value: label.name,
        label: label.name,
        detail: label.groupName ?? undefined,
        leading: <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: label.color }} />,
      })),
    ],
    [allLabels, containerId],
  );
  const sorts = useMemo(
    () => ALL_SORTS.filter((sort) => meta.supportedSorts.includes(sort.value)),
    [meta.supportedSorts],
  );
  const activeSort = meta.supportedSorts.includes(ui.sortField) ? ui.sortField : "updated";
  const facetsStatus = facets.isLoading ? (
    <InlineLoading theme={theme} label={`Loading ${meta.containerLabel.toLowerCase()} options…`} />
  ) : undefined;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 10 }}
    >
      <FilterPicker
        theme={theme}
        title={meta.containerLabel}
        value={containerId ?? ANY}
        defaultValue={ANY}
        clearable
        options={[
          { value: ANY, label: "Any" },
          ...(catalog?.containers ?? []).map((container) => ({
            value: container.id,
            label: container.name,
            detail: container.isPreferred
              ? provider === "linear"
                ? `${meta.containerPreferredLabel} · ${container.key}`
                : meta.containerPreferredLabel
              : provider === "linear"
                ? container.key
                : undefined,
          })),
        ]}
        onChange={(value) =>
          onUiChange(
            filtersForContainer(
              value === ANY ? null : value,
              ui,
              catalog?.labels ?? [],
              facets.data?.labels ?? [],
              provider,
            ),
          )
        }
      />
      <FilterPicker
        theme={theme}
        title={meta.periodLabel}
        value={ui.period}
        defaultValue={ANY}
        clearable
        status={
          facetsStatus ??
          (provider === "github" && !containerId ? (
            <Muted theme={theme}>Select a repository to pick a specific milestone.</Muted>
          ) : undefined)
        }
        options={[
          ...meta.periodPresets,
          ...containerPeriods.map((period) => ({ value: `period:${period.id}`, label: period.label })),
        ]}
        onChange={(period) => onUiChange({ period })}
      />
      <FilterPicker
        theme={theme}
        title="Label"
        value={ui.labelName ?? NO_LABEL}
        defaultValue={NO_LABEL}
        clearable
        status={facetsStatus}
        options={labelOptions}
        onChange={(value) => onUiChange({ labelName: value === NO_LABEL ? null : value })}
      />
      <FilterPicker
        theme={theme}
        title="Sort"
        value={activeSort}
        defaultValue="updated"
        options={sorts}
        onChange={(value) => {
          const sort = sorts.find((option) => option.value === value);
          if (sort) onUiChange({ sortField: sort.value });
        }}
      />
      <Chip
        theme={theme}
        role="checkbox"
        label="Show closed"
        selected={ui.showClosed}
        leading={ui.showClosed ? <Icon name="Check" size={13} color={theme.colors.foreground} /> : undefined}
        onPress={() => onUiChange({ showClosed: !ui.showClosed })}
      />
      {canClear ? <Chip theme={theme} label="Clear" trailingIcon="X" onPress={onClear} /> : null}
    </ScrollView>
  );
}

function IssueDeskBody({
  theme,
  layout,
  host,
  navigation,
  openSettings,
  settings,
  provider,
  showProviderSwitcher,
  onProviderChange,
  ui,
  onUiChange,
}: IssueDeskScreenProps & {
  settings: IssueDeskSettingsHandle;
  provider: ProviderId;
  showProviderSwitcher: boolean;
  onProviderChange: (provider: ProviderId) => void;
  ui: ProviderUiState;
  onUiChange: (patch: Partial<ProviderUiState>) => void;
}) {
  const { compact } = layout;
  const meta = PROVIDER_META[provider];
  const [search, setSearch] = useState("");
  // The last entry is the open issue. Earlier ones are the issues it was reached from.
  const [trail, setTrail] = useState<readonly string[]>([]);
  const [launchAction, setLaunchAction] = useState<LaunchAction | null>(null);

  const effectiveViewMode: ViewMode = meta.supportsBoard ? ui.viewMode : "list";
  const effectiveSort: SortField = meta.supportedSorts.includes(ui.sortField) ? ui.sortField : "updated";

  // Board has no split view, so an open issue from List would take over the whole screen.
  const changeViewPreferences = (patch: Partial<ProviderUiState>) => {
    if (patch.viewMode === "board") setTrail([]);
    onUiChange(patch);
  };

  const catalog = useCatalog(provider);
  // If a saved repo/team filter is no longer in the loaded catalog (for example after removing an extra repo), reset it.
  useEffect(() => {
    if (!catalog.isSuccess || ui.containerId === null) return;
    if (catalog.data.containers.some((c) => c.id === ui.containerId)) return;
    onUiChange(filtersForContainer(null, ui, catalog.data.labels, [], provider));
  }, [catalog.isSuccess, catalog.data, ui.containerId, provider]);
  const listIssues = useRpc(listIssuesRpc);
  const query = {
    provider,
    assigneeScope: ui.assigneeScope,
    search: useDebounced(search.trim(), SEARCH_DELAY_MS),
    containerId: ui.containerId,
    periodFilter: ui.period,
    labelName: ui.labelName,
    includeClosed: ui.showClosed,
    sortField: effectiveSort,
  };
  const issuesQuery = useInfiniteQuery({
    queryKey: [...issuesKey(provider), query],
    queryFn: ({ pageParam }) => listIssues({ ...query, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => (page.hasNextPage ? page.endCursor : null),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  // An issue updated between two page loads can appear on both. Sorting after the merge keeps the order across pages.
  const issues = useMemo(
    () =>
      sortIssues(
        mergeById(...(issuesQuery.data?.pages ?? []).map((page) => page.issues)),
        effectiveSort,
      ),
    [issuesQuery.data, effectiveSort],
  );

  // Stable, so the memoized cards do not re-render when the list changes.
  const selectIssue = useCallback((id: string) => setTrail([id]), []);
  const issueId = trail[trail.length - 1] ?? null;
  const split = !compact && effectiveViewMode === "list";
  const canClear =
    search !== "" || ui.containerId !== null || ui.period !== ANY || ui.labelName !== null || ui.showClosed;
  const clearFilters = () => {
    setSearch("");
    onUiChange(NO_FILTERS);
  };

  const noGitHubRepos =
    provider === "github" &&
    catalog.isSuccess &&
    catalog.data.containers.length === 0 &&
    query.search === "";

  const warningMessage = catalog.data?.warning ?? issuesQuery.data?.pages[0]?.warning ?? null;

  const collection = {
    theme,
    issues,
    selectedId: trail[0] ?? null,
    onSelect: selectIssue,
    hasNextPage: issuesQuery.hasNextPage,
    loadingMore: issuesQuery.isFetchingNextPage,
    onLoadMore: () => void issuesQuery.fetchNextPage(),
  };

  const results = issuesQuery.isPending ? (
    <Loading />
  ) : issues.length === 0 && !issuesQuery.isError ? (
    noGitHubRepos ? (
      <EmptyState
        theme={theme}
        icon="FolderGit2"
        title="No GitHub repositories in scope"
        message="Add a GitHub-backed project in Paseo, or add extra GitHub repositories in Connection settings."
        action={
          <Button
            theme={theme}
            size="sm"
            label="Open Connection settings"
            onPress={() => openSettings("connection")}
          />
        }
      />
    ) : (
      <EmptyState
        theme={theme}
        icon="Inbox"
        title="No issues found"
        message={
          canClear
            ? "Nothing matches your search and filters."
            : ui.assigneeScope === "mine"
              ? `No open issues are assigned to you. Switch to All to see your ${meta.containerPluralLabel.toLowerCase()}' issues.`
              : "There are no issues to show here."
        }
        action={canClear ? <Button theme={theme} size="sm" label="Clear filters" onPress={clearFilters} /> : undefined}
      />
    )
  ) : effectiveViewMode === "list" ? (
    <IssueListView {...collection} />
  ) : (
    <IssueBoardView {...collection} compact={compact} />
  );

  const browser = (
    <View style={{ flex: 1, minHeight: 0 }}>
      {issuesQuery.isError ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
          <ErrorBanner
            theme={theme}
            message={`Could not load issues: ${errorMessage(issuesQuery.error)}`}
            onRetry={() => void issuesQuery.refetch()}
          />
        </View>
      ) : null}
      {results}
    </View>
  );

  const detail =
    issueId === null ? null : (
      <IssueDetailView
        theme={theme}
        compact={compact}
        provider={provider}
        issueId={issueId}
        onBack={split && trail.length === 1 ? undefined : () => setTrail(trail.slice(0, -1))}
        onOpenIssue={(id) => setTrail([...trail, id])}
        onLaunch={setLaunchAction}
      />
    );

  const launching = issueId !== null && launchAction !== null;
  const browsing = !launching && (split || issueId === null);
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      {/* Hidden instead of unmounted, so going back keeps the scroll position. */}
      <View style={{ flex: 1, minHeight: 0, display: browsing ? "flex" : "none" }}>
        <Toolbar
          theme={theme}
          compact={compact}
          provider={provider}
          showProviderSwitcher={showProviderSwitcher}
          onProviderChange={onProviderChange}
          search={search}
          onSearchChange={setSearch}
          ui={ui}
          onUiChange={changeViewPreferences}
          refreshing={issuesQuery.isFetching}
          onRefresh={() => {
            void issuesQuery.refetch();
            void catalog.refetch();
          }}
          openSettings={openSettings}
        />
        <FilterBar
          theme={theme}
          provider={provider}
          catalog={catalog.data}
          ui={ui}
          onUiChange={changeViewPreferences}
          canClear={canClear}
          onClear={clearFilters}
        />
        {settings.error || catalog.isError || warningMessage ? (
          <View style={{ gap: 8, paddingHorizontal: 16, paddingBottom: 10 }}>
            {settings.error ? (
              <ErrorBanner
                theme={theme}
                tone="warning"
                message={`Could not read Issue Desk settings, so defaults are used: ${settings.error}`}
              />
            ) : null}
            {catalog.isError ? (
              <ErrorBanner
                theme={theme}
                tone="warning"
                message={`Could not load ${meta.containerPluralLabel.toLowerCase()} and labels: ${errorMessage(catalog.error)}`}
                onRetry={() => void catalog.refetch()}
              />
            ) : null}
            {warningMessage ? <ErrorBanner theme={theme} tone="warning" message={warningMessage} /> : null}
          </View>
        ) : null}
        <View style={{ height: 1, backgroundColor: theme.colors.border }} />
        {split ? (
          <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
            <View style={{ flex: 44, minWidth: 0, borderRightWidth: 1, borderRightColor: theme.colors.border }}>
              {browser}
            </View>
            <View style={{ flex: 56, minWidth: 0 }}>
              {launching ? null : detail ?? (
                <EmptyState
                  theme={theme}
                  icon="PanelRight"
                  title="No issue selected"
                  message="Choose an issue to read it here."
                />
              )}
            </View>
          </View>
        ) : (
          browser
        )}
      </View>
      {launching ? (
        <LaunchView
          key={issueId}
          theme={theme}
          compact={compact}
          hostId={host.id}
          navigation={navigation}
          provider={provider}
          issueId={issueId}
          action={launchAction}
          onActionChange={setLaunchAction}
          settings={settings}
          openSettings={openSettings}
          onBack={() => setLaunchAction(null)}
        />
      ) : split ? null : (
        detail
      )}
    </View>
  );
}

function IssueDesk(
  props: IssueDeskScreenProps & {
    settings: IssueDeskSettingsHandle;
    connection: { linear: ConnectionStatus; github: ConnectionStatus };
  },
) {
  const [uiSettings, changeUiSettings] = useViewPreferences(props.settings);
  const activeProvider = pickActiveProvider(props.connection, uiSettings.activeProvider);
  if (!activeProvider) {
    return <Onboarding theme={props.theme} compact={props.layout.compact} github={props.connection.github} />;
  }
  const showProviderSwitcher = props.connection.linear.connected && props.connection.github.connected;
  const providerUi = readProviderUi(uiSettings, activeProvider);
  return (
    <IssueDeskBody
      key={activeProvider}
      {...props}
      provider={activeProvider}
      showProviderSwitcher={showProviderSwitcher}
      onProviderChange={(next) => changeUiSettings({ ...uiSettings, activeProvider: next })}
      ui={providerUi}
      onUiChange={(patch) => changeUiSettings(writeProviderUi(uiSettings, activeProvider, patch))}
    />
  );
}

export function IssueDeskScreen(props: IssueDeskScreenProps) {
  const { theme } = props;
  const connection = useConnectionStatus();
  const settings = useIssueDeskSettings();
  if (connection.isError && !connection.data) {
    return (
      <View style={{ flex: 1, padding: 16, backgroundColor: theme.colors.surface0 }}>
        <ErrorBanner
          theme={theme}
          message={`Could not check the connection status: ${errorMessage(connection.error)}`}
          onRetry={() => void connection.refetch()}
        />
      </View>
    );
  }
  if (!connection.data || settings.loading) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <Loading />
      </View>
    );
  }
  if (!connection.data.linear.connected && !connection.data.github.connected) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <LayoutProvider compact={props.layout.compact}>
          <Onboarding theme={theme} compact={props.layout.compact} github={connection.data.github} />
        </LayoutProvider>
      </View>
    );
  }
  return (
    <LayoutProvider compact={props.layout.compact}>
      <IssueDesk {...props} settings={settings} connection={connection.data} />
    </LayoutProvider>
  );
}
