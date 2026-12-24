import { useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Commands } from "./ipc";
import type { GitChange } from "./bindings";
import { errorCode } from "./errors";
import { ActionButton, DialogClose, Icon, dialogBackdrop, dialogPopup } from "./ui";

export function useGitSetup(api: Commands) {
  return useQuery({ queryKey: ["git", "setup"], queryFn: () => api.gitSetup(), retry: false });
}

/** The setup shown changes only after it was stored. */
function useGitChange(api: Commands) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: Partial<GitChange>) => api.changeGitSetup(change),
    onSuccess: (setup) => {
      // Also drops a read that started before the change.
      void client.invalidateQueries({ queryKey: ["git"] });
      client.setQueryData(["git", "setup"], setup);
    },
  });
}

function split(path: string) {
  const end = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { name: path.slice(end + 1) || path, parent: path.slice(0, Math.max(end, 0)) };
}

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

function Alert({ error }: { error: unknown }) {
  const { t } = useTranslation();
  return (
    <p className="text-danger" role="alert">
      {t("errors." + errorCode(error))}
    </p>
  );
}

function RepositoryName({ path }: { path: string }) {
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

/** The button and the dialog behind it: folder, repositories, identities. */
export function AddRepositories({ api, primary }: { api: Commands; primary?: boolean }) {
  const { t } = useTranslation();
  const [folder, setFolder] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pick = useMutation({ mutationFn: () => api.pickFolder(), onSuccess: setFolder });
  return (
    <>
      <ActionButton
        ref={button}
        primary={primary}
        disabled={pick.isPending}
        focusableWhenDisabled
        onClick={() => pick.mutate()}
      >
        {t("repos.add")}
      </ActionButton>
      {pick.isError && <Alert error={pick.error} />}
      <Dialog.Root open={folder !== null} onOpenChange={(open) => !open && setFolder(null)}>
        <Dialog.Portal>
          <Dialog.Backdrop forceRender className={dialogBackdrop} />
          <Dialog.Popup
            finalFocus={button}
            className={`${dialogPopup} flex h-[min(640px,88vh)] w-[min(620px,92vw)] flex-col`}
          >
            {folder !== null && (
              <Selection api={api} folder={folder} close={() => setFolder(null)} />
            )}
            <DialogClose />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

let scans = 0;

function Selection({ api, folder, close }: { api: Commands; folder: string; close: () => void }) {
  const { t, i18n } = useTranslation();
  const setup = useGitSetup(api);
  const change = useGitChange(api);
  const scan = useQuery({
    queryKey: ["scan", folder],
    queryFn: ({ signal }) => {
      const id = `scan-${++scans}`;
      // Closing the dialog aborts the query.
      signal.addEventListener("abort", () => void api.cancel(id));
      return api.scanFolder(id, folder);
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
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
  const result = !counts.remove
    ? "repos.apply.add"
    : counts.add
      ? "repos.apply.both"
      : "repos.apply.remove";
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
      {confirming ? (
        <ul className="flex-1 overflow-auto p-2">
          {emails.map((email) => (
            <li key={email}>
              <label className={rowStyle}>
                <input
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
          <label className="flex items-center gap-[9px] border-b border-line px-5 py-2.5 text-muted">
            <Icon name="search" />
            <input
              autoFocus
              className="min-w-0 flex-1 text-ink"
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
            {visible.length === 0 && <li className="px-3 py-2 text-muted">{t("repos.noMatch")}</li>}
          </ul>
        </>
      )}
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
            {next ? t("repos.next") : t(result, counts)}
          </ActionButton>
        </footer>
      )}
    </>
  );
}

const rowStyle =
  "flex items-center gap-3 rounded-[7px] px-3 py-2 hover:bg-tint has-disabled:text-muted";
const checkboxStyle = "size-4 shrink-0 accent-accent";
