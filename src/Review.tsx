import { useRef, useState, type ReactNode } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { useTranslation } from "react-i18next";
import type { FetchProblem, GitSetup, Preferences } from "./bindings";
import {
  AddRepositories,
  Alert,
  RepositoryName,
  repositoryName,
  useCommits,
  useFetch,
  useGitSetup,
} from "./Git";
import { CommitRow } from "./CommitRow";
import type { Commands } from "./ipc";
import { isoDay, range, type Scope } from "./scope";
import { ActionButton, Icon, IconButton } from "./ui";

/** The main view: the user's commits of the chosen days. */
export function Review({
  api,
  prefs,
  scope,
  setScope,
  today,
}: {
  api: Commands;
  prefs: Preferences;
  scope: Scope;
  setScope: (scope: Scope) => void;
  today: Date;
}) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const setup = useGitSetup(api);
  const fetch = useFetch(api);
  const [selected, setSelected] = useState<string[]>([]);
  const [start, end] = range(scope, today);
  const { repositories, identities } = setup.data ?? { repositories: [], identities: [] };
  // A selected repository may no longer be tracked.
  const filter = selected.filter((path) => repositories.includes(path));
  const step = (by: number) => setScope({ ...scope, offset: scope.offset + by });
  return (
    <section className="mx-auto max-w-[1180px] px-[clamp(22px,3.8%,48px)] py-[23px] max-[1050px]:p-5">
      <h1 ref={heading} tabIndex={-1} className="text-[23px] font-[650] tracking-[-0.6px]">
        {t("review")}
      </h1>
      <div className="mt-4 flex flex-wrap gap-2.5 text-[13px]">
        <div className="flex w-[290px] items-center justify-between rounded-[7px] border border-line-strong">
          <IconButton icon="previous" aria-label={t("previousDates")} onClick={() => step(-1)} />
          <span aria-live="polite" className="flex items-center gap-[9px]">
            <Icon name="calendar" />
            {new Intl.DateTimeFormat(prefs.language, { dateStyle: prefs.date }).formatRange(
              start,
              end,
            )}
          </span>
          <IconButton
            icon="next"
            aria-label={t("nextDates")}
            disabled={scope.offset >= 0}
            focusableWhenDisabled
            onClick={() => step(1)}
          />
        </div>
        {repositories.length > 1 && (
          <RepositoryFilter repositories={repositories} selected={filter} onChange={setSelected} />
        )}
        {repositories.length > 0 && identities.length > 0 && (
          <ActionButton
            disabled={fetch.isPending}
            focusableWhenDisabled
            onClick={() => fetch.mutate()}
          >
            <span className="flex items-center gap-1.5">
              <span className={fetch.isPending ? "motion-safe:animate-spin" : undefined}>
                <Icon name="fetch" />
              </span>
              {t("commits.fetch")}
            </span>
          </ActionButton>
        )}
        <span role="status" className="sr-only">
          {fetch.isPending && t("commits.fetching")}
        </span>
      </div>
      {setup.data ? (
        <div className={repositories.length > 0 ? undefined : emptyStyle}>
          <AddRepositories primary api={api} afterSave={heading}>
            {repositories.length > 0 && (
              <CommitList
                // Other dates start with closed rows, also those that were read before.
                key={`${isoDay(start)} ${isoDay(end)}`}
                api={api}
                prefs={prefs}
                setup={setup.data}
                filter={filter}
                fetch={fetch}
                firstDay={isoDay(start)}
                lastDay={isoDay(end)}
              />
            )}
          </AddRepositories>
        </div>
      ) : (
        setup.isError && (
          <Empty>
            <Alert error={setup.error} />
          </Empty>
        )
      )}
    </section>
  );
}

const emptyStyle = "flex h-[35vh] flex-col items-center justify-center gap-3 text-muted";
function Empty({ children }: { children: ReactNode }) {
  return <div className={emptyStyle}>{children}</div>;
}

/** Stands for no selection, so that repositories tracked later are included. */
const ALL = "";

