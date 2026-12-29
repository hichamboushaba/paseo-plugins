import type { PluginHookContext } from "@getpaseo/plugin/server";
import { readRepo } from "./git-remote.js";

type ProjectsApi = { projects: Pick<PluginHookContext["paseo"]["projects"], "list"> };

/** Lists the repositories of the host's Paseo projects. Projects without a readable `origin` are left out. */
export async function listRepos(paseo: ProjectsApi): Promise<{ repos: string[] }> {
  const { projects } = await paseo.projects.list();
  const results = await Promise.allSettled(projects.map((project) => readRepo(project.projectRootPath)));
  const repos = results.flatMap((result) => (result.status === "fulfilled" && result.value !== null ? [result.value] : []));
  return { repos: [...new Set(repos)].sort() };
}
