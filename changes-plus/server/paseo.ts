// Marketplace installs get no devDependencies, so shipped code cannot import @getpaseo/client, even
// for types. Paseo provides @getpaseo/plugin, so the SDK types come through it.
import type { PluginServerContext } from "@getpaseo/plugin/server";

export type PaseoApi = PluginServerContext["paseo"];
export type PaseoAgentListOptions = NonNullable<Parameters<PaseoApi["agents"]["list"]>[0]>;
export type PaseoAgent = Awaited<ReturnType<PaseoApi["agents"]["list"]>>["entries"][number]["agent"];
