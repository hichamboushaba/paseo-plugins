import { FlatList, Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { DiffFile } from "../shared/contracts.js";
import { buildTree, type FileNode, flattenTree, type FolderNode, type TreeRow } from "./models/tree.js";
import { FILE_STATUS, IconButton, LineStats, toneColors, useTouchTargets } from "./parts.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";
import { contextMenuProps, setElementTitle } from "./web.js";

const NONE_COLLAPSED: ReadonlySet<string> = new Set();
const INDENT = 12;

export function FileTree({
  files,
  threadCounts,
  folderFilter,
  collapsedFolders,
  flat,
  contextMenuPath,
  onFlatChange,
  onToggleFolder,
  onFilterFolder,
  onSelectFile,
  onFileContextMenu,
  theme,
}: {
  files: DiffFile[];
  threadCounts: Record<string, number>;
  folderFilter: string | null;
  collapsedFolders: readonly string[];
  flat: boolean;
  contextMenuPath?: string | null;
  onFlatChange(flat: boolean): void;
  onToggleFolder(path: string): void;
  onFilterFolder(path: string | null): void;
  onSelectFile(path: string): void;
  onFileContextMenu?(file: DiffFile, point: { x: number; y: number }): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const rows = useMemo(
    () =>
      flattenTree(
        buildTree(files, threadCounts, query, flat),
        searching ? NONE_COLLAPSED : new Set(collapsedFolders),
      ),
    [files, threadCounts, query, flat, searching, collapsedFolders],
  );

  const renderRow = ({ item }: { item: TreeRow }) => {
    const hidden =
      folderFilter !== null && item.node.path !== folderFilter && !item.node.path.startsWith(`${folderFilter}/`);
    if (item.kind === "folder") {
      const active = item.node.path === folderFilter;
      return (
        <FolderRow
          node={item.node}
          depth={item.depth}
          open={item.open}
          active={active}
          // A folder above the filtered one still leads to it, so it stays readable.
          dimmed={hidden && !folderFilter.startsWith(`${item.node.path}/`)}
          touch={touch}
          p={p}
          onToggle={() => onToggleFolder(item.node.path)}
          onFilter={() => onFilterFolder(active ? null : item.node.path)}
        />
      );
    }
    return (
      <FileRow
        node={item.node}
        depth={item.depth}
        flat={flat}
        dimmed={hidden}
        menuActive={item.node.path === contextMenuPath}
        touch={touch}
        theme={theme}
        onPress={() => onSelectFile(item.node.path)}
        onContextMenu={onFileContextMenu}
      />
    );
  };

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 8 }}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Find file…"
          placeholderTextColor={p.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Find file"
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: Platform.OS === "web" ? 32 : 44,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: p.borderStrong,
            backgroundColor: p.surface2,
            color: p.foreground,
            paddingHorizontal: 12,
            paddingVertical: 6,
            fontSize: touch ? 16 : p.fontSize.sm,
          }}
        />
        <IconButton
          icon={flat ? "FolderTree" : "List"}
          label={flat ? "Group files by folder" : "List files without folders"}
          onPress={() => onFlatChange(!flat)}
          theme={theme}
        />
      </View>
      <FlatList
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={{ paddingHorizontal: 4, paddingBottom: 8 }}
        data={rows}
        extraData={`${folderFilter ?? ""}\0${contextMenuPath ?? ""}`}
        keyExtractor={(row: TreeRow) => row.key}
        renderItem={renderRow}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm, padding: 12 }}>
            {searching ? "No files match." : "No changed files."}
          </Text>
        }
      />
    </View>
  );
}

