import { useAgent } from "@getpaseo/plugin/client";
import { MenuItem } from "./popover.js";
import type { PluginTheme } from "./theme.js";

interface ContextOptionsProps {
  agentIds: string[];
  mainAgentId: string | null;
  theme: PluginTheme;
  onSelect(agentId: string | null): void;
}

/** Picks which chat a new thread gets its background from. */
export function ContextOptions({ agentIds, mainAgentId, theme, onSelect }: ContextOptionsProps) {
  return (
    <>
      <MenuItem
        icon="FileDiff"
        label="Diff only"
        hint="No chat history"
        selected={mainAgentId === null}
        onPress={() => onSelect(null)}
        theme={theme}
      />
      {agentIds.map((agentId) => (
        <AgentOption
          key={agentId}
          agentId={agentId}
          selected={agentId === mainAgentId}
          theme={theme}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

function AgentOption({
  agentId,
  selected,
  theme,
  onSelect,
}: {
  agentId: string;
  selected: boolean;
  theme: PluginTheme;
  onSelect(agentId: string): void;
}) {
  const agent = useAgent(agentId);
  return (
    <MenuItem
      icon="Bot"
      label={agent?.title ?? agent?.provider ?? "Agent"}
      hint={agent?.status === "running" ? "Running" : undefined}
      selected={selected}
      onPress={() => onSelect(agentId)}
      theme={theme}
    />
  );
}
