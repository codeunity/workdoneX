import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { Commands } from "./ipc";
import { ActionButton } from "./ui";
import { errorCode } from "./errors";
import type { Preferences } from "./bindings";

declare const __COMMIT_DATE__: string;

/** Lives outside the dialog so that closing it does not lose a running update. */
export function useUpdate(api: Commands) {
  // Checks once per app start and after a failed installation. "always" fails when offline instead of
  // waiting silently.
  const check = useQuery({
    queryKey: ["update"],
    queryFn: () => api.checkUpdate(),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    networkMode: "always",
  });
  // The app restarts when this succeeds.
  const install = useMutation({
    mutationFn: () => api.installUpdate(),
    networkMode: "always",
    // The offered version may have been withdrawn.
    onError: () => void check.refetch(),
  });
  // A failed check keeps the version that an earlier one found.
  return { check, install, available: check.isSuccess ? check.data : null };
}

export function About({
  api,
  update: { check, install, available },
  prefs,
}: {
  api: Commands;
  update: ReturnType<typeof useUpdate>;
  prefs: Pick<Preferences, "language" | "date">;
}) {
  const { t } = useTranslation();
  const version = useQuery({
    queryKey: ["version"],
    queryFn: () => api.version(),
    staleTime: Infinity,
    networkMode: "always",
  });
  // A calendar date without a time. UTC keeps the day the same everywhere.
  const date = new Intl.DateTimeFormat(prefs.language, {
    dateStyle: prefs.date,
    timeZone: "UTC",
  }).format(new Date(__COMMIT_DATE__));
  const status = check.isFetching
    ? t("update.checking")
    : check.isError
      ? t("update.unchecked")
      : available
        ? t("update.available", { version: available })
        : t("update.current");
  const installing = install.isPending || install.isSuccess;
  return (
    <>
      <div className="flex min-h-[62px] items-center gap-3 rounded-xl border border-edge px-[18px] py-[15px]">
        <div className="mr-auto">
          <strong className="font-medium">workdoneX {version.data}</strong>
          <span className="text-muted"> · {date}</span>
        </div>
        <span className="text-[13px] text-muted" role="status">
          {installing ? t("update.installing") : status}
        </span>
        {check.isError && !check.isFetching && (
          <ActionButton onClick={() => void check.refetch()}>{t("retry")}</ActionButton>
        )}
        {available && !check.isFetching && !installing && (
          <ActionButton onClick={() => install.mutate()}>{t("update.install")}</ActionButton>
        )}
      </div>
      {install.isError && (
        <p className="mx-3 mt-3 text-danger" role="alert">
          {t("errors." + errorCode(install.error))}
        </p>
      )}
    </>
  );
}
