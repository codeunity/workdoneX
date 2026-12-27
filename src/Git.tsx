import { useRef, useState, type ReactNode, type RefObject } from "react";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery, useQueryClient, type Query } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Commands } from "./ipc";
import type { Author, GitChange, GitSetup } from "./bindings";
import { errorCode } from "./errors";
import { ActionButton, DialogClose, Icon, dialogBackdrop, dialogPopup } from "./ui";

export function useGitSetup(api: Commands) {
  return useQuery({ queryKey: ["git", "setup"], queryFn: () => api.gitSetup(), retry: false });
}

// Goes on elsewhere after the page reloads, as old work may still run.
let started = Date.now();

/** Runs git work that stops when nobody waits for its result any more. */
function untilAborted<T>(api: Commands, signal: AbortSignal, work: (id: string) => Promise<T>) {
  const id = `git-${++started}`;
  signal.addEventListener("abort", () => void api.cancel(id));
  return work(id);
}

/** The user's own commits from the first to the last day (YYYY-MM-DD). */
export function useCommits(api: Commands, setup: GitSetup, firstDay: string, lastDay: string) {
  return useQuery({
    // The core reads the stored setup. In the key, it keeps the commits of an older one from showing.
    queryKey: ["git", "commits", setup, firstDay, lastDay],
    queryFn: ({ signal }) => untilAborted(api, signal, (id) => api.commits(id, firstDay, lastDay)),
    enabled: setup.identities.length > 0,
    retry: false,
  });
}

/** What the list leaves out of a commit. Read once, as a commit never changes. */
export function useCommitDetails(api: Commands, repository: string, hash: string) {
  return useQuery({
    // Not below "git", as fetching or a new setup changes nothing here.
    queryKey: ["commit", repository, hash],
    queryFn: ({ signal }) =>
      untilAborted(api, signal, (id) => api.commitDetails(id, repository, hash)),
    staleTime: Infinity,
    retry: false,
    // After a failure it would read again and announce the error each time.
    refetchOnWindowFocus: false,
  });
}

/** Gets new commits from the remotes. The data says where that did not work and why. */
export function useFetch(api: Commands) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.fetchRepositories(),
    onSuccess: async () => {
      const commits = { queryKey: ["git", "commits"] };
      // Stops a first reading that may miss the new commits. Invalidating alone would keep its result.
      await client.cancelQueries(commits);
      await client.invalidateQueries(commits);
    },
  });
}

/** All git queries but the commits. A new setup changes their key, which stops and restarts them. */
const checks = {
  queryKey: ["git"],
  predicate: ({ queryKey }: Query) => queryKey[1] !== "commits",
};

/** The setup shown changes only after it was stored. */
function useGitChange(api: Commands) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: Partial<GitChange>) => api.changeGitSetup(change),
    onSuccess: async (setup, { untrack }) => {
      // Stops the checks of the old setup. Invalidating alone would reuse their first results.
      await client.cancelQueries(checks);
      // A stopped check brings back its last result, which may name authors of removed repositories.
      if (untrack?.length) void client.resetQueries({ queryKey: ["git", "authors"] });
      void client.invalidateQueries(checks);
      client.setQueryData(["git", "setup"], setup);
    },
  });
}

function split(path: string) {
  const end = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { name: path.slice(end + 1) || path, parent: path.slice(0, Math.max(end, 0)) };
}

export const repositoryName = (path: string) => split(path).name;

/** Turns a calendar date (YYYY-MM-DD) into words such as "yesterday" or "3 days ago". */
export function ago(date: string, language: string, now = new Date()) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today - Date.parse(date)) / 86_400_000);
  if (days < 30)
    return new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(-days, "day");
  // Months and years are rounded, so "last month" could name the wrong one.
  const format = new Intl.RelativeTimeFormat(language);
  if (days < 365) return format.format(-Math.floor(days / 30), "month");
  return format.format(-Math.floor(days / 365), "year");
}

