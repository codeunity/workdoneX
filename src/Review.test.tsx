// @vitest-environment jsdom
import { it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockCommands } from "./mock";
import { App } from "./App";
import type { Commands } from "./ipc";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const setup = {
  repositories: ["/code/api", "/code/web", "/copy/api"],
  identities: ["anna@example.com"],
};
const commit = (time: string, subject: string, ...repositories: string[]) => ({
  hash: subject,
  time,
  subject,
  repositories,
});
const week = [
  commit("2026-01-06T09:05:00", "Read the meter", "/code/web"),
  commit("2026-01-07T08:30:00", "Cap retries", "/code/api", "/copy/api"),
  commit("2026-01-07T10:00:00", "Draw the chart", "/code/web"),
  commit("2026-01-07T17:45:00", "Ignore duplicates", "/code/api"),
];

/** Opens the app on Wednesday, 7 January 2026. */
function open(api: Partial<Commands> = {}) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 0, 7, 12) });
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const commits = vi.fn<Commands["commits"]>(async (_, first, last) => ({
    commits: week.filter(({ time }) => first <= time.slice(0, 10) && time.slice(0, 10) <= last),
    unreadable: [],
  }));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <App api={{ ...mockCommands, gitSetup: async () => setup, commits, ...api }} />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), commits };
}
const button = (name: string) => screen.findByRole("button", { name });
/** The days and repositories with their commits, as shown from top to bottom. */
const shown = () =>
  [...document.querySelectorAll("main :is(h2, h3, li)")].map((element) => element.textContent);

it("shows the newest day first and each day by repository", async () => {
  const { user, commits } = open();
  await screen.findByText("Cap retries");
  expect(shown()).toEqual([
    "Wednesday, January 7",
    "api",
    "08:30Cap retries",
    "17:45Ignore duplicates",
    "web",
    "10:00Draw the chart",
  ]);
  await user.click(await button("This week"));
  await screen.findByText("Read the meter");
  expect(shown().slice(-3)).toEqual(["Tuesday, January 6", "web", "09:05Read the meter"]);
  expect(commits.mock.calls.map(([, ...days]) => days)).toEqual([
    ["2026-01-07", "2026-01-07"],
    ["2026-01-05", "2026-01-11"],
  ]);
});

it("follows the language and the time format", async () => {
  open({
    preferences: async () => ({ language: "de", scheme: "system", date: "medium", time: "12" }),
  });
  await screen.findByText("Cap retries");
  expect(shown()[0]).toBe("Mittwoch, 7. Januar");
  screen.getByText("05:45 PM");
});

it("steps through the dates but not into the future", async () => {
  const { user } = open();
  await screen.findByText("Cap retries");
  const next = await button("Next dates");
  expect(next.getAttribute("aria-disabled")).toBe("true");
  await user.click(next);
  screen.getByText("Jan 7, 2026");

  await user.click(await button("Previous dates"));
  await screen.findByText("Read the meter");
  screen.getByText("Jan 6, 2026");
  expect((await button("Yesterday")).getAttribute("aria-pressed")).toBe("true");
  expect(next.getAttribute("aria-disabled")).not.toBe("true");

  await user.click(await button("Last month"));
  await user.click(await button("Previous dates"));
  screen.getByText("Nov 1 – 30, 2025");
  await screen.findByText("No commits");
});

it("filters by repository without reading again", async () => {
  const { user, commits } = open();
  await screen.findByText("Cap retries");
  const filter = screen.getByRole("combobox", { name: "Repositories" });
  expect(filter.textContent).toBe("All repositories");
  filter.focus();
  await user.keyboard("{Enter}");
  await user.type(await screen.findByRole("combobox", { name: "Search repositories" }), "copy");
  await user.click(await screen.findByRole("option", { name: /copy/ }));
  // The clone also has this commit.
  await waitFor(() => expect(shown().slice(1)).toEqual(["api", "08:30Cap retries"]));
  expect(filter.textContent).toBe("api");

  await user.clear(screen.getByRole("combobox", { name: "Search repositories" }));
  await user.click(await screen.findByRole("option", { name: /web/ }));
  expect(filter.textContent).toBe("2 repositories");
  await user.click(screen.getByRole("option", { name: "All repositories" }));
  expect(filter.textContent).toBe("All repositories");
  const selected = within(screen.getByRole("listbox", { name: "Repositories" })).getAllByRole(
    "option",
    { selected: true },
  );
  expect(selected.map((option) => option.textContent)).toEqual(["All repositories"]);
  expect(shown()).toHaveLength(6);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(filter));
  expect(commits).toHaveBeenCalledOnce();
});

it("hides the commits of a removed repository even if reading fails", async () => {
  const commits = vi.fn<Commands["commits"]>(async () => ({ commits: week, unreadable: [] }));
  let stored = setup;
  const { user } = open({
    commits,
    gitSetup: async () => stored,
    changeGitSetup: async () => (stored = { ...setup, repositories: ["/code/api"] }),
  });
  await screen.findByText("Draw the chart");
  await user.click(await button("Settings"));
  await user.click(await button("Git"));
  commits.mockRejectedValue({ code: "gitMissing" });
  await user.click(await button("Remove /code/web"));
  await user.keyboard("{Escape}");
  await screen.findByRole("alert");
  expect(screen.queryByText("Draw the chart")).toBeNull();
  // Once for each setup.
  expect(commits).toHaveBeenCalledTimes(2);
});

