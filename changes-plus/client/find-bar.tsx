import { Icon } from "@getpaseo/plugin/client/ui";
import type { Ref } from "react";
import { Platform, Text, TextInput, View } from "react-native";
import { IconButton, useTouchTargets } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";
import { isEscapeKey, isFindKey, isFindNextKey } from "./web.js";

export interface FindBarProps {
  query: string;
  matchCount: number;
  activeIndex: number;
  inputRef: Ref<TextInput>;
  theme: PluginTheme;
  onChangeQuery(query: string): void;
  onNext(): void;
  onPrev(): void;
  onClose(): void;
  onRefocus(): void;
}

export function FindBar({
  query,
  matchCount,
  activeIndex,
  inputRef,
  theme,
  onChangeQuery,
  onNext,
  onPrev,
  onClose,
  onRefocus,
}: FindBarProps) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const hasMatches = matchCount > 0;
  const counter = query.length === 0 ? "" : hasMatches ? `${activeIndex + 1} / ${matchCount}` : "No matches";

  const handleKeyDown = (event: unknown) => {
    const web = event as {
      key?: string;
      shiftKey?: boolean;
      isComposing?: boolean;
      keyCode?: number;
      nativeEvent?: { key?: string; shiftKey?: boolean; isComposing?: boolean; keyCode?: number };
      preventDefault?(): void;
      stopPropagation?(): void;
    };
    const native = web.nativeEvent ?? web;
    if (web.isComposing === true || native.isComposing === true || native.keyCode === 229) return;
    if (isFindKey(event)) {
      web.preventDefault?.();
      web.stopPropagation?.();
      onRefocus();
      return;
    }
    const nav = isFindNextKey(event);
    if (nav !== null) {
      web.preventDefault?.();
      web.stopPropagation?.();
      if (nav === "prev") onPrev();
      else onNext();
      return;
    }
    if (isEscapeKey(event)) {
      web.preventDefault?.();
      web.stopPropagation?.();
      onClose();
      return;
    }
    if (native.key === "Enter") {
      web.preventDefault?.();
      web.stopPropagation?.();
      if (web.shiftKey === true || native.shiftKey === true) onPrev();
      else onNext();
    }
  };

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderBottomWidth: 1,
        borderBottomColor: p.border,
        backgroundColor: p.surface1,
      }}
    >
      <View
        style={{
          flex: 1,
          minWidth: 0,
          maxWidth: touch ? undefined : 320,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: Platform.OS === "web" ? 32 : 44,
          paddingHorizontal: 10,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: p.borderStrong,
          backgroundColor: p.surface2,
        }}
      >
        <Icon name="Search" size={14} color={p.foregroundMuted} />
        <TextInput
          ref={inputRef}
          value={query}
          onChangeText={onChangeQuery}
          placeholder="Find in diff…"
          placeholderTextColor={p.foregroundMuted}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          blurOnSubmit={false}
          onSubmitEditing={Platform.OS === "web" ? undefined : onNext}
          onKeyPress={Platform.OS === "web" ? handleKeyDown : undefined}
          style={{
            flex: 1,
            minWidth: 0,
            paddingVertical: 0,
            color: p.foreground,
            fontSize: p.fontSize.sm,
            ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as Record<string, unknown>) : {}),
          }}
        />
      </View>
      {counter === "" ? null : (
        <Text
          numberOfLines={1}
          style={{
            color: hasMatches ? p.foregroundMuted : p.statusDanger,
            fontSize: p.fontSize.sm,
            fontVariant: ["tabular-nums"],
            paddingHorizontal: 2,
          }}
        >
          {counter}
        </Text>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <IconButton icon="ChevronUp" label="Previous match" disabled={!hasMatches} onPress={onPrev} theme={theme} />
        <IconButton icon="ChevronDown" label="Next match" disabled={!hasMatches} onPress={onNext} theme={theme} />
        <IconButton icon="X" label="Close find" onPress={onClose} theme={theme} />
      </View>
    </View>
  );
}
