import { vi } from "vitest";
import { type Commands } from "./ipc";
export const mockCommands = {
  preferences: vi.fn<Commands["preferences"]>(async (language) => ({
    language,
    scheme: "system",
    date: "medium",
    time: "24",
  })),
  save: vi.fn<Commands["save"]>(async () => {}),
  gitSetup: vi.fn<Commands["gitSetup"]>(async () => ({ repositories: [], identities: [] })),
  changeGitSetup: vi.fn<Commands["changeGitSetup"]>(async () => ({
    repositories: [],
    identities: [],
  })),
  pickFolder: vi.fn<Commands["pickFolder"]>(async () => null),
  scanFolder: vi.fn<Commands["scanFolder"]>(async () => []),
  repositoryProblems: vi.fn<Commands["repositoryProblems"]>(async () => []),
  fetchRepositories: vi.fn<Commands["fetchRepositories"]>(async () => []),
  commitAuthors: vi.fn<Commands["commitAuthors"]>(async () => []),
  commits: vi.fn<Commands["commits"]>(async () => ({ commits: [], unreadable: [] })),
  commitDetails: vi.fn<Commands["commitDetails"]>(async () => ({
    author: { name: "Anna", email: "anna@example.com" },
    body: "",
    changes: null,
  })),
  version: async () => "0.1.0",
  checkUpdate: vi.fn<Commands["checkUpdate"]>(async () => null),
  installUpdate: vi.fn<Commands["installUpdate"]>(async () => {}),
  probe: vi.fn<Commands["probe"]>(async (id, send) => {
    send({ id, percent: 100 });
  }),
  cancel: vi.fn<Commands["cancel"]>(async () => {}),
} satisfies Commands;