it("goes on reading when a change leaves the setup as it was", async () => {
  let finish = () => {};
  const commits = vi.fn<Commands["commits"]>(async () => {
    await new Promise<void>((resolve) => (finish = resolve));
    return { commits: week, unreadable: [] };
  });
  const changeGitSetup = vi.fn<Commands["changeGitSetup"]>(async () => setup);
  const { user } = open({ commits, changeGitSetup });
  await screen.findByText("Reading commits…");
  await user.click(await button("Settings"));
  await user.click(await button("Git"));
  await user.type(
    await screen.findByRole("combobox", { name: "Email address" }),
    "anna@example.com{Enter}",
  );
  await waitFor(() => expect(changeGitSetup).toHaveBeenCalledOnce());
  await user.keyboard("{Escape}");
  finish();
  await screen.findByText("Cap retries");
  expect(commits).toHaveBeenCalledOnce();
});

it("says why there are no commits", async () => {
  const { commits } = open({ gitSetup: async () => ({ ...setup, identities: [] }) });
  await screen.findByText("Add your email address in Settings → Git to see your commits.");
  expect(screen.queryByRole("button", { name: "Fetch all" })).toBeNull();
  expect(commits).not.toHaveBeenCalled();
});

it("fetches only on request and then shows the new commits", async () => {
  let commits: typeof week = [];
  let finish = () => {};
  const fetchRepositories = vi.fn<Commands["fetchRepositories"]>(async () => {
    await new Promise<void>((resolve) => (finish = resolve));
    commits = week.slice(1);
    return [];
  });
  const { user } = open({ fetchRepositories, commits: async () => ({ commits, unreadable: [] }) });
  await screen.findByText("No commits");
  expect(fetchRepositories).not.toHaveBeenCalled();
  const fetch = await button("Fetch all");
  await user.click(fetch);
  await screen.findByText("Fetching…");
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(fetch);
  screen.getByText("No commits");
  finish();
  await screen.findByText("Cap retries");
  await waitFor(() => expect(screen.queryByText("Fetching…")).toBeNull());
  expect(fetchRepositories).toHaveBeenCalledOnce();
});

it("shows fetched commits even if the first reading began before", async () => {
  const commits = vi.fn<Commands["commits"]>(async () => ({ commits: week, unreadable: [] }));
  commits.mockReturnValueOnce(new Promise(() => {}));
  const { user } = open({ commits });
  await screen.findByText("Reading commits…");
  await user.click(await button("Fetch all"));
  await screen.findByText("Cap retries");
  expect(commits).toHaveBeenCalledTimes(2);
});

it("names the repositories that could not be fetched until it works", async () => {
  const fetchRepositories = vi.fn<Commands["fetchRepositories"]>(async () => []);
  fetchRepositories.mockRejectedValueOnce({ code: "gitMissing" });
  fetchRepositories.mockResolvedValueOnce([
    { path: "/code/api", problem: "failed" },
    { path: "/code/web", problem: "failed" },
    { path: "/code/removed", problem: "failed" },
  ]);
  const { user } = open({
    fetchRepositories,
    commits: async () => ({ commits: week, unreadable: ["/code/web"] }),
  });
  const fetch = await button("Fetch all");
  await user.click(fetch);
  await screen.findByRole("alert");

  await user.click(fetch);
  await screen.findByText("Fetch failed: api");
  screen.getByText("Cannot be read: web");
  expect(screen.queryByRole("alert")).toBeNull();
  await user.click(screen.getByRole("combobox", { name: "Repositories" }));
  await user.click(await screen.findByRole("option", { name: /copy/ }));
  await waitFor(() => expect(screen.queryByText(/Fetch failed/)).toBeNull());
  await user.click(screen.getByRole("option", { name: "All repositories" }));
  await screen.findByText("Fetch failed: api");
  await user.keyboard("{Escape}");

  await user.click(fetch);
  await waitFor(() => expect(screen.queryByText(/Fetch failed/)).toBeNull());
});

it("says in one line why repositories were not fetched, with details in the tooltip", async () => {
  const fetchRepositories = vi.fn<Commands["fetchRepositories"]>(async () => [
    { path: "/code/api", problem: "failed" },
    { path: "/code/web", problem: "timedOut" },
    { path: "/copy/api", problem: "refused" },
  ]);
  const { user } = open({ fetchRepositories });
  await user.click(await button("Fetch all"));
  const line = await screen.findByText(
    "Fetch skipped: api · Fetch not finished: web · Fetch failed: api",
  );
  expect(line.title.split("\n\n")).toEqual([
    "Skipped to protect local branches and tags, as a remote is mapped to them:\n/copy/api",
    "Not finished after two minutes. Git may still be running:\n/code/web",
    "At least one remote could not be fetched:\n/code/api",
  ]);
});

it("names the repositories that cannot be read", async () => {
  open({ commits: async () => ({ commits: [], unreadable: ["/code/web"] }) });
  await screen.findByText("Cannot be read: web");
  screen.getByText("No commits");
});

it("reports a failure and reads again on request", async () => {
  const commits = vi.fn<Commands["commits"]>(async () => ({ commits: week, unreadable: [] }));
  commits.mockRejectedValueOnce({ code: "gitMissing" });
  const { user } = open({ commits });
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Git was not found. Install it and try again.",
  );
  await user.click(await button("Retry"));
  await screen.findByText("Cap retries");
  expect(screen.queryByRole("alert")).toBeNull();
});
