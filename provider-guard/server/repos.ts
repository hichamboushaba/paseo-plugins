import type { PluginHookContext } from "@getpaseo/plugin/server";
import { readRepo } from "./git-remote.js";

/** Lists the repositories of the host's Paseo projects. Projects without a readable `origin` are left out. */
export async function listRepos(paseo: PluginHookContext["paseo"]): Promise<{ repos: string[] }> {
  const { projects } = await paseo.projects.list();
  const repos = await Promise.all(projects.map((project) => readRepo(project.projectRootPath).catch(() => null)));
  return { repos: [...new Set(repos.filter((repo) => repo !== null))].sort() };
}
