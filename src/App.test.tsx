// @vitest-environment jsdom
import { it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockCommands } from "./mock";
import { App, range } from "./App";

afterEach(() => {
  cleanup();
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
  expect((await screen.findByRole("alert")).textContent).toContain("requires a newer version");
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
  await user.click(screen.getByRole("button", { name: "Verbindung testen" }));
  await screen.findByText("Abgeschlossen");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(mockCommands.save).toHaveBeenLastCalledWith({
    language: "de",
    scheme: "light",
    date: "medium",
    time: "24",
  });
});
