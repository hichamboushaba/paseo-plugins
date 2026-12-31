import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import type { DiffFile } from "../shared/contracts.js";
import { buildTree, type FileNode, type FolderNode, type TreeNode } from "./models/tree.js";
import { SegmentedPill, StatusBadge } from "./parts.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";

const STATUS_LETTER: Record<DiffFile["status"], string> = {
  added: "A",
  modified: "M",
  deleted: "D",
  renamed: "R",
  untracked: "?",
};

const FLAT_OPTIONS = [
  { value: "folder", label: "Folder" },
  { value: "flat", label: "Flat" },
];

interface TreeContext {
  theme: PluginTheme;
  flat: boolean;
  collapsed: ReadonlySet<string>;
  selectedPath: string | null;
  onToggleFolder(path: string): void;
  onSelectFile(path: string): void;
}

export function FileTree({
  files,
  threadCounts,
  selectedPath,
  collapsedFolders,
  flat,
  onFlatChange,
  onToggleFolder,
  onSelectFile,
  theme,
}: {
  files: DiffFile[];
  threadCounts: Record<string, number>;
  selectedPath: string | null;
  collapsedFolders: readonly string[];
  flat: boolean;
  onFlatChange(flat: boolean): void;
  onToggleFolder(path: string): void;
  onSelectFile(path: string): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const [filter, setFilter] = useState("");
  const nodes = useMemo(
    () => buildTree(files, threadCounts, filter, flat),
    [files, threadCounts, filter, flat],
  );
  const collapsed = useMemo(() => new Set(collapsedFolders), [collapsedFolders]);
  const ctx: TreeContext = { theme, flat, collapsed, selectedPath, onToggleFolder, onSelectFile };

  return (
    <View style={{ flex: 1, minHeight: 0, minWidth: 0, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
        <TextInput
          value={filter}
          onChangeText={setFilter}
          placeholder="Filter files"
          placeholderTextColor={p.foregroundMuted}
          style={{
            flex: 1,
            minWidth: 0,
            backgroundColor: p.surface2,
            color: p.foreground,
            borderRadius: 8,
            paddingHorizontal: 10,
            paddingVertical: 6,
            fontSize: p.fontSize.sm,
          }}
        />
        <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.xs, flexShrink: 0 }}>{`${files.length} files`}</Text>
      </View>
      <SegmentedPill
        options={FLAT_OPTIONS}
        value={flat ? "flat" : "folder"}
        onChange={(value) => onFlatChange(value === "flat")}
        theme={theme}
      />
      <ScrollView style={{ flex: 1, minHeight: 0 }}>
        <TreeNodes nodes={nodes} depth={0} ctx={ctx} />
      </ScrollView>
    </View>
  );
}

function TreeNodes({ nodes, depth, ctx }: { nodes: TreeNode[]; depth: number; ctx: TreeContext }) {
  return (
    <View>
      {nodes.map((node) =>
        node.kind === "folder" ? (
          <FolderRow key={`folder:${node.path}`} node={node} depth={depth} ctx={ctx} />
        ) : (
          <FileRow key={`file:${node.path}`} node={node} depth={depth} ctx={ctx} />
        ),
      )}
    </View>
  );
}

function FolderRow({ node, depth, ctx }: { node: FolderNode; depth: number; ctx: TreeContext }) {
  const p = palette(ctx.theme);
  const open = !ctx.collapsed.has(node.path);
  const toggle = () => ctx.onToggleFolder(node.path);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={node.name}
        onPress={toggle}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingLeft: 8 + depth * 14,
          paddingRight: 8,
          paddingVertical: 4,
        }}
      >
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={13} color={p.foregroundMuted} />
        <Icon name="Folder" size={13} color={p.foregroundMuted} />
        <Text numberOfLines={1} style={{ flex: 1, color: p.foreground, fontSize: p.fontSize.sm }}>
          {node.name}
        </Text>
        <Counts additions={node.additions} deletions={node.deletions} p={p} />
        {node.threads > 0 ? (
          <StatusBadge tone="accent" icon="MessageSquare" label={String(node.threads)} theme={ctx.theme} />
        ) : null}
      </Pressable>
      {open ? <TreeNodes nodes={node.children} depth={depth + 1} ctx={ctx} /> : null}
    </View>
  );
}

function FileRow({ node, depth, ctx }: { node: FileNode; depth: number; ctx: TreeContext }) {
  const p = palette(ctx.theme);
  const selected = ctx.selectedPath === node.path;
  const select = () => ctx.onSelectFile(node.path);
  const label = ctx.flat ? node.path : node.path.slice(node.path.lastIndexOf("/") + 1);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={node.path}
      accessibilityState={{ selected }}
      onPress={select}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingLeft: 8 + depth * 14 + 14,
        paddingRight: 8,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: selected ? p.surface2 : "transparent",
      }}
    >
      <Text
        style={{
          width: 12,
          textAlign: "center",
          color: statusColor(p, node.file.status),
          fontFamily: p.mono,
          fontSize: p.fontSize.xs,
          fontWeight: "600",
        }}
      >
        {STATUS_LETTER[node.file.status]}
      </Text>
      <Text numberOfLines={1} style={{ flex: 1, color: p.foreground, fontSize: p.fontSize.sm }}>
        {label}
      </Text>
      <Counts additions={node.file.additions} deletions={node.file.deletions} p={p} />
      {node.threads > 0 ? (
        <StatusBadge tone="accent" icon="MessageSquare" label={String(node.threads)} theme={ctx.theme} />
      ) : null}
    </Pressable>
  );
}

function Counts({ additions, deletions, p }: { additions: number; deletions: number; p: Palette }) {
  return (
    <View style={{ flexDirection: "row", gap: 4 }}>
      <Text style={{ color: p.statusSuccess, fontSize: p.fontSize.xs, fontVariant: ["tabular-nums"] }}>
        {`+${additions}`}
      </Text>
      <Text style={{ color: p.statusDanger, fontSize: p.fontSize.xs, fontVariant: ["tabular-nums"] }}>
        {`-${deletions}`}
      </Text>
    </View>
  );
}

function statusColor(p: Palette, status: DiffFile["status"]): string {
  switch (status) {
    case "added":
    case "untracked":
      return p.statusSuccess;
    case "modified":
      return p.statusWarning;
    case "deleted":
      return p.statusDanger;
    case "renamed":
      return p.infoText;
  }
}
