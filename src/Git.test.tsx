// @vitest-environment jsdom
import type { ComponentType } from "react";
import { it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockCommands } from "./mock";
import { App } from "./App";
import { AddRepositories, ago } from "./Git";
import type { Commands } from "./ipc";
import type { GitSetup } from "./bindings";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const repository = (path: string, more = {}) => ({
  path,
  readable: true,
  email: "anna@example.com",
  lastCommit: null,
  ...more,
});

/** Opens the app with a setup that behaves like the stored one. */
function open(
  setup: GitSetup,
  api: Partial<Commands> = {},
  View: ComponentType<{ api: Commands }> = App,
) {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const apply = (old: string[], add: string[] = [], remove: string[] = []) =>
    [...new Set([...old, ...add])].filter((value) => !remove.includes(value));
  const changeGitSetup = vi.fn<Commands["changeGitSetup"]>(async (change) => {
    setup = {
      repositories: apply(setup.repositories, change.track, change.untrack),
      identities: apply(setup.identities, change.addIdentities, change.removeIdentities),
    };
    return setup;
  });
  const commands = {
    ...mockCommands,
    gitSetup: async () => setup,
    changeGitSetup,
    pickFolder: async () => "C:\\code",
    cancel: vi.fn<Commands["cancel"]>(async () => {}),
    ...api,
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <View api={commands} />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), changeGitSetup, cancel: commands.cancel };
}
const click = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(await screen.findByRole("button", { name }));
const box = (name: string | RegExp) => screen.findByRole<HTMLInputElement>("checkbox", { name });

