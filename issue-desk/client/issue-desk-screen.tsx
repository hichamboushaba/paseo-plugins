import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { listIssuesRpc } from "../shared/rpc.js";
import type { IssueDeskSettings } from "../shared/settings.js";
import { sortIssues } from "../shared/sort.js";
import type { AssigneeScope, FilterCatalog, LaunchAction, SortField, ViewMode } from "../shared/types.js";
import { IssueBoardView } from "./board-view.js";
import {
  ISSUES_KEY,
  useCatalog,
  useConnectionStatus,
  useIssueDeskSettings,
  type IssueDeskSettingsHandle,
  useSaveApiKey,
  useTeamFacets,
} from "./data.js";
import { cycleLabel, errorMessage } from "./helpers.js";
import { IssueDetailView } from "./issue-detail.js";
import { LaunchView } from "./launch-view.js";
import { IssueListView } from "./list-view.js";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorBanner,
  fieldStyle,
  FilterPicker,
  IconButton,
  Muted,
  type PickerOption,
  type PluginTheme,
  SegmentedControl,
} from "./ui.js";

export type IssueDeskScreenProps = PluginScreenProps & { openSettings: (id: string) => void };

type UiSettings = IssueDeskSettings["ui"];

const ANY = "any";
const SEARCH_DELAY_MS = 300;

const SCOPES: readonly { value: AssigneeScope; label: string }[] = [
  { value: "mine", label: "Mine" },
  { value: "all", label: "All" },
  { value: "unassigned", label: "Unassigned" },
];

const SORTS: readonly { value: SortField; label: string }[] = [
  { value: "updated", label: "Updated" },
  { value: "priority", label: "Priority" },
  { value: "due", label: "Due" },
  { value: "created", label: "Created" },
];

const RELATIVE_CYCLES: readonly PickerOption[] = [
  { value: ANY, label: "Any" },
  { value: "current", label: "Current" },
  { value: "next", label: "Next" },
  { value: "previous", label: "Previous" },
  { value: "none", label: "No cycle" },
];

interface Filters {
  teamId: string | null;
  cycle: string;
  labelId: string | null;
}

const NO_FILTERS: Filters = { teamId: null, cycle: ANY, labelId: null };

function useDebounced(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * View preferences change at once here and are saved behind. Only the user's own changes are saved:
 * writing back every difference would make two open clients overwrite each other forever.
 */
function useViewPreferences(settings: IssueDeskSettingsHandle) {
  const [local, setLocal] = useState<UiSettings | null>(null);
  const [unsaved, setUnsaved] = useState<UiSettings | null>(null);
  const { canSave, update } = settings;
  useEffect(() => {
    if (!unsaved || !canSave) return;
    setUnsaved(null);
    void update((current) => ({ ...current, ui: unsaved }));
  }, [unsaved, canSave, update]);
  const ui = local ?? settings.values.ui;
  const change = (patch: Partial<UiSettings>) => {
    const next = { ...ui, ...patch };
    setLocal(next);
    setUnsaved(next);
  };
  return [ui, change] as const;
}

function Onboarding({ theme }: { theme: PluginTheme }) {
  const [apiKey, setApiKey] = useState("");
  const save = useSaveApiKey();
  const submit = () => {
    if (apiKey.trim()) save.mutate(apiKey);
  };
  return (
    <ScrollView
      style={{ flex: 1 }}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 16 }}
    >
      <View style={{ width: "100%", maxWidth: 480, alignSelf: "center" }}>
        <Card theme={theme} title="Connect Linear">
          <Muted theme={theme}>
            Connect with a Linear personal API key. Create one in Linear under Settings, Security and access, then paste it here. It is stored on this Paseo host.
          </Muted>
          <TextInput
            value={apiKey}
            onChangeText={setApiKey}
            onSubmitEditing={submit}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="lin_api_…"
            placeholderTextColor={theme.colors.foregroundMuted}
            accessibilityLabel="Linear API key"
            style={fieldStyle(theme)}
          />
          {save.isError ? <ErrorBanner theme={theme} message={errorMessage(save.error)} /> : null}
          <Button
            theme={theme}
            variant="primary"
            label="Connect"
            disabled={apiKey.trim() === ""}
            loading={save.isPending}
            onPress={submit}
          />
          <Muted theme={theme}>
            You can set the LINEAR_API_KEY environment variable for the Paseo daemon instead.
          </Muted>
        </Card>
      </View>
    </ScrollView>
  );
}