export function Alert({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return (
    <p className="text-danger" role="alert">
      {t("errors." + errorCode(error))}
    </p>
  );
}

export function RepositoryName({ path }: { path: string }) {
  const { name, parent } = split(path);
  return (
    <span className="mr-auto min-w-0">
      <span className="block truncate font-medium">{name}</span>
      <span className="block truncate text-xs text-muted" title={path}>
        {parent}
      </span>
    </span>
  );
}

/**
 * The button and the dialog behind it: folder, repositories, identities.
 * Children replace the button. The dialog stays and moves the focus to `afterSave` in the end.
 */
export function AddRepositories({
  api,
  primary,
  afterSave,
  children,
}: {
  api: Commands;
  primary?: boolean;
  afterSave?: RefObject<HTMLElement | null>;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [folder, setFolder] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const finalFocus = useRef<HTMLElement>(null);
  const pick = useMutation({ mutationFn: () => api.pickFolder(), onSuccess: setFolder });
  const change = useGitChange(api);
  const close = (saved: boolean) => {
    finalFocus.current = (saved && afterSave?.current) || button.current;
    setFolder(null);
    change.reset();
  };
  return (
    <>
      {children || (
        <ActionButton
          ref={button}
          primary={primary}
          disabled={pick.isPending}
          focusableWhenDisabled
          onClick={() => pick.mutate()}
        >
          {t("repos.add")}
        </ActionButton>
      )}
      {!children && pick.isError && <Alert error={pick.error} />}
      <Dialog.Root
        open={folder !== null}
        // Stays open while saving, so that a failure is always seen.
        onOpenChange={(open) => !open && !change.isPending && close(false)}
      >
        <Dialog.Portal>
          <Dialog.Backdrop forceRender className={dialogBackdrop} />
          <Dialog.Popup
            finalFocus={finalFocus}
            className={`${dialogPopup} flex h-[min(640px,88vh)] w-[min(620px,92vw)] flex-col`}
          >
            {folder !== null && (
              <Selection api={api} folder={folder} change={change} close={() => close(true)} />
            )}
            <DialogClose />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function Selection({
  api,
  folder,
  change,
  close,
}: {
  api: Commands;
  folder: string;
  change: ReturnType<typeof useGitChange>;
  close: () => void;
}) {
  const { t, i18n } = useTranslation();
  const setup = useGitSetup(api);
  const scan = useQuery({
    queryKey: ["scan", folder],
    // Closing the dialog aborts the query.
    queryFn: ({ signal }) => untilAborted(api, signal, (id) => api.scanFolder(id, folder)),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    // A failed scan has no data and would otherwise start again by itself.
    refetchOnWindowFocus: false,
  });
  const [search, setSearch] = useState("");
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [declined, setDeclined] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);

  const tracked = new Set(setup.data?.repositories);
  const known = new Set(setup.data?.identities);
  const rows = scan.data ?? [];
  const ticked = (path: string) => ticks[path] ?? tracked.has(path);
  const readable = rows.filter((row) => row.readable);
  const track = readable.filter((row) => ticked(row.path) && !tracked.has(row.path));
  const untrack = readable.filter((row) => !ticked(row.path) && tracked.has(row.path));
  const emails = [...new Set(track.flatMap((row) => row.email ?? []))].filter(
    (email) => !known.has(email),
  );

  const visible = rows.filter((row) =>
    row.path.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const selectable = visible.filter((row) => row.readable);
  const counts = { add: track.length, remove: untrack.length };
  const result =
    counts.add && counts.remove ? "both" : counts.remove ? "remove" : counts.add ? "add" : "none";
  const next = emails.length > 0 && !confirming;

  const save = () =>
    change.mutate(
      {
        track: track.map((row) => row.path),
        untrack: untrack.map((row) => row.path),
        addIdentities: emails.filter((email) => !declined.includes(email)),
      },
      { onSuccess: close },
    );

  return (
    <>
      <header className="border-b border-line px-5 py-3.5 pr-14">
        <Dialog.Title className="text-base font-semibold">
          {t(confirming ? "repos.identities" : "repos.add")}
        </Dialog.Title>
        <p className="truncate text-[13px] text-muted" title={confirming ? undefined : folder}>
          {confirming ? t("repos.identitiesHint") : folder}
        </p>
      </header>
      {/* What is being saved cannot change. Browsers keep a fieldset as wide as its longest line. */}
      <fieldset disabled={change.isPending} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {confirming ? (
          <ul className="flex-1 overflow-auto p-2">
            {emails.map((email, index) => (
              <li key={email}>
                <label className={rowStyle}>
                  <input
                    // A held Enter key must not go from "Next" straight to "Add".
                    autoFocus={index === 0}
                    type="checkbox"
                    className={checkboxStyle}
                    checked={!declined.includes(email)}
                    onChange={(e) =>
                      setDeclined(
                        e.target.checked
                          ? declined.filter((other) => other !== email)
                          : [...declined, email],
                      )
                    }
                  />
                  <span className="truncate font-medium">{email}</span>
                </label>
              </li>
            ))}
          </ul>
        ) : rows.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted">
            {scan.isFetching ? (
              <p role="status">{t("repos.scanning")}</p>
            ) : scan.isError ? (
              <>
                <Alert error={scan.error} />
                <ActionButton onClick={() => void scan.refetch()}>{t("retry")}</ActionButton>
              </>
            ) : (
              <p role="status">{t("repos.empty")}</p>
            )}
          </div>
        ) : (
          <>
            <label className="flex items-center gap-[9px] border-b border-line px-5 py-2.5 text-muted focus-within:border-accent">
              <Icon name="search" />
              <input
                autoFocus
                className="min-w-0 flex-1 text-ink outline-none"
                type="search"
                value={search}
                aria-label={t("repos.search")}
                placeholder={t("repos.search")}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <div className="flex items-center justify-between px-5 py-2 text-xs text-muted">
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  className={checkboxStyle}
                  disabled={selectable.length === 0}
                  checked={selectable.length > 0 && selectable.every((row) => ticked(row.path))}
                  onChange={(e) =>
                    setTicks({
                      ...ticks,
                      ...Object.fromEntries(selectable.map((row) => [row.path, e.target.checked])),
                    })
                  }
                />
                {t("repos.all")}
              </label>
              {t("repos.lastCommit")}
            </div>
            <ul className="flex-1 overflow-auto px-2 pb-2">
              {visible.map((row) => (
                <li key={row.path}>
                  <label className={rowStyle}>
                    <input
                      type="checkbox"
                      className={checkboxStyle}
                      disabled={!row.readable}
                      checked={ticked(row.path)}
                      onChange={(e) => setTicks({ ...ticks, [row.path]: e.target.checked })}
                    />
                    <RepositoryName path={row.path} />
                    <span className="shrink-0 text-[13px] text-muted">
                      {!row.readable
                        ? t("repos.unreadable")
                        : row.lastCommit && ago(row.lastCommit, i18n.language)}
                    </span>
                  </label>
                </li>
              ))}
              {visible.length === 0 && (
                <li className="px-3 py-2 text-muted">{t("repos.noMatch")}</li>
              )}
            </ul>
          </>
        )}
      </fieldset>
      {rows.length > 0 && (
        <footer className="flex items-center gap-2 border-t border-line px-5 py-3">
          <div className="mr-auto">{change.isError && <Alert error={change.error} />}</div>
          {confirming && (
            <ActionButton disabled={change.isPending} onClick={() => setConfirming(false)}>
              {t("repos.back")}
            </ActionButton>
          )}
          <ActionButton
            primary
            disabled={counts.add + counts.remove === 0 || change.isPending || !setup.data}
            // Keeps the keyboard focus here in case saving fails.
            focusableWhenDisabled={change.isPending}
            onClick={(e) => {
              if (next) setConfirming(true);
              // A double click on "Next" must not save addresses nobody has seen.
              else if (!confirming || e.detail < 2) save();
            }}
          >
            {next ? t("repos.next") : t(`repos.apply.${result}`, counts)}
          </ActionButton>
        </footer>
      )}
    </>
  );
}

/** The settings page: what is tracked and whose commits count. */
export function GitSettings({ api }: { api: Commands }) {
  const { t } = useTranslation();
  const setup = useGitSetup(api);
  const change = useGitChange(api);
  const problems = useQuery({
    queryKey: ["git", "problems"],
    queryFn: ({ signal }) => untilAborted(api, signal, api.repositoryProblems),
    retry: false,
  });
  if (!setup.data) return setup.isError ? <Alert error={setup.error} /> : null;
  const { repositories, identities } = setup.data;
  const problem = new Map(problems.data?.map((entry) => [entry.path, entry.problem]));
  const remove = (name: string, value: Partial<GitChange>) => (
    <ActionButton
      aria-label={t("repos.removeNamed", { name })}
      disabled={change.isPending}
      focusableWhenDisabled
      onClick={(e) => {
        // The rows move up, so the second click of a double click would remove the next one.
        if (e.detail > 1) return;
        // The button goes away with its row. Keep the keyboard focus in the list.
        const list = e.currentTarget.closest("ul");
        change.mutate(value, { onSuccess: () => list?.focus({ preventScroll: true }) });
      }}
    >
      {t("repos.remove")}
    </ActionButton>
  );
  return (
    <>
      {change.isError && (
        // Stays in view, as the row that failed may be far down.
        <div className="sticky top-0 bg-dialog px-3 py-2">
          <Alert error={change.error} />
        </div>
      )}
      {problems.isError && (
        <div className="mx-3 mb-3 flex items-center justify-between gap-3">
          <Alert error={problems.error} />
          <ActionButton onClick={() => void problems.refetch()}>{t("retry")}</ActionButton>
        </div>
      )}
      <div className="mx-3 mb-3 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t("repos.title")}</h2>
        <div className="flex items-center gap-3">
          {repositories.length > 0 && problems.isFetching && (
            <span className="text-[13px] text-muted" role="status">
              {t("repos.checking")}
            </span>
          )}
          <AddRepositories api={api} />
        </div>
      </div>
      {repositories.length > 0 && (
        <ul className={cardStyle} tabIndex={-1}>
          {repositories.map((path) => (
            <li key={path} className={cardRowStyle}>
              <RepositoryName path={path} />
              {problem.has(path) && (
                <span className="shrink-0 text-[13px] text-warn">
                  {t("repos." + problem.get(path))}
                </span>
              )}
              {remove(path, { untrack: [path] })}
            </li>
          ))}
        </ul>
      )}
      <h2 className="mx-3 mt-8 text-base font-semibold">{t("repos.identities")}</h2>
      <p className="mx-3 mb-3 text-[13px] text-muted">{t("repos.identitiesHint")}</p>
      <ul className={cardStyle} tabIndex={-1}>
        {identities.map((email) => (
          <li key={email} className={cardRowStyle}>
            <span className="mr-auto truncate font-medium">{email}</span>
            {remove(email, { removeIdentities: [email] })}
          </li>
        ))}
        <li className={cardRowStyle}>
          <AddIdentity
            api={api}
            pending={change.isPending}
            add={(email, done) => change.mutate({ addIdentities: [email] }, { onSuccess: done })}
          />
        </li>
      </ul>
    </>
  );
}

function AddIdentity({
  api,
  pending,
  add,
}: {
  api: Commands;
  pending: boolean;
  add: (email: string, done: () => void) => void;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const input = useRef<HTMLInputElement>(null);
  // Suggestions are a convenience. Typing works without them.
  const authors = useQuery({
    queryKey: ["git", "authors"],
    queryFn: ({ signal }) => untilAborted(api, signal, api.commitAuthors),
    retry: false,
  });
  // Git accepts addresses without an @, so a suggested one may lack it.
  const address = email.trim().toLowerCase();
  const valid = address.includes("@") || authors.data?.some((author) => author.email === address);
  return (
    <form
      className="flex min-w-0 flex-1 items-center gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (pending || !valid) return;
        add(email, () => {
          // Keeps what was typed in the meantime.
          setEmail((current) => (current === email ? "" : current));
          input.current?.focus();
        });
      }}
    >
      <Autocomplete.Root
        items={authors.data ?? []}
        value={email}
        onValueChange={setEmail}
        itemToStringValue={(author: Author) => author.email}
        filter={(author: Author, query) =>
          `${author.name} ${author.email}`.toLowerCase().includes(query.trim().toLowerCase())
        }
        openOnInputClick
      >
        <Autocomplete.Input
          ref={input}
          className="min-w-0 flex-1 rounded-[7px] border border-line-strong bg-surface px-2.5 py-1.5"
          aria-label={t("repos.email")}
          placeholder={t("repos.email")}
        />
        <Autocomplete.Portal>
          <Autocomplete.Positioner sideOffset={4}>
            <Autocomplete.Popup className="max-h-[min(280px,var(--available-height))] w-(--anchor-width) overflow-auto rounded-[9px] border border-edge bg-raised p-1 shadow-panel data-empty:hidden">
              <Autocomplete.List>
                {(author: Author) => (
                  <Autocomplete.Item
                    key={author.email}
                    value={author}
                    className="flex items-center gap-3 rounded-[6px] px-2.5 py-1.5 data-highlighted:bg-accent-soft"
                  >
                    <span className="truncate">{author.name}</span>
                    <span className="ml-auto truncate text-[13px] text-muted">{author.email}</span>
                  </Autocomplete.Item>
                )}
              </Autocomplete.List>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      </Autocomplete.Root>
      <ActionButton type="submit" disabled={pending || !valid} focusableWhenDisabled={pending}>
        {t("repos.addIdentity")}
      </ActionButton>
    </form>
  );
}

const cardStyle = "divide-y divide-line rounded-xl border border-edge";
const cardRowStyle = "flex items-center gap-3 px-[18px] py-[11px]";
const rowStyle =
  "flex items-center gap-3 rounded-[7px] px-3 py-2 hover:bg-tint has-disabled:text-muted";
const checkboxStyle = "size-4 shrink-0 accent-accent";
