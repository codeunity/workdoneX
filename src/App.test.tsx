// @vitest-environment jsdom
import { it, expect, vi, afterEach } from "vitest";
import { act, render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockCommands } from "./mock";
import { App, range } from "./App";
import type { Commands } from "./ipc";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shows the newer database startup error instead of opening unusable settings", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const api = {
    ...mockCommands,
    preferences: async () => {
      throw { code: "newerDatabase" };
    },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App api={api} />
    </QueryClientProvider>,
  );
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("This database requires a newer version of workdoneX.");
  expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
});

it("uses local Monday boundaries and leap months", () => {
  expect(range("lastWeek", new Date(2026, 0, 4))).toEqual([
    new Date(2025, 11, 22),
    new Date(2025, 11, 28),
  ]);
  expect(range("lastMonth", new Date(2024, 2, 1))[1]).toEqual(new Date(2024, 1, 29));
});
it("navigates settings, translates, changes scheme and restores focus", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App api={mockCommands} />
    </QueryClientProvider>,
  );
  const trigger = await screen.findByRole("button", { name: "Settings" });
  trigger.focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("dialog", { name: "Settings" });
  await user.selectOptions(screen.getByRole("combobox", { name: "Language" }), "de");
  await screen.findByRole("dialog", { name: "Einstellungen" });
  await user.click(screen.getByRole("button", { name: "Darstellung" }));

  for (const [name, dark] of [
    ["Dunkel", true],
    ["Hell", false],
  ] as const) {
    screen.getByRole("button", { name }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(dark));
  }
  await user.click(screen.getByRole("button", { name: "Über" }));
  await screen.findByText("Auf dem neuesten Stand");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(mockCommands.save).toHaveBeenLastCalledWith({
    language: "de",
    scheme: "light",
    date: "medium",
    time: "24",
  });
});

function open(api: Partial<Commands>) {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App api={{ ...mockCommands, ...api }} />
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

it("offers an update in the sidebar and installs it once", async () => {
  const installUpdate = vi.fn(async () => {});
  const user = open({ checkUpdate: async () => "0.2.0", installUpdate });
  const row = await screen.findByRole("button", { name: "0.2.0 available" });
  row.focus();
  await user.keyboard("{Enter}");
  await screen.findByText("workdoneX 0.1.0");
  await user.click(screen.getByRole("button", { name: "Update" }));
  await screen.findByText("Updating…");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(row));
  await user.click(row);
  await screen.findByText("Updating…");
  expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  expect(installUpdate).toHaveBeenCalledOnce();
});

it("reports a failed installation and lets the user try again", async () => {
  const installUpdate = vi.fn(async () => {
    throw { code: "update" };
  });
  const user = open({ checkUpdate: async () => "0.2.0", installUpdate });
  await user.click(await screen.findByRole("button", { name: "0.2.0 available" }));
  await user.click(await screen.findByRole("button", { name: "Update" }));
  expect((await screen.findByRole("alert")).textContent).toBe("The update failed.");
  await user.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(installUpdate).toHaveBeenCalledTimes(2));
});

it("installs an update when the app cannot open its data", async () => {
  const installUpdate = vi.fn(async () => {});
  const user = open({
    preferences: async () => {
      throw { code: "storage" };
    },
    checkUpdate: async () => "0.2.0",
    installUpdate,
  });
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Cannot access local data. Restart workdoneX to try again.",
  );
  await user.click(await screen.findByRole("button", { name: "Update" }));
  await waitFor(() => expect(installUpdate).toHaveBeenCalledOnce());
});

it("no longer offers an update that was withdrawn", async () => {
  const checkUpdate = vi.fn<Commands["checkUpdate"]>(async () => null);
  checkUpdate.mockResolvedValueOnce("0.2.0");
  const user = open({
    checkUpdate,
    installUpdate: async () => {
      throw { code: "update" };
    },
  });
  await user.click(await screen.findByRole("button", { name: "0.2.0 available" }));
  await user.click(await screen.findByRole("button", { name: "Update" }));
  await screen.findByText("Up to date");
  expect(screen.getByRole("alert").textContent).toBe("The update failed.");
  expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  await user.keyboard("{Escape}");
  // The row that opened the dialog is gone.
  const settings = screen.getByRole("button", { name: "Settings" });
  await waitFor(() => expect(document.activeElement).toBe(settings));
});

