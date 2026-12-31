import { Icon, ProjectIcon } from "@getpaseo/plugin/client/ui";
import type { HostProject } from "../shared/types.js";
import { useProjectRef } from "./data.js";
import type { PluginTheme } from "./ui.js";

export function HostProjectIcon({
  theme,
  hostId,
  project,
  size = 16,
}: {
  theme: PluginTheme;
  hostId: string;
  project: HostProject;
  size?: number;
}) {
  const ref = useProjectRef(hostId, project.id);
  return ref ? (
    <ProjectIcon project={ref} size={size} displayName={project.name} />
  ) : (
    <Icon name="Folder" size={size} color={theme.colors.foregroundMuted} />
  );
}