it("tracks the ticked repositories and the confirmed addresses", async () => {
  const { user, changeGitSetup } = open(
    { repositories: [], identities: ["known@example.com"] },
    {
      scanFolder: async () => [
        repository("C:\\code\\app"),
        repository("C:\\code\\api", { email: "work@example.com" }),
        repository("C:\\code\\docs", { email: "known@example.com" }),
        repository("C:\\code\\other", { email: "other@example.com" }),
      ],
    },
  );
  await click(user, "Add repositories");
  const app = await box(/app/);
  expect(app.checked).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add" }).disabled).toBe(true);
  for (const name of [/app/, /api/, /docs/]) await user.click(await box(name));
  await click(user, "Next");

  await screen.findByRole("dialog", { name: "Your identities" });
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  expect((await box("anna@example.com")).checked).toBe(true);
  await user.click(await box("work@example.com"));
  expect(changeGitSetup).not.toHaveBeenCalled();
  await click(user, "Add 3");

  await screen.findByText("3 repositories");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // The button is gone.
  const heading = screen.getByRole("heading", { name: "Work review" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(changeGitSetup).toHaveBeenCalledExactlyOnceWith({
    track: ["C:\\code\\app", "C:\\code\\api", "C:\\code\\docs"],
    untrack: [],
    addIdentities: ["anna@example.com"],
  });
});

it("shows new addresses before a double click can save them", async () => {
  const { user, changeGitSetup } = open(
    { repositories: [], identities: [] },
    { scanFolder: async () => [repository("/code/app")] },
  );
  await click(user, "Add repositories");
  await user.click(await box(/app/));
  await user.dblClick(screen.getByRole("button", { name: "Next" }));
  await screen.findByRole("dialog", { name: "Your identities" });
  expect(changeGitSetup).not.toHaveBeenCalled();
});

it("shows new addresses before a held Enter key can save them", async () => {
  const { user, changeGitSetup } = open(
    { repositories: [], identities: [] },
    { scanFolder: async () => [repository("/code/app")] },
  );
  await click(user, "Add repositories");
  await user.click(await box(/app/));
  screen.getByRole("button", { name: "Next" }).focus();
  await user.keyboard("{Enter>3/}");
  expect(document.activeElement).toBe(await box("anna@example.com"));
  expect(changeGitSetup).not.toHaveBeenCalled();
});

it("stops tracking unticked repositories and leaves unreadable ones alone", async () => {
  const { user, changeGitSetup } = open(
    { repositories: ["/code/app", "/code/locked", "/else/where"], identities: [] },
    {
      scanFolder: async () => [
        repository("/code/app"),
        repository("/code/locked", { readable: false }),
      ],
    },
    AddRepositories,
  );
  await click(user, "Add repositories");
  const locked = await box(/locked/);
  expect([locked.checked, locked.disabled]).toEqual([true, true]);
  await user.click(await box("Select all"));
  await click(user, "Remove 1");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(changeGitSetup).toHaveBeenCalledExactlyOnceWith({
    track: [],
    untrack: ["/code/app"],
    addIdentities: [],
  });
});

it("does nothing when the folder picker is cancelled", async () => {
  const scanFolder = vi.fn<Commands["scanFolder"]>(async () => []);
  let cancelPicker = () => {};
  const pickFolder = vi.fn<Commands["pickFolder"]>(
    () => new Promise((resolve) => (cancelPicker = () => resolve(null))),
  );
  const { user } = open({ repositories: [], identities: [] }, { pickFolder, scanFolder });
  await click(user, "Add repositories");
  await waitFor(() => expect(pickFolder).toHaveBeenCalled());
  // A button that is really disabled would lose the keyboard focus.
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Add repositories" });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBe("true"));
  expect(button.disabled).toBe(false);
  cancelPicker();
  await waitFor(() => expect(button.getAttribute("aria-disabled")).not.toBe("true"));
  expect(document.activeElement).toBe(button);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(scanFolder).not.toHaveBeenCalled();
});

it("drops a failed folder choice once repositories were added in the settings", async () => {
  const pickFolder = vi.fn<Commands["pickFolder"]>(async () => "/code");
  pickFolder.mockRejectedValueOnce({ code: "folder" });
  const { user } = open(
    { repositories: [], identities: ["anna@example.com"] },
    { pickFolder, scanFolder: async () => [repository("/code/app")] },
  );
  await click(user, "Add repositories");
  await screen.findByRole("alert");
  await openGitSettings(user);
  await click(user, "Add repositories");
  await user.click(await box(/app/));
  await click(user, "Add 1");
  await screen.findByRole("button", { name: "Remove /code/app" });
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  screen.getByText("1 repository");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("cancels the scan and saves nothing when the dialog closes", async () => {
  const scanFolder = vi.fn<Commands["scanFolder"]>(() => new Promise(() => {}));
  const { user, cancel, changeGitSetup } = open(
    { repositories: [], identities: [] },
    { scanFolder },
  );
  await click(user, "Add repositories");
  await screen.findByText("Looking for repositories…");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(cancel).toHaveBeenCalledWith(scanFolder.mock.calls[0]![0]));
  expect(screen.queryByRole("dialog")).toBeNull();
  const button = screen.getByRole("button", { name: "Add repositories" });
  await waitFor(() => expect(document.activeElement).toBe(button));
  expect(changeGitSetup).not.toHaveBeenCalled();
});

it("explains a failed scan and tries again", async () => {
  const scanFolder = vi.fn<Commands["scanFolder"]>(async () => []);
  scanFolder.mockRejectedValueOnce({ code: "gitMissing" });
  const { user } = open({ repositories: [], identities: [] }, { scanFolder });
  await click(user, "Add repositories");
  expect((await screen.findByRole("alert")).textContent).toContain("Git was not found");
  await click(user, "Retry");
  await screen.findByText("No repositories found");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not repeat a failed scan when the window is shown again", async () => {
  const scanFolder = vi.fn<Commands["scanFolder"]>(async () => {
    throw { code: "folder" };
  });
  const gitSetup = vi.fn<Commands["gitSetup"]>(async () => ({ repositories: [], identities: [] }));
  const { user } = open({ repositories: [], identities: [] }, { scanFolder, gitSetup });
  await click(user, "Add repositories");
  await screen.findByRole("alert");
  const reads = gitSetup.mock.calls.length;
  window.dispatchEvent(new Event("visibilitychange"));
  // Other queries do read again.
  await waitFor(() => expect(gitSetup.mock.calls.length).toBeGreaterThan(reads));
  expect(scanFolder).toHaveBeenCalledOnce();
});

it("keeps the selection when saving fails", async () => {
  const { user, changeGitSetup } = open(
    { repositories: [], identities: ["anna@example.com"] },
    { scanFolder: async () => [repository("/code/app")] },
  );
  changeGitSetup.mockRejectedValueOnce({ code: "busy" });
  await click(user, "Add repositories");
  await user.click(await box(/app/));
  await click(user, "Add 1");
  await screen.findByRole("alert");
  expect((await box(/app/)).checked).toBe(true);
  await click(user, "Add 1");
  await screen.findByText("1 repository");
});

it("stays open and unchanged while saving, so that a failure is seen", async () => {
  const { user, changeGitSetup } = open(
    { repositories: ["/code/api"], identities: ["anna@example.com"] },
    { scanFolder: async () => [repository("/code/app")] },
  );
  let fail = () => {};
  changeGitSetup.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject({ code: "storage" }))),
  );
  await openGitSettings(user);
  await click(user, "Add repositories");
  await user.click(await box(/app/));
  await click(user, "Add 1");
  await user.click(await box(/app/));
  expect((await box(/app/)).checked).toBe(true);
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Close" }));
  fail();
  expect((await screen.findByRole("alert")).textContent).toBe("Cannot access local data.");

  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
  screen.getByRole("dialog", { name: "Settings" });
  await click(user, "Add repositories");
  await box(/app/);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("selects all visible repositories only", async () => {
  const { user, changeGitSetup } = open(
    { repositories: [], identities: ["anna@example.com"] },
    {
      scanFolder: async () => [
        repository("/code/shop/web"),
        repository("/code/shop/api"),
        repository("/code/shop/locked", { readable: false }),
        repository("/code/notes"),
      ],
    },
  );
  await click(user, "Add repositories");
  await user.type(await screen.findByRole("searchbox"), "shop");
  expect(screen.queryByText("notes")).toBeNull();
  await user.click(await box("Select all"));
  await click(user, "Add 2");
  await screen.findByText("2 repositories");
  expect(changeGitSetup.mock.calls[0]![0].track).toEqual(["/code/shop/web", "/code/shop/api"]);
});

it("shows the error instead of the start button when the setup cannot be read", async () => {
  open(
    { repositories: [], identities: [] },
    {
      gitSetup: async () => {
        throw { code: "storage" };
      },
    },
  );
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: "Add repositories" })).toBeNull();
});

