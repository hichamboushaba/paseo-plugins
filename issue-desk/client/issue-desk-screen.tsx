import { openExternalUrl, type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { PROVIDER_ICONS } from "../shared/icon.js";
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
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorBanner,
  Field,
  FieldClearButton,
  FieldLabel,
  FilterPicker,
  Glyph,
  IconButton,
  InlineLoading,
  LayoutProvider,
  Muted,
  type PluginTheme,
  SegmentedControl,
  sizes,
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

function ConnectCard({
  theme,
  compact,
  provider,
  note,
  badge,
  children,
}: {
  theme: PluginTheme;
  compact: boolean;
  provider: ProviderId;
  note: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  const sz = sizes(theme);
  return (
    <View style={compact ? { width: "100%" } : { flexGrow: 1, flexShrink: 1, flexBasis: 340, maxWidth: 440 }}>
      <Card theme={theme}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 4 }}>
          <View
            style={{
              width: 36,
              height: 36,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 8,
              backgroundColor: theme.colors.surface2,
            }}
          >
            <Glyph icon={PROVIDER_ICONS[provider]} size={20} color={theme.colors.foreground} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              accessibilityRole="header"
              style={{ color: theme.colors.foreground, fontSize: sz.lg, lineHeight: sz.lg * 1.35, fontWeight: "500" }}
            >
              {PROVIDER_META[provider].label}
            </Text>
            <Muted theme={theme}>{note}</Muted>
          </View>
          {badge}
        </View>
        {children}
      </Card>
    </View>
  );
}