function RepositoryFilter({
  repositories,
  selected,
  onChange,
}: {
  repositories: string[];
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  const { t } = useTranslation();
  const [first] = selected;
  return (
    <Combobox.Root
      multiple
      items={[ALL, ...repositories]}
      itemToStringLabel={(path) => path || t("commits.all")}
      value={first === undefined ? [ALL] : selected}
      onValueChange={(next) =>
        onChange(first !== undefined && next.includes(ALL) ? [] : next.filter((p) => p !== ALL))
      }
      // Keeps the search while several of its results are ticked.
      onInputValueChange={(_, details) => {
        if (details.isItemPress) details.cancel();
      }}
    >
      <Combobox.Trigger
        aria-label={t("repos.title")}
        className="flex w-[240px] items-center gap-[9px] rounded-[7px] border border-line-strong px-2.5 py-1.5 text-left hover:bg-tint"
      >
        <Icon name="git" />
        <span className="mr-auto truncate">
          {first === undefined
            ? t("commits.all")
            : selected.length === 1
              ? repositoryName(first)
              : t("repos.count", { count: selected.length })}
        </span>
        <Icon name="down" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner align="start" sideOffset={4}>
          <Combobox.Popup
            aria-label={t("repos.title")}
            className="flex max-h-[min(420px,var(--available-height))] w-[340px] flex-col overflow-hidden rounded-[9px] border border-edge bg-raised shadow-panel"
          >
            <label className="flex items-center gap-[9px] border-b border-line px-3 py-2 text-muted focus-within:border-accent">
              <Icon name="search" />
              <Combobox.Input
                className="min-w-0 flex-1 text-ink outline-none"
                aria-label={t("repos.search")}
                placeholder={t("repos.search")}
              />
            </label>
            <Combobox.Empty className="px-3 py-2 text-muted empty:hidden">
              {t("repos.noMatch")}
            </Combobox.Empty>
            <Combobox.List aria-label={t("repos.title")} className="overflow-auto p-1 empty:hidden">
              {(path: string) => (
                <Combobox.Item
                  key={path}
                  value={path}
                  className="flex items-center gap-3 rounded-[6px] px-2.5 py-1.5 data-highlighted:bg-accent-soft"
                >
                  <span className="size-4 shrink-0 text-accent">
                    <Combobox.ItemIndicator>
                      <Icon name="check" />
                    </Combobox.ItemIndicator>
                  </span>
                  {path === ALL ? (
                    <span className="font-medium">{t("commits.all")}</span>
                  ) : (
                    <RepositoryName path={path} />
                  )}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

/** Keeps the order in which the groups first appear. */
function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return [...groups];
}

/** The many failures of a lost connection come last, so that they do not push the others out of view. */
const fetchProblems: FetchProblem[] = ["refused", "timedOut", "failed"];

function CommitList({
  api,
  prefs,
  setup,
  filter,
  fetch,
  firstDay,
  lastDay,
}: {
  api: Commands;
  prefs: Preferences;
  setup: GitSetup;
  filter: string[];
  fetch: ReturnType<typeof useFetch>;
  firstDay: string;
  lastDay: string;
}) {
  const { t } = useTranslation();
  const query = useCommits(api, setup, firstDay, lastDay);
  if (setup.identities.length === 0)
    return (
      <Empty>
        <p>{t("commits.noIdentities")}</p>
      </Empty>
    );
  if (!query.data)
    return (
      <Empty>
        {query.isError ? (
          <>
            <Alert error={query.error} />
            <ActionButton onClick={() => void query.refetch()}>{t("retry")}</ActionButton>
          </>
        ) : (
          <p role="status">{t("commits.reading")}</p>
        )}
      </Empty>
    );

  const shown = (path: string) => filter.length === 0 || filter.includes(path);
  const unreadable = query.data.unreadable.filter(shown);
  // Those that are gone or unreadable need no second mention.
  const unfetched = (fetch.data ?? []).filter(
    ({ path }) => shown(path) && setup.repositories.includes(path) && !unreadable.includes(path),
  );
  const unfetchedBy = fetchProblems.flatMap((problem) => {
    const paths = unfetched.filter((entry) => entry.problem === problem).map(({ path }) => path);
    return paths.length > 0 ? [{ problem, paths }] : [];
  });
  const error = query.error ?? fetch.error;
  const commits = query.data.commits.flatMap((commit) => {
    // Clones share a commit. It appears once, under the first of them.
    const repository = commit.repositories.find(shown);
    return repository === undefined ? [] : [{ ...commit, repository }];
  });
  const days = groupBy(commits, (commit) => commit.time.slice(0, 10)).reverse();
  const dayFormat = new Intl.DateTimeFormat(prefs.language, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const timeFormat = new Intl.DateTimeFormat(prefs.language, {
    timeStyle: "short",
    hourCycle: prefs.time === "24" ? "h23" : "h12",
  });
  return (
    <>
      {(error || unreadable.length > 0 || unfetched.length > 0) && (
        <div className="mx-3 mt-5 text-[13px]">
          {error && <Alert error={error} />}
          {unreadable.length > 0 && (
            <p className="text-warn">
              {t("commits.unreadable", { names: unreadable.map(repositoryName).join(", ") })}
            </p>
          )}
          {unfetched.length > 0 && (
            // Offline these are all repositories. One line has to do, with the details in the tooltip.
            <p
              role="status"
              className="truncate text-warn"
              title={unfetchedBy
                .map(({ problem, paths }) => [t(`commits.why.${problem}`), ...paths].join("\n"))
                .join("\n\n")}
            >
              {unfetchedBy
                .map(({ problem, paths }) =>
                  t(`commits.unfetched.${problem}`, {
                    names: paths.map(repositoryName).join(", "),
                  }),
                )
                .join(" · ")}
            </p>
          )}
        </div>
      )}
      {days.length === 0 && (
        <Empty>
          <p role="status">{t("commits.none")}</p>
        </Empty>
      )}
      {days.map(([day, commits]) => (
        <section key={day} className="mt-6">
          <h2 className="mx-3 mb-3 text-base font-semibold">
            {dayFormat.format(new Date(`${day}T00:00`))}
          </h2>
          {groupBy(commits, (commit) => commit.repository).map(([path, commits]) => (
            <section key={path} className="mb-3 overflow-hidden rounded-xl border border-edge">
              <h3 className="truncate bg-tint px-[18px] py-2.5 font-medium" title={path}>
                {repositoryName(path)}
              </h3>
              <ul className="divide-y divide-line border-t border-line">
                {commits.map((commit) => (
                  <CommitRow
                    key={commit.hash}
                    api={api}
                    commit={commit}
                    repository={path}
                    time={timeFormat.format(new Date(commit.time))}
                  />
                ))}
              </ul>
            </section>
          ))}
        </section>
      ))}
    </>
  );
}
