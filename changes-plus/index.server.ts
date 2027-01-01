import type { PluginServerContext } from "@getpaseo/plugin/server";
import { expandContext, fingerprint, getDiff } from "./server/git.js";
import type { PaseoApi } from "./server/paseo.js";
import { openStore } from "./server/store.js";
import { registerThreads } from "./server/threads.js";
import { createWatcher } from "./server/watch.js";
import { expandContextRpc, getDiffRpc, watchSubscription } from "./shared/contracts.js";

async function resolveWorkspace(
  paseo: PaseoApi,
  workspaceId: string,
): Promise<{ directory: string; baseBranch: string | null }> {
  const workspace = await paseo.workspaces.ref(workspaceId).refresh();
  if (!workspace) {
    throw new Error(`Workspace not found: ${workspaceId}`);
  }
  const directory = workspace.workspaceDirectory ?? workspace.projectRootPath;
  if (!directory) {
    throw new Error(`Workspace has no directory: ${workspaceId}`);
  }
  return { directory, baseBranch: workspace.baseBranch ?? null };
}

export default async function contribute(server: PluginServerContext): Promise<() => void> {
  const store = await openStore(server.dataDir);
  const watcher = createWatcher(fingerprint);

  server.handle(getDiffRpc, async (input, context) => {
    const { directory, baseBranch } = await resolveWorkspace(context.paseo, input.workspaceId);
    return getDiff(directory, baseBranch, input.scope);
  });

  server.handle(expandContextRpc, async (input, context) => {
    const { directory } = await resolveWorkspace(context.paseo, input.workspaceId);
    return expandContext(directory, input.scope, input.path, input.startLine, input.endLine);
  });

  server.handle(watchSubscription, async (input, context) => {
    const { directory } = await resolveWorkspace(context.paseo, input.workspaceId);
    return watcher.subscribe(input.workspaceId, directory, (event) => {
      void context.push(event);
    });
  });

  const disposeThreads = registerThreads(server, store, watcher);

  return () => {
    disposeThreads();
    watcher.stop();
  };
}
