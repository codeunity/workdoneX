import { Button } from "@base-ui/react/button";
import { Dialog } from "@base-ui/react/dialog";
import type { ComponentProps, ReactNode } from "react";
import { useTranslation } from "react-i18next";

const calendar = "M3 5h18v16H3zM3 10h18M8 3v4m8-4v4";
const paths = {
  logo: "M3 5v8l5 5L21 5M3 12v5l5 5L21 9",
  general: "M3 6h4m4 0h10M3 18h10m4 0h4M7 3h4v6H7zM13 15h4v6h-4z",
  appearance:
    "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0",
  about: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 12v4m0-8v.3",
  update: "M12 4v11m-5-5 5 5 5-5M5 20h14",
  close: "M6 6l12 12M18 6 6 18",
  calendar,
  week: calendar + "M7 15h10",
  month: calendar + "M7 14h1m3 0h1m3 0h1M7 17h1m3 0h1",
  search: "M16 16l5 5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className={name === "logo" ? "size-[26px] shrink-0 text-accent" : "size-4 shrink-0"}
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

export function ActionButton(props: ComponentProps<typeof Button>) {
  return (
    <Button
      {...props}
      className="rounded-[7px] border border-line-strong px-2.5 py-1.5 text-[13px] hover:bg-tint"
    />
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
  return (
    <Dialog.Root<"general" | "about">>
      {({ payload = "general" }) => (
        <>
          {update && (
            <Dialog.Trigger payload="about" className={navStyle}>
              <Icon name="update" />
              {t("update.available", { version: update })}
            </Dialog.Trigger>
          )}
          <Dialog.Trigger payload="general" className={navStyle}>
            <Icon name="general" />
            {t("settings")}
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Backdrop className="fixed inset-0 bg-overlay" />
            <Dialog.Popup className="fixed inset-0 m-auto h-[min(740px,90vh)] w-[min(1120px,94vw)] overflow-hidden rounded-[15px] border border-edge bg-dialog shadow-panel">
              <Dialog.Title className="sr-only">{t("settings")}</Dialog.Title>
              {children(payload)}
              <Dialog.Close
                aria-label={t("close")}
                className="absolute right-3 top-3 grid size-8 place-items-center rounded-[7px] hover:bg-tint"
              >
                <Icon name="close" />
              </Dialog.Close>
            </Dialog.Popup>
          </Dialog.Portal>
        </>
      )}
    </Dialog.Root>
  );
}