function Toolbar({
  theme,
  compact,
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
  search: string;
  onSearchChange: (value: string) => void;
  ui: UiSettings;
  onUiChange: (patch: Partial<UiSettings>) => void;
  refreshing: boolean;
  onRefresh: () => void;
  openSettings: (id: string) => void;
}) {
  const actions = (
    <View style={{ flexDirection: "row" }}>
      <IconButton theme={theme} icon="RefreshCw" label="Refresh" disabled={refreshing} onPress={onRefresh} />
      <IconButton theme={theme} icon="Settings" label="Linear settings" onPress={() => openSettings("connection")} />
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
        paddingTop: compact ? 12 : 14,
      }}
    >
      <View style={{ flexGrow: 1, flexBasis: 220, justifyContent: "center" }}>
        <TextInput
          value={search}
          onChangeText={onSearchChange}
          placeholder="Search issues"
          placeholderTextColor={theme.colors.foregroundMuted}
          accessibilityLabel="Search issues"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={{ ...fieldStyle(theme), backgroundColor: theme.colors.surface1, paddingLeft: 34 }}
        />
        <View pointerEvents="none" style={{ position: "absolute", left: 11 }}>
          <Icon name="Search" size={15} color={theme.colors.foregroundMuted} />
        </View>
      </View>
      {compact ? actions : null}
      <SegmentedControl<AssigneeScope>
        theme={theme}
        label="Assignee"
        value={ui.assigneeScope}
        options={SCOPES}
        onChange={(assigneeScope) => onUiChange({ assigneeScope })}
      />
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
  catalog,
  filters,
  onFiltersChange,
  ui,
  onUiChange,
  canClear,
  onClear,
}: {
  theme: PluginTheme;
  catalog: FilterCatalog | undefined;
  filters: Filters;
  onFiltersChange: (filters: Filters) => void;
  ui: UiSettings;
  onUiChange: (patch: Partial<UiSettings>) => void;
  canClear: boolean;
  onClear: () => void;
}) {
  const { teamId } = filters;
  // The catalog covers the viewer's teams and workspace labels. Picking any other team loads its own cycles and labels.
  const facets = useTeamFacets(teamId);
  const cycles = mergeById(catalog?.cycles ?? [], facets.data?.cycles ?? []);
  const allLabels = mergeById(catalog?.labels ?? [], facets.data?.labels ?? []);
  const teamCycles = teamId ? cycles.filter((cycle) => cycle.teamId === teamId) : [];
  const labels = allLabels.filter((label) => !teamId || !label.teamId || label.teamId === teamId);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 10 }}
    >
      <FilterPicker
        theme={theme}
        title="Team"
        value={teamId ?? ANY}
        defaultValue={ANY}
        options={[
          { value: ANY, label: "All teams" },
          ...(catalog?.teams ?? []).map((team) => ({
            value: team.id,
            label: team.name,
            detail: team.isMember ? `Your team · ${team.key}` : team.key,
          })),
        ]}
        onChange={(value) => {
          const nextTeam = value === ANY ? null : value;
          const labelTeam = allLabels.find((label) => label.id === filters.labelId)?.teamId;
          onFiltersChange({
            teamId: nextTeam,
            // A specific cycle or a team label finds nothing in another team.
            cycle: RELATIVE_CYCLES.some((cycle) => cycle.value === filters.cycle) ? filters.cycle : ANY,
            labelId: nextTeam && labelTeam && labelTeam !== nextTeam ? null : filters.labelId,
          });
        }}
      />
      <FilterPicker
        theme={theme}
        title="Cycle"
        value={filters.cycle}
        defaultValue={ANY}
        options={[...RELATIVE_CYCLES, ...teamCycles.map((cycle) => ({ value: `cycle:${cycle.id}`, label: cycleLabel(cycle) }))]}
        onChange={(cycle) => onFiltersChange({ ...filters, cycle })}
      />
      <FilterPicker
        theme={theme}
        title="Label"
        value={filters.labelId ?? ANY}
        defaultValue={ANY}
        options={[
          { value: ANY, label: "Any label" },
          ...labels.map((label) => ({
            value: label.id,
            label: label.name,
            leading: <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: label.color }} />,
          })),
        ]}
        onChange={(value) => onFiltersChange({ ...filters, labelId: value === ANY ? null : value })}
      />
      <FilterPicker
        theme={theme}
        title="Sort"
        value={ui.sortField}
        defaultValue="updated"
        showDefault
        options={SORTS}
        onChange={(value) => {
          const sort = SORTS.find((option) => option.value === value);
          if (sort) onUiChange({ sortField: sort.value });
        }}
      />
      <Chip
        theme={theme}
        role="checkbox"
        label="Show closed"
        selected={ui.showClosed}
        onPress={() => onUiChange({ showClosed: !ui.showClosed })}
      />
      {canClear ? <Chip theme={theme} label="Clear filters" trailingIcon="X" onPress={onClear} /> : null}
    </ScrollView>
  );
}

