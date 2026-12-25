import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import logo from "../src-tauri/logo.svg";
import i18n, { language } from "./i18n";
import { Icon, NavButton, SettingsDialog } from "./ui";
import { commands, type Commands } from "./ipc";
import { errorCode } from "./errors";
import type { Preferences } from "./bindings";
import { About, useUpdate } from "./About";
import { AddRepositories, GitSettings, useGitSetup } from "./Git";

const scopes = ["today", "yesterday", "week", "lastWeek", "month", "lastMonth"] as const;
type Scope = (typeof scopes)[number];
const schemes = ["system", "light", "dark"] as const;
export function range(scope: Scope, now = new Date()) {
  const day = (offset: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  if (scope === "today" || scope === "yesterday") {
    const date = day(scope === "today" ? 0 : -1);
    return [date, date];
  }
  if (scope === "week" || scope === "lastWeek") {
    const start = (-(now.getDay() + 6) % 7) - (scope === "week" ? 0 : 7);
    return [day(start), day(start + 6)];
  }
  const month = now.getMonth() - (scope === "month" ? 0 : 1);
  return [new Date(now.getFullYear(), month, 1), new Date(now.getFullYear(), month + 1, 0)];
}
/** Changes at midnight. Asks the clock, as a timer may stand still while the computer sleeps. */
function useToday() {
  const [today, setToday] = useState(() => new Date().toDateString());
  useEffect(() => {
    const timer = setInterval(() => setToday(new Date().toDateString()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return new Date(today);
}
const pages = ["general", "appearance", "git", "about"] as const;
function Settings({
  initialPage,
  appUpdate,
  prefs,
  saveError,
  update,
  api,
}: {
  initialPage: (typeof pages)[number];
  appUpdate: ReturnType<typeof useUpdate>;
  prefs: Preferences;
  saveError: unknown;
  update: (p: Preferences) => void;
  api: Commands;
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState(initialPage);
  const [search, setSearch] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const visible = pages.filter((key) => t(key).toLowerCase().includes(search.trim().toLowerCase()));
  const now = new Date();
  const options = {
    language: { en: "English", de: "Deutsch" },
    date: {
      medium: new Intl.DateTimeFormat(prefs.language, { dateStyle: "medium" }).format(now),
      short: new Intl.DateTimeFormat(prefs.language, { dateStyle: "short" }).format(now),
    },
    time: {
      "24": new Intl.DateTimeFormat(prefs.language, { timeStyle: "short", hour12: false }).format(
        now,
      ),
      "12": new Intl.DateTimeFormat(prefs.language, { timeStyle: "short", hour12: true }).format(
        now,
      ),
    },
  };
  return (
    <div
      className="grid h-full grid-cols-[clamp(195px,18vw,240px)_1fr]"
      onKeyDown={(e) => {
        // Not while typing, and not for keys pressed in a dialog above this one.
        const target = e.target as HTMLElement;
        if (e.key === "/" && e.currentTarget.contains(target) && !target.closest("input")) {
          e.preventDefault();
          input.current?.focus();
        }
      }}
    >
      <nav className="flex flex-col overflow-auto border-r border-line bg-rail p-[9px]">
        <label className="mb-2.5 flex items-center gap-[9px] px-[9px] py-[7px] text-muted">
          <Icon name="search" />
          <input
            className="min-w-0 flex-1"
            ref={input}
            type="search"
            value={search}
            aria-label={t("search")}
            placeholder={t("search")}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && visible[0]) setPage(visible[0]);
            }}
          />
          <kbd>/</kbd>
        </label>
        <small className="mx-2.5 mt-[7px] mb-1.5 text-xs text-muted">
          {visible.length ? t("preferences") : t("none")}
        </small>
        {visible.map((key) => (
          <NavButton key={key} icon={key} aria-pressed={key === page} onClick={() => setPage(key)}>
            {t(key)}
          </NavButton>
        ))}
      </nav>
      <article className="overflow-auto">
        <header className="flex h-14 items-center gap-[9px] border-b border-line px-[26px] text-[13px]">
          {t("settings")} <span className="text-muted">/</span> {t(page)}
        </header>
        <section className="mx-auto max-w-[904px] px-7 py-[26px]">
          {saveError != null && (
            <p className="mb-3 text-danger" role="alert">
              {t("errors." + errorCode(saveError))}
            </p>
          )}
          {page === "general" && (
            <>
              <h2 className="mx-3 mb-3 text-base font-semibold">{t("region")}</h2>
              <div className="divide-y divide-line rounded-xl border border-edge">
                {(["language", "date", "time"] as const).map((key) => (
                  <label
                    className="flex items-center justify-between gap-[9px] px-[18px] py-[15px] font-medium"
                    key={key}
                  >
                    {t(key)}
                    <select
                      className="min-w-[130px] rounded-[7px] border border-line-strong bg-surface px-2.5 py-1.5 text-[13px]"
                      value={prefs[key]}
                      onChange={(e) => update({ ...prefs, [key]: e.target.value })}
                    >
                      {Object.entries(options[key]).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </>
          )}
          {page === "appearance" && (
            <>
              <h2 className="mx-3 mb-3 text-base font-semibold">{t("scheme")}</h2>
              <div className="grid grid-cols-3 gap-3">
                {schemes.map((s) => (
                  <button
                    key={s}
                    className="flex min-w-0 flex-col items-center gap-[9px] rounded-xl border border-edge p-2 text-[13px] text-muted hover:bg-tint aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:font-[550] aria-pressed:text-ink"
                    aria-pressed={prefs.scheme === s}
                    onClick={() => update({ ...prefs, scheme: s })}
                  >
                    <span
                      aria-hidden
                      data-mode={s}
                      className="scheme-preview flex aspect-[1.85] w-full overflow-hidden rounded-[7px] border border-edge"
                    >
                      <i />
                      <i />
                    </span>
                    {t(s)}
                  </button>
                ))}
              </div>
            </>
          )}
          {page === "git" && <GitSettings api={api} />}
          {page === "about" && <About api={api} update={appUpdate} prefs={prefs} />}
        </section>
      </article>
    </div>
  );
}

export function App({ api = commands }: { api?: Commands }) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<Scope>("today");
  const today = useToday();
  const client = useQueryClient();
  const queryKey = ["preferences"];
  const query = useQuery({
    queryKey,
    queryFn: () => api.preferences(language),
    staleTime: Infinity,
    retry: false,
    // The data is opened once per start. Reading it again would only blank the error.
    refetchOnWindowFocus: false,
  });
  const save = useMutation({
    scope: { id: "settings" },
    mutationFn: (preferences: Preferences) => api.save(preferences),
    onSuccess: (_, stored) => client.setQueryData(queryKey, stored),
  });
  const appUpdate = useUpdate(api);
  const git = useGitSetup(api);
  const heading = useRef<HTMLHeadingElement>(null);
  // Shows a choice at once. If it cannot be stored, the stored one comes back.
  const prefs = save.isPending ? save.variables : query.data;
  useEffect(() => {
    if (!prefs) return;
    document.documentElement.lang = prefs.language;
    void i18n.changeLanguage(prefs.language);
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () =>
      document.documentElement.classList.toggle(
        "dark",
        prefs.scheme === "dark" || (prefs.scheme === "system" && media.matches),
      );
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [prefs]);
  if (query.isError)
    return (
      <main>
        <section className="mx-auto max-w-xl p-8">
          <h1 className="text-[23px] font-[650] tracking-[-0.6px]">workdoneX</h1>
          <p className="mb-3 text-danger" role="alert">
            {t("errors." + errorCode(query.error))}
            {errorCode(query.error) !== "newerDatabase" && ` ${t("restart")}`}
          </p>
          {/* An update may be the only way to repair this. */}
          <About api={api} update={appUpdate} prefs={{ language, date: "medium" }} />
        </section>
      </main>
    );
  if (!prefs) return null;
  const [start, end] = range(scope, today);
  const format = new Intl.DateTimeFormat(prefs.language, {
    dateStyle: prefs.date,
  });
  return (
    <div className="grid h-screen grid-cols-[218px_1fr] max-[1050px]:grid-cols-[184px_1fr]">
      <aside className="flex flex-col overflow-auto border-r border-line bg-sidebar px-3 pb-3.5">
        <div className="mx-[9px] mb-4 flex h-14 shrink-0 items-center gap-[9px] text-[17px] font-[650] tracking-[-0.6px]">
          <img src={logo} alt="" draggable={false} className="size-[26px] shrink-0" />
          workdoneX
        </div>
        <small className="mx-2.5 mt-[7px] mb-1.5 text-xs text-muted">{t("dates")}</small>
        {scopes.map((key, i) => (
          <NavButton
            icon={i < 2 ? "calendar" : i < 4 ? "week" : "month"}
            key={key}
            aria-pressed={scope === key}
            onClick={() => setScope(key)}
          >
            {t(key)}
          </NavButton>
        ))}
        <hr className="mt-auto mb-2 border-line" />

        <SettingsDialog update={appUpdate.available}>
          {(page) => (
            <Settings
              initialPage={page}
              appUpdate={appUpdate}
              api={api}
              prefs={prefs}
              saveError={save.error}
              update={save.mutate}
            />
          )}
        </SettingsDialog>
      </aside>
      <main className="overflow-auto">
        <section className="mx-auto max-w-[1180px] px-[clamp(22px,3.8%,48px)] py-[23px] max-[1050px]:p-5">
          <h1 ref={heading} tabIndex={-1} className="text-[23px] font-[650] tracking-[-0.6px]">
            {t("review")}
          </h1>
          <div className="mt-4 flex w-fit items-center gap-[9px] rounded-[7px] border border-line-strong px-2.5 py-1.5 text-[13px]">
            <Icon name="calendar" />
            {format.formatRange(start, end)}
          </div>
          <div className="flex h-[35vh] flex-col items-center justify-center gap-3 text-muted">
            {git.data ? (
              <AddRepositories primary api={api} afterSave={heading}>
                {git.data.repositories.length > 0 &&
                  t("repos.count", { count: git.data.repositories.length })}
              </AddRepositories>
            ) : (
              git.isError && (
                <p className="text-danger" role="alert">
                  {t("errors." + errorCode(git.error))}
                </p>
              )
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