it("describes how long ago a day was", () => {
  const now = new Date(2026, 11, 24, 0, 30);
  const words = (date: string) => ago(date, "en", now);
  expect(words("2026-12-24")).toBe("today");
  expect(words("2026-12-23")).toBe("yesterday");
  expect(words("2026-12-21")).toBe("3 days ago");
  expect(words("2026-11-20")).toBe("1 month ago");
  expect(words("2026-10-10")).toBe("2 months ago");
  expect(words("2025-12-20")).toBe("1 year ago");
  expect(words("2021-06-01")).toBe("5 years ago");
  expect(ago("2026-12-21", "de", now)).toBe("vor 3 Tagen");
});

async function openGitSettings(user: ReturnType<typeof userEvent.setup>) {
  await click(user, "Settings");
  await click(user, "Git");
}

it("marks missing repositories and removes them on request, also in German", async () => {
  const { user, changeGitSetup } = open(
    { repositories: ["/code/app", "/code/gone"], identities: ["anna@example.com"] },
    {
      preferences: async () => ({ language: "de", scheme: "system", date: "medium", time: "24" }),
      repositoryProblems: async () => [{ path: "/code/gone", problem: "notFound" }],
    },
  );
  await screen.findByText("2 Repositorys");
  await click(user, "Einstellungen");
  await click(user, "Git");
  await screen.findByText("Nicht gefunden");
  await click(user, "/code/gone entfernen");
  await waitFor(() => expect(screen.queryByText("gone")).toBeNull());
  screen.getByText("app");
  expect(changeGitSetup).toHaveBeenCalledExactlyOnceWith({ untrack: ["/code/gone"] });
  await click(user, "anna@example.com entfernen");
  await waitFor(() => expect(screen.queryByText("anna@example.com")).toBeNull());
  screen.getByRole("button", { name: "Repositorys hinzufügen" });
});