/** A secret, the button that saves it, and where to create one. */
function KeyForm({
  theme,
  provider,
  label,
  placeholder,
  submitLabel,
  primary,
  createLabel,
  createUrl,
}: {
  theme: PluginTheme;
  provider: ProviderId;
  label: string;
  placeholder: string;
  submitLabel: string;
  primary: boolean;
  createLabel: string;
  createUrl: string;
}) {
  const [key, setKey] = useState("");
  const save = useSaveApiKey();
  const submit = () => {
    if (key.trim()) save.mutate({ provider, apiKey: key });
  };
  return (
    <>
      <View style={{ gap: 6 }}>
        <FieldLabel theme={theme}>{label}</FieldLabel>
        <Field
          theme={theme}
          value={key}
          onChangeText={setKey}
          onSubmitEditing={submit}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={placeholder}
          accessibilityLabel={label}
        />
      </View>
      {save.isError ? <ErrorBanner theme={theme} message={errorMessage(save.error)} /> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Button
          theme={theme}
          variant={primary ? "primary" : "secondary"}
          label={submitLabel}
          disabled={key.trim() === ""}
          loading={save.isPending}
          onPress={submit}
        />
        <Button
          theme={theme}
          variant="subtle"
          icon="ExternalLink"
          label={createLabel}
          onPress={() => void openExternalUrl(createUrl)}
        />
      </View>
    </>
  );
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
  const sz = sizes(theme);
  const enableGh = useEnableGhCli();
  const rule = <View style={{ flex: 1, height: 1, backgroundColor: theme.colors.border }} />;

  return (
    <ScrollView
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        gap: 24,
        padding: compact ? 16 : 32,
      }}
    >
      <View style={{ maxWidth: 460, gap: 8 }}>
        <Text
          accessibilityRole="header"
          style={{
            color: theme.colors.foreground,
            fontSize: sz.xl,
            lineHeight: sz.xl * 1.35,
            fontWeight: "600",
            textAlign: "center",
          }}
        >
          Connect your issues
        </Text>
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: sz.base,
            lineHeight: sz.base * 1.5,
            textAlign: "center",
          }}
        >
          Browse issues and start agents on them without leaving Paseo. Connect one now and add the other later in Settings.
        </Text>
      </View>

      <View
        style={{
          width: "100%",
          maxWidth: 896,
          flexDirection: compact ? "column" : "row",
          flexWrap: compact ? "nowrap" : "wrap",
          justifyContent: "center",
          gap: 16,
        }}
      >
        <ConnectCard theme={theme} compact={compact} provider="linear" note="Uses a personal API key">
          <KeyForm
            theme={theme}
            provider="linear"
            label="Linear API key"
            placeholder="lin_api_…"
            submitLabel="Connect Linear"
            primary
            createLabel="Create a key"
            createUrl="https://linear.app/settings/account/security"
          />
          <Muted theme={theme}>Or set `LINEAR_API_KEY` for the Paseo daemon.</Muted>
        </ConnectCard>

        <ConnectCard
          theme={theme}
          compact={compact}
          provider="github"
          note={github.cliAvailable ? "Uses your GitHub CLI login or a token" : "Uses a personal access token"}
          badge={github.cliAvailable ? <Badge theme={theme} label="CLI found" tone="success" /> : undefined}
        >
          {github.cliAvailable ? (
            <>
              {github.error ? <ErrorBanner theme={theme} tone="warning" message={github.error} /> : null}
              {enableGh.isError ? <ErrorBanner theme={theme} message={errorMessage(enableGh.error)} /> : null}
              <View style={{ flexDirection: "row" }}>
                <Button
                  theme={theme}
                  variant="primary"
                  icon="Terminal"
                  label="Use GitHub CLI login"
                  grow
                  loading={enableGh.isPending}
                  onPress={() => enableGh.mutate()}
                />
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                {rule}
                <Muted theme={theme}>or use a token</Muted>
                {rule}
              </View>
            </>
          ) : null}
          <KeyForm
            theme={theme}
            provider="github"
            label="GitHub token"
            placeholder="ghp_… or github_pat_…"
            submitLabel="Connect with token"
            primary={!github.cliAvailable}
            createLabel="Create a token"
            createUrl="https://github.com/settings/tokens"
          />
          <Muted theme={theme}>
            Private repositories need the `repo` scope. Or set `GH_TOKEN` or `GITHUB_TOKEN` for the Paseo daemon.
          </Muted>
        </ConnectCard>
      </View>
      <Muted theme={theme}>Keys and tokens are stored on this Paseo host.</Muted>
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
  const switcher = showProviderSwitcher ? (
    <SegmentedControl<ProviderId>
      theme={theme}
      label="Issue source"
      value={provider}
      options={[
        { value: "linear", label: "Linear", icon: PROVIDER_ICONS.linear },
        { value: "github", label: "GitHub", icon: PROVIDER_ICONS.github },
      ]}
      onChange={onProviderChange}
    />
  ) : null;
  const searchField = (
    <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 220, maxWidth: compact ? undefined : 340, justifyContent: "center" }}>
      <Field
        theme={theme}
        value={search}
        onChangeText={onSearchChange}
        placeholder={provider === "github" ? "Search issues or owner/repo#123" : "Search issues"}
        accessibilityLabel="Search issues"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        style={{ paddingLeft: 36, paddingRight: 36 }}
      />
      <View pointerEvents="none" style={{ position: "absolute", left: 13 }}>
        <Icon name="Search" size={15} color={theme.colors.foregroundMuted} />
      </View>
      {search.length > 0 ? <FieldClearButton theme={theme} onPress={() => onSearchChange("")} /> : null}
    </View>
  );
  const scope = (
    <SegmentedControl<AssigneeScope>
      theme={theme}
      label="Assignee"
      value={ui.assigneeScope}
      options={SCOPES}
      onChange={(assigneeScope) => onUiChange({ assigneeScope })}
    />
  );
  const view = meta.supportsBoard ? (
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
  ) : null;
  const actions = (
    <View style={{ flexDirection: "row", gap: 2 }}>
      <IconButton theme={theme} icon="RefreshCw" label="Refresh" disabled={refreshing} compact={compact} onPress={onRefresh} />
      <IconButton theme={theme} icon="Settings" label="Issue Desk settings" compact={compact} onPress={() => openSettings("connection")} />
    </View>
  );
  const row = { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 } as const;

  if (compact) {
    return (
      <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 12 }}>
        <View style={{ ...row, flexWrap: "nowrap", justifyContent: "space-between" }}>
          {switcher ?? searchField}
          {actions}
        </View>
        {switcher ? <View style={{ flexDirection: "row" }}>{searchField}</View> : null}
        <View style={row}>
          {scope}
          {view}
        </View>
      </View>
    );
  }
  return (
    <View style={{ ...row, paddingHorizontal: 16, paddingTop: 12 }}>
      {switcher}
      {searchField}
      {scope}
      <View style={{ flex: 1 }} />
      {view}
      {actions}
    </View>
  );
}

/** Joins lists and keeps one entry per id; a later list wins when ids repeat. */
function mergeById<T extends { id: string }>(...lists: T[][]): T[] {
  return [...new Map(lists.flat().map((item) => [item.id, item])).values()];
}

function FilterBar({
  theme,
  compact,
  provider,
  catalog,
  ui,
  onUiChange,
  canClear,
  onClear,
}: {
  theme: PluginTheme;
  compact: boolean;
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
      contentContainerStyle={{ flexGrow: 1, alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 10 }}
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
      {canClear ? (
        <Button theme={theme} inline variant="subtle" size="sm" label="Clear filters" onPress={onClear} />
      ) : null}
      {/* What to show is on the left and how to show it on the right, when there is room. */}
      {compact ? null : <View style={{ flexGrow: 1 }} />}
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
          compact={compact}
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
