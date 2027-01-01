import { FlatList } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { View } from "react-native";
import type { IssueSummary } from "../shared/types.js";
import { computeStatusTabs, filterIssuesByStatusTab } from "./helpers.js";
import { Button, IssueCard, Muted, type PluginTheme, StatusTabStrip } from "./ui.js";

export interface IssueCollectionProps {
  theme: PluginTheme;
  issues: readonly IssueSummary[];
  selectedId: string | null;
  onSelect: (issueId: string) => void;
  hasNextPage: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}

/** Counts only cover loaded issues, so say how many that is while Linear has more. */
export function LoadMore({
  theme,
  loadedCount,
  hasNextPage,
  loadingMore,
  onLoadMore,
}: Pick<IssueCollectionProps, "theme" | "hasNextPage" | "loadingMore" | "onLoadMore"> & { loadedCount: number }) {
  if (!hasNextPage) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, padding: 12 }}>
      <Muted theme={theme}>{`${loadedCount} loaded`}</Muted>
      <Button theme={theme} size="sm" label="Load more" loading={loadingMore} onPress={onLoadMore} />
    </View>
  );
}

export function IssueListView({ theme, issues, selectedId, onSelect, ...paging }: IssueCollectionProps) {
  const [chosenTab, setChosenTab] = useState<string | null>(null);
  const tabs = useMemo(() => computeStatusTabs(issues), [issues]);
  // A refresh or another filter can remove the chosen state.
  const activeTab = tabs.some((tab) => tab.stateName === chosenTab) ? chosenTab : null;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {issues.length > 0 ? (
        <StatusTabStrip theme={theme} tabs={tabs} active={activeTab} onChange={setChosenTab} />
      ) : null}
      <FlatList
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 24 }}
        data={filterIssuesByStatusTab(issues, activeTab)}
        extraData={selectedId}
        keyExtractor={(issue) => issue.id}
        renderItem={({ item }) => (
          <IssueCard
            theme={theme}
            issue={item}
            showState
            selected={item.id === selectedId}
            onSelect={onSelect}
          />
        )}
        ListFooterComponent={<LoadMore theme={theme} loadedCount={issues.length} {...paging} />}
      />
    </View>
  );
}