it("shows that repositories are being checked and repeats a failed check", async () => {
  let finish = () => {};
  const repositoryProblems = vi.fn<Commands["repositoryProblems"]>(async () => {
    await new Promise<void>((resolve) => (finish = resolve));
    return [{ path: "/code/app", problem: "unreadable" }];
  });
  repositoryProblems.mockRejectedValueOnce({ code: "gitMissing" });
  const { user } = open({ repositories: ["/code/app"], identities: [] }, { repositoryProblems });
  await openGitSettings(user);
  expect((await screen.findByRole("alert")).textContent).toContain("Git was not found");
  await click(user, "Retry");
  expect((await screen.findByRole("status")).textContent).toBe("Checking repositories…");
  finish();
  await screen.findByText("Cannot be read");
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("adds a suggested author and a typed address", async () => {
  const { user, changeGitSetup } = open(
    { repositories: ["/code/app"], identities: [] },
    { commitAuthors: async () => [{ name: "Anna Winter", email: "anna@example.net" }] },
  );
  await openGitSettings(user);
  const field = await screen.findByRole<HTMLInputElement>("combobox", { name: "Email address" });
  // The name finds the address too.
  await user.type(field, "winter");
  await user.click(await screen.findByRole("option", { name: /anna@example.net/ }));
  expect(field.value).toBe("anna@example.net");
  await click(user, "Add");
  await screen.findByRole("button", { name: "Remove anna@example.net" });
  expect(field.value).toBe("");

  await user.type(field, "Ben");
  // Leaving the field closes the suggestions, which hide everything around them.
  await user.tab();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add" }).disabled).toBe(true);
  await user.type(field, "@example.com{Enter}");
  await screen.findByRole("button", { name: /^Remove ben@example.com$/i });
  expect(changeGitSetup.mock.calls.map(([change]) => change.addIdentities)).toEqual([
    ["anna@example.net"],
    ["Ben@example.com"],
  ]);
});

it("accepts a suggested address without an @ but no other one", async () => {
  const { user, changeGitSetup } = open(
    { repositories: ["/code/app"], identities: [] },
    { commitAuthors: async () => [{ name: "Build", email: "build" }] },
  );
  await openGitSettings(user);
  const field = await screen.findByRole<HTMLInputElement>("combobox", { name: "Email address" });
  await user.type(field, "buil{Enter}");
  expect(changeGitSetup).not.toHaveBeenCalled();
  await user.type(field, "d");
  await user.click(await screen.findByRole("option", { name: /build/ }));
  await click(user, "Add");
  await screen.findByRole("button", { name: "Remove build" });
  expect(changeGitSetup).toHaveBeenCalledExactlyOnceWith({ addIdentities: ["build"] });
  expect(document.activeElement).toBe(field);
});

it("keeps an address typed while another one is saved", async () => {
  const { user, changeGitSetup } = open({ repositories: ["/code/app"], identities: [] });
  const store = changeGitSetup.getMockImplementation()!;
  let finish = () => {};
  changeGitSetup.mockImplementationOnce(async (change) => {
    await new Promise<void>((resolve) => (finish = resolve));
    return store(change);
  });
  await openGitSettings(user);
  const field = await screen.findByRole<HTMLInputElement>("combobox", { name: "Email address" });
  await user.type(field, "anna@example.com{Enter}");
  await user.clear(field);
  await user.type(field, "ben@example.com");
  // Closes the suggestions, which hide everything around them.
  await user.tab();
  finish();
  await screen.findByRole("button", { name: "Remove anna@example.com" });
  expect(field.value).toBe("ben@example.com");
});

it("does not suggest authors of a repository removed while they were loading", async () => {
  let finish = () => {};
  const commitAuthors = vi.fn<Commands["commitAuthors"]>(async () => []);
  commitAuthors.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve([{ name: "Eve", email: "eve@example.com" }]);
      }),
  );
  const { user } = open({ repositories: ["/code/app"], identities: [] }, { commitAuthors });
  await openGitSettings(user);
  await click(user, "Remove /code/app");
  await waitFor(() => expect(commitAuthors).toHaveBeenCalledTimes(2));
  finish();
  await user.type(await screen.findByRole("combobox", { name: "Email address" }), "eve");
  expect(screen.queryByRole("option")).toBeNull();
});