function IssueDesk({
  theme,
  layout,
  host,
  navigation,
  openSettings,
  settings,
}: IssueDeskScreenProps & { settings: IssueDeskSettingsHandle }) {
  const { compact } = layout;
  const [ui, changeUi] = useViewPreferences(settings);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // The last entry is the open issue. Earlier ones are the issues it was reached from.
  const [trail, setTrail] = useState<readonly string[]>([]);
  const [launchAction, setLaunchAction] = useState<LaunchAction | null>(null);
  // Board has no split view, so an open issue from List would take over the whole screen.
  const changeViewPreferences = (patch: Partial<UiSettings>) => {
    if (patch.viewMode === "board") setTrail([]);
    changeUi(patch);
  };

  const catalog = useCatalog();
  const listIssues = useRpc(listIssuesRpc);
  const query = {
    assigneeScope: ui.assigneeScope,
    search: useDebounced(search.trim(), SEARCH_DELAY_MS),
    teamId: filters.teamId,
    cycleFilter: filters.cycle,
    labelId: filters.labelId,
    includeClosed: ui.showClosed,
    sortField: ui.sortField,
  };
  const issuesQuery = useInfiniteQuery({
    queryKey: [...ISSUES_KEY, query],
    queryFn: ({ pageParam }) => listIssues({ ...query, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => (page.hasNextPage ? page.endCursor : null),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  // An issue updated between two page loads can appear on both. Sorting after the merge keeps the order across pages.
  const issues = sortIssues(
    [
      ...new Map((issuesQuery.data?.pages ?? []).flatMap((page) => page.issues).map((issue) => [issue.id, issue])).values(),
    ],
    query.sortField,
  );

  const issueId = trail[trail.length - 1] ?? null;
  const split = !compact && ui.viewMode === "list";
  const canClear = search !== "" || filters.teamId !== null || filters.cycle !== ANY || filters.labelId !== null;
  const clearFilters = () => {
    setSearch("");
    setFilters(NO_FILTERS);
  };

  const collection = {
    theme,
    issues,
    selectedId: trail[0] ?? null,
    onSelect: (id: string) => setTrail([id]),
    hasNextPage: issuesQuery.hasNextPage,
    loadingMore: issuesQuery.isFetchingNextPage,
    onLoadMore: () => void issuesQuery.fetchNextPage(),
  };

  const results = issuesQuery.isPending ? (
    <Loading />
  ) : issues.length === 0 && !issuesQuery.isError ? (
    <EmptyState
      theme={theme}
      icon="Inbox"
      title="No issues found"
      message={
        canClear
          ? "Nothing matches your search and filters."
          : ui.assigneeScope === "mine"
            ? "No open issues are assigned to you. Switch to All to see your teams' issues."
            : "There are no issues to show here."
      }
      action={canClear ? <Button theme={theme} size="sm" label="Clear filters" onPress={clearFilters} /> : undefined}
    />
  ) : ui.viewMode === "list" ? (
    <IssueListView {...collection} />
  ) : (
    <IssueBoardView {...collection} compact={compact} />
  );

  const browser = (
    <View style={{ flex: 1, minHeight: 0 }}>
      {issuesQuery.isError ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 4 }}>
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
          catalog={catalog.data}
          filters={filters}
          onFiltersChange={setFilters}
          ui={ui}
          onUiChange={changeViewPreferences}
          canClear={canClear}
          onClear={clearFilters}
        />
        {settings.error || catalog.isError ? (
          <View style={{ gap: 8, paddingHorizontal: 16, paddingBottom: 8 }}>
            {settings.error ? (
              <ErrorBanner
                theme={theme}
                tone="warning"
                message={`Could not read Linear plugin settings, so defaults are used: ${settings.error}`}
              />
            ) : null}
            {catalog.isError ? (
              <ErrorBanner
                theme={theme}
                tone="warning"
                message={`Could not load teams, cycles and labels: ${errorMessage(catalog.error)}`}
                onRetry={() => void catalog.refetch()}
              />
            ) : null}
          </View>
        ) : null}
        {split ? (
          <View
            style={{
              flex: 1,
              minHeight: 0,
              flexDirection: "row",
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
            }}
          >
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

export function IssueDeskScreen(props: IssueDeskScreenProps) {
  const { theme } = props;
  const connection = useConnectionStatus();
  const settings = useIssueDeskSettings();
  if (connection.isError && !connection.data) {
    return (
      <View style={{ flex: 1, padding: 16, backgroundColor: theme.colors.surface0 }}>
        <ErrorBanner
          theme={theme}
          message={`Could not check the Linear connection: ${errorMessage(connection.error)}`}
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
  if (!connection.data.connected) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <Onboarding theme={theme} />
      </View>
    );
  }
  return <IssueDesk {...props} settings={settings} />;
}