it("offers nothing when the check after a failed installation fails too", async () => {
  const checkUpdate = vi.fn<Commands["checkUpdate"]>(async () => {
    throw { code: "update" };
  });
  checkUpdate.mockResolvedValueOnce("0.2.0");
  const user = open({
    checkUpdate,
    installUpdate: async () => {
      throw { code: "update" };
    },
  });
  await user.click(await screen.findByRole("button", { name: "0.2.0 available" }));
  await user.click(await screen.findByRole("button", { name: "Update" }));
  await screen.findByText("Cannot check for updates.");
  screen.getByRole("button", { name: "Retry" });
  expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
});

it("returns the focus to an update row that went away and came back", async () => {
  const checkUpdate = vi.fn<Commands["checkUpdate"]>(async () => "0.2.0");
  checkUpdate.mockResolvedValueOnce("0.2.0").mockRejectedValueOnce({ code: "update" });
  const user = open({
    checkUpdate,
    installUpdate: async () => {
      throw { code: "update" };
    },
  });
  await user.click(await screen.findByRole("button", { name: "0.2.0 available" }));
  await user.click(await screen.findByRole("button", { name: "Update" }));
  await screen.findByText("Cannot check for updates.");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("button", { name: "Update" });
  await user.keyboard("{Escape}");
  const row = await screen.findByRole("button", { name: "0.2.0 available" });
  await waitFor(() => expect(document.activeElement).toBe(row));
});

it("keeps the startup error when the window is shown again", async () => {
  const preferences = vi.fn<Commands["preferences"]>(async () => {
    throw { code: "storage" };
  });
  const gitSetup = vi.fn<Commands["gitSetup"]>(mockCommands.gitSetup);
  open({ preferences, gitSetup });
  await screen.findByRole("alert");
  const reads = gitSetup.mock.calls.length;
  window.dispatchEvent(new Event("visibilitychange"));
  // Other queries do read again.
  await waitFor(() => expect(gitSetup.mock.calls.length).toBeGreaterThan(reads));
  expect(preferences).toHaveBeenCalledOnce();
});

it.each([
  { stored: [true, true], shown: ["de", "dark"] },
  { stored: [false, true], shown: ["de", "dark"] },
  { stored: [true, false], shown: ["de", "system"] },
  { stored: [false, false], shown: ["en", "system"] },
])("shows what is stored after two quick changes: $stored", async ({ stored, shown }) => {
  const saves: (() => void)[] = [];
  const save = vi.fn<Commands["save"]>(
    () =>
      new Promise((resolve, reject) => {
        const ok = stored[saves.length];
        saves.push(() => (ok ? resolve() : reject({ code: "storage" })));
      }),
  );
  const user = open({
    save,
    preferences: async () => ({ language: "en", scheme: "system", date: "medium", time: "24" }),
  });
  await user.click(await screen.findByRole("button", { name: "Settings" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Language" }), "de");
  await user.click(await screen.findByRole("button", { name: "Darstellung" }));
  await user.click(screen.getByRole("button", { name: "Dunkel" }));
  const pressed = (name: string) =>
    screen.getByRole("button", { name }).getAttribute("aria-pressed");
  await waitFor(() => expect(pressed("Dunkel")).toBe("true"));

  saves[0]!();
  await waitFor(() => expect(saves).toHaveLength(2));
  expect(pressed("Dunkel")).toBe("true");
  saves[1]!();
  const [language, scheme] = shown;
  const names = language === "de" ? ["System", "Dunkel"] : ["System", "Dark"];
  await waitFor(() => {
    expect(document.documentElement.lang).toBe(language);
    expect(names.map(pressed)).toEqual(scheme === "dark" ? ["false", "true"] : ["true", "false"]);
  });
  expect(screen.queryAllByRole("alert")).toHaveLength(stored[1] ? 0 : 1);
});

it("reports a failed check quietly and retries on request", async () => {
  const checkUpdate = vi.fn<Commands["checkUpdate"]>(async () => null);
  checkUpdate.mockRejectedValueOnce({ code: "update" });
  const user = open({ checkUpdate });
  await user.click(await screen.findByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("button", { name: "About" }));
  await screen.findByText("Cannot check for updates.");
  expect(checkUpdate).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("Up to date");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it("moves today on at midnight", async () => {
  vi.useFakeTimers({
    toFake: ["Date", "setInterval", "clearInterval"],
    now: new Date(2026, 0, 31, 23, 59),
  });
  open({
    preferences: async () => ({ language: "en", scheme: "light", date: "medium", time: "24" }),
  });
  await screen.findByText("Jan 31, 2026");
  act(() => void vi.advanceTimersByTime(60_000));
  screen.getByText("Feb 1, 2026");
});
