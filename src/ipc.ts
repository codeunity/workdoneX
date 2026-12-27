import { Channel } from "@tauri-apps/api/core";
import {
  commands as wire,
  type Progress,
  type CommandError,
  type GitChange,
  type Language,
  type Preferences,
} from "./bindings";

function unwrap<T>(
  result: { status: "ok"; data: T } | { status: "error"; error: CommandError },
): T {
  if (result.status === "error") throw result.error;
  return result.data;
}
export const commands = {
  preferences: async (systemLanguage: Language) => unwrap(await wire.preferences(systemLanguage)),
  save: async (value: Preferences) => {
    unwrap(await wire.savePreferences(value));
  },
  gitSetup: async () => unwrap(await wire.gitSetup()),
  changeGitSetup: async ({
    track = [],
    untrack = [],
    addIdentities = [],
    removeIdentities = [],
  }: Partial<GitChange>) =>
    unwrap(await wire.changeGitSetup({ track, untrack, addIdentities, removeIdentities })),
  pickFolder: async () => unwrap(await wire.pickFolder()),
  scanFolder: async (id: string, folder: string) => unwrap(await wire.scanFolder(id, folder)),
  repositoryProblems: async (id: string) => unwrap(await wire.repositoryProblems(id)),
  fetchRepositories: async () => unwrap(await wire.fetchRepositories()),
  commitAuthors: async (id: string) => unwrap(await wire.commitAuthors(id)),
  commits: async (id: string, firstDay: string, lastDay: string) =>
    unwrap(await wire.commits(id, firstDay, lastDay)),
  commitDetails: async (id: string, repository: string, hash: string) =>
    unwrap(await wire.commitDetails(id, repository, hash)),
  version: () => wire.appVersion(),
  checkUpdate: async () => unwrap(await wire.checkUpdate()),
  installUpdate: async () => {
    unwrap(await wire.installUpdate());
  },
  probe: async (id: string, receive: (event: Progress) => void) => {
    const progress = new Channel<Progress>();
    progress.onmessage = receive;
    unwrap(await wire.runProbe(id, progress));
  },
  cancel: (id: string) => wire.cancel(id),
};
export type Commands = typeof commands;