function FolderRow({
  node,
  depth,
  open,
  active,
  dimmed,
  touch,
  p,
  onToggle,
  onFilter,
}: {
  node: FolderNode;
  depth: number;
  open: boolean;
  active: boolean;
  dimmed: boolean;
  touch: boolean;
  p: Palette;
  onToggle(): void;
  onFilter(): void;
}) {
  const height = touch ? 44 : 26;
  const attachTitle = useCallback((el: View | null) => setElementTitle(el, node.path), [node.path]);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        height,
        paddingLeft: depth * INDENT,
        borderRadius: 6,
        backgroundColor: active ? p.selectBg : "transparent",
        opacity: dimmed ? 0.5 : 1,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${open ? "Collapse" : "Expand"} ${node.name}`}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={{ width: touch ? 40 : 22, height, alignItems: "center", justifyContent: "center" }}
      >
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={p.foregroundMuted} />
      </Pressable>
      <Pressable
        ref={attachTitle}
        accessibilityRole="button"
        accessibilityLabel={active ? `Stop filtering by ${node.name}` : `Show only files in ${node.name}`}
        accessibilityState={{ selected: active }}
        onPress={onFilter}
        style={{ flex: 1, minWidth: 0, height, flexDirection: "row", alignItems: "center", gap: 6, paddingRight: 8 }}
      >
        <Icon name={open ? "FolderOpen" : "Folder"} size={14} color={active ? p.infoText : p.foregroundMuted} />
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={{
            flex: 1,
            minWidth: 0,
            color: p.foreground,
            fontSize: touch ? p.fontSize.base : p.fontSize.sm,
            fontWeight: active ? "500" : "400",
          }}
        >
          {node.name}
        </Text>
        {open ? null : <ThreadCount count={node.threads} p={p} />}
        {active ? <Icon name="X" size={14} color={p.foreground} /> : null}
      </Pressable>
    </View>
  );
}

function FileRow({
  node,
  depth,
  flat,
  dimmed,
  menuActive,
  touch,
  theme,
  onPress,
  onContextMenu,
}: {
  node: FileNode;
  depth: number;
  flat: boolean;
  dimmed: boolean;
  menuActive: boolean;
  touch: boolean;
  theme: PluginTheme;
  onPress(): void;
  onContextMenu?(file: DiffFile, point: { x: number; y: number }): void;
}) {
  const p = palette(theme);
  const { file } = node;
  const status = FILE_STATUS[file.status];
  const baseName = node.path.slice(node.path.lastIndexOf("/") + 1);
  const tooltip = file.oldPath === null ? node.path : `${node.path} ← ${file.oldPath}`;
  const attachTitle = useCallback((el: View | null) => setElementTitle(el, tooltip), [tooltip]);
  const webMenuProps = useMemo(
    () => (onContextMenu ? contextMenuProps((point) => onContextMenu(file, point)) : {}),
    [file, onContextMenu],
  );
  return (
    <Pressable
      ref={attachTitle}
      accessibilityRole="button"
      accessibilityLabel={
        file.oldPath === null
          ? `${node.path}, ${status.label}`
          : `${node.path}, renamed from ${file.oldPath}`
      }
      onPress={onPress}
      onLongPress={touch && onContextMenu ? () => onContextMenu(file, { x: 0, y: 0 }) : undefined}
      {...webMenuProps}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: touch ? 44 : 26,
        paddingLeft: depth * INDENT + (flat ? 6 : touch ? 40 : 22),
        paddingRight: 8,
        borderRadius: 6,
        backgroundColor: menuActive || pressed ? p.surface2 : "transparent",
        opacity: dimmed ? 0.5 : 1,
      })}
    >
      <Text
        style={{
          width: 12,
          textAlign: "center",
          color: toneColors(p, status.tone).foreground,
          fontFamily: p.mono,
          fontSize: p.fontSize.sm,
          fontWeight: "500",
        }}
      >
        {status.letter}
      </Text>
      <Text
        numberOfLines={1}
        ellipsizeMode={flat ? "head" : "middle"}
        style={{ flex: 1, minWidth: 0, color: p.foreground, fontSize: touch ? p.fontSize.base : p.fontSize.sm }}
      >
        {flat ? node.path : baseName}
      </Text>
      <LineStats additions={file.additions} deletions={file.deletions} theme={theme} />
      <ThreadCount count={node.threads} p={p} />
    </Pressable>
  );
}

function ThreadCount({ count, p }: { count: number; p: Palette }) {
  if (count === 0) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}>
      <Icon name="MessageSquare" size={14} color={p.infoText} />
      <Text style={{ color: p.infoText, fontSize: p.fontSize.sm }}>{count}</Text>
    </View>
  );
}
