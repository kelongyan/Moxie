import { isIOSApp } from "./capabilities";
import { iosFiles } from "./ios-files";
import { command, desktopActionCommand, desktopQueryCommand } from "./ipc-call";

/** The AI's project folder and its agent.md. Part of `ai`. */
export const aiWorkspace = {
  /** Folder picker behind "Choose project folder…". */
  pickWorkspaceRoot: (): Promise<string | null> =>
    isIOSApp
      ? iosFiles.pickProjectFolder()
      : desktopQueryCommand("pick_workspace_root", null),
  /** Reveals the global config folder, creating it with `template` as its
   *  agent.md on first use. */
  openGlobalAgentDir: (template: string) =>
    desktopActionCommand("open_global_agent_dir", template),
  /** The global agent.md's path, created from `template` if missing. */
  ensureGlobalAgentMd: (template: string) =>
    command("ensure_global_agent_md", template),
};
