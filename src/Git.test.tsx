// @vitest-environment jsdom
import type { ComponentType } from "react";
import { it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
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
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add 0" }).disabled).toBe(true);
  for (const name of [/app/, /api/, /docs/]) await user.click(await box(name));
  await click(user, "Next");

  await screen.findByRole("dialog", { name: "Your identities" });
  expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  expect((await box("anna@example.com")).checked).toBe(true);
  await user.click(await box("work@example.com"));
  expect(changeGitSetup).not.toHaveBeenCalled();
  await click(user, "Add 3");

  await screen.findByText("3 repositories");
  expect(screen.queryByRole("dialog")).toBeNull();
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
