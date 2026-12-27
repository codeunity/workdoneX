import { Button } from "@base-ui/react/button";
import { Dialog } from "@base-ui/react/dialog";
import { useRef, type ComponentProps, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

const calendar = "M3 5h18v16H3zM3 10h18M8 3v4m8-4v4";
const paths = {
  general: "M3 6h4m4 0h10M3 18h10m4 0h4M7 3h4v6H7zM13 15h4v6h-4z",
  appearance:
    "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0",
  git: "M7 8v8M7 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4m0 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4m0 0c0 4-10 2-10 6",
  about: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 12v4m0-8v.3",
  update: "M12 4v11m-5-5 5 5 5-5M5 20h14",
  fetch: "M20 12a8 8 0 1 1-2.3-5.7L20 8.5M20 4v4.5h-4.5",
  close: "M6 6l12 12M18 6 6 18",
  calendar,
  week: calendar + "M7 15h10",
  month: calendar + "M7 14h1m3 0h1m3 0h1M7 17h1m3 0h1",
  previous: "M15 6l-6 6 6 6",
  next: "M9 6l6 6-6 6",
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  check: "M5 12l5 5 9-10",
  search: "M16 16l5 5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="size-4 shrink-0"
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
const navStyle =
  "flex min-h-[34px] w-full shrink-0 items-center gap-[11px] rounded-[7px] border border-transparent px-2.5 py-1.5 text-left text-muted hover:bg-tint aria-pressed:bg-accent-soft aria-pressed:font-[550] aria-pressed:text-ink";

export function ActionButton({
  primary,
  ...props
}: ComponentProps<typeof Button> & { primary?: boolean }) {
  return (
    <Button
      {...props}
      className={`shrink-0 rounded-[7px] border px-2.5 py-1.5 text-[13px] aria-disabled:cursor-default aria-disabled:opacity-50 ${
        primary
          ? "border-transparent bg-accent font-medium text-canvas not-aria-disabled:enabled:hover:opacity-90"
          : "border-line-strong not-aria-disabled:enabled:hover:bg-tint"
      }`}
    />
  );
}

export function IconButton({
  icon,
  ...props
}: ComponentProps<typeof Button> & { icon: keyof typeof paths; "aria-label": string }) {
  return (
    <Button
      {...props}
      className="grid size-8 shrink-0 place-items-center rounded-[7px] not-aria-disabled:hover:bg-tint aria-disabled:cursor-default aria-disabled:opacity-50"
    >
      <Icon name={icon} />
    </Button>
  );
}

export const dialogBackdrop = "fixed inset-0 bg-overlay";
export const dialogPopup =
  "fixed inset-0 m-auto overflow-hidden rounded-[15px] border border-edge bg-dialog shadow-panel outline-none";

export function DialogClose() {
  const { t } = useTranslation();
  return (
    <Dialog.Close
      aria-label={t("close")}
      className="absolute right-3 top-3 grid size-8 place-items-center rounded-[7px] hover:bg-tint"
    >
      <Icon name="close" />
    </Dialog.Close>
  );
}

export function NavButton({
  icon,
  children,
  ...rest
}: ComponentProps<typeof Button> & { icon: keyof typeof paths }) {
  return (
    <Button {...rest} className={navStyle}>
      <Icon name={icon} />
      {children}
    </Button>
  );
}
export function SettingsDialog({
  update,
  children,
}: {
  update?: string | null;
  children: (page: "general" | "about") => ReactNode;
}) {
  const { t } = useTranslation();
  const settings = useRef<HTMLButtonElement>(null);
  const about = useRef<HTMLButtonElement>(null);
  return (
    <Dialog.Root<"general" | "about">>
      {({ payload = "general" }) => (
        <>
          {update && (
            <Dialog.Trigger ref={about} payload="about" className={navStyle}>
              <Icon name="update" />
              {t("update.available", { version: update })}
            </Dialog.Trigger>
          )}
          <Dialog.Trigger ref={settings} payload="general" className={navStyle}>
            <Icon name="general" />
            {t("settings")}
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Backdrop className={dialogBackdrop} />
            <Dialog.Popup
              // The update row may be gone by now, or be a new one.
              finalFocus={() => (payload === "about" && about.current) || settings.current}
              className={`${dialogPopup} h-[min(740px,90vh)] w-[min(1120px,94vw)]`}
            >
              <Dialog.Title className="sr-only">{t("settings")}</Dialog.Title>
              {children(payload)}
              <DialogClose />
            </Dialog.Popup>
          </Dialog.Portal>
        </>
      )}
    </Dialog.Root>
  );
}