it("forgets the authors of a removed repository even if the next check never finishes", async () => {
  const commitAuthors = vi
    .fn<Commands["commitAuthors"]>()
    .mockResolvedValueOnce([{ name: "Eve", email: "eve@example.com" }])
    .mockImplementationOnce(() => new Promise(() => {}))
    .mockRejectedValue({ code: "gitMissing" });
  const { user } = open({ repositories: ["/code/app"], identities: [] }, { commitAuthors });
  const suggestions = async () => {
    const field = await screen.findByRole("combobox", { name: "Email address" });
    await user.clear(field);
    await user.type(field, "eve");
    return screen.queryAllByRole("option").length;
  };
  await openGitSettings(user);
  expect(await suggestions()).toBe(1);
  // Closes the suggestions, which hide everything around them.
  await user.tab();
  await click(user, "Remove /code/app");
  await waitFor(() => expect(commitAuthors).toHaveBeenCalledTimes(2));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await openGitSettings(user);
  await waitFor(() => expect(commitAuthors).toHaveBeenCalledTimes(3));
  expect(await suggestions()).toBe(0);
});

it("stops the checks of the old setup and of closed settings", async () => {
  const repositoryProblems = vi.fn<Commands["repositoryProblems"]>(() => new Promise(() => {}));
  const commitAuthors = vi.fn<Commands["commitAuthors"]>(() => new Promise(() => {}));
  const { user, cancel } = open(
    { repositories: ["/code/app", "/code/next"], identities: [] },
    { repositoryProblems, commitAuthors },
  );
  const ids = (round: number) =>
    [repositoryProblems, commitAuthors].map((check) => check.mock.calls[round]![0]);
  const cancelled = () => vi.mocked(cancel).mock.calls.map(([id]) => id);
  await openGitSettings(user);
  expect(cancelled()).toEqual([]);
  await click(user, "Remove /code/app");
  await waitFor(() => expect(commitAuthors).toHaveBeenCalledTimes(2));
  expect(cancelled().sort()).toEqual(ids(0).sort());
  expect(new Set([...ids(0), ...ids(1)]).size).toBe(4);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(cancelled().sort()).toEqual([...ids(0), ...ids(1)].sort()));
});

it("removes one row per double click and keeps the focus in the list", async () => {
  const { user, changeGitSetup } = open({
    repositories: ["/code/app", "/code/next"],
    identities: [],
  });
  await openGitSettings(user);
  await click(user, "Remove /code/app");
  await waitFor(() => expect(screen.queryByText("app")).toBeNull());
  const next = screen.getByRole("button", { name: "Remove /code/next" });
  expect(document.activeElement).toBe(next.closest("ul"));
  // The next row is now under the pointer.
  fireEvent.click(next, { detail: 2 });
  await waitFor(() => expect(next.getAttribute("aria-disabled")).not.toBe("true"));
  expect(changeGitSetup).toHaveBeenCalledExactlyOnceWith({ untrack: ["/code/app"] });
});

it("keeps typing and closing inside the dialog above the settings", async () => {
  const { user } = open(
    { repositories: ["/code/app"], identities: [] },
    { scanFolder: async () => [repository("/code/app"), repository("/code/shop/web")] },
  );
  await openGitSettings(user);
  await click(user, "Add repositories");
  const search = await screen.findByRole<HTMLInputElement>("searchbox", {
    name: "Search repositories",
  });
  await user.type(search, "shop/web");
  expect(search.value).toBe("shop/web");
  expect((await screen.findAllByRole("listitem")).map((row) => row.textContent)).toEqual([
    "web/code/shop",
  ]);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByText("Select all")).toBeNull());
  screen.getByRole("dialog", { name: "Settings" });
});

it("reports a failed change in the settings", async () => {
  const { user, changeGitSetup } = open({ repositories: ["/code/app"], identities: [] });
  let fail = () => {};
  changeGitSetup.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject({ code: "storage" }))),
  );
  await openGitSettings(user);
  await click(user, "Remove /code/app");
  const button = screen.getByRole<HTMLButtonElement>("button", { name: "Remove /code/app" });
  await waitFor(() => expect(button.getAttribute("aria-disabled")).toBe("true"));
  // A button that is really disabled would lose the keyboard focus.
  expect(button.disabled).toBe(false);
  fail();
  expect((await screen.findByRole("alert")).textContent).toBe("Cannot access local data.");
  screen.getByRole("button", { name: "Remove /code/app" });
});
