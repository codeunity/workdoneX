import { useEffect, useState } from "react";
import { commands, type Commands } from "./ipc";
import { ActionButton } from "./ui";
import type { Progress } from "./bindings";
import { errorCode } from "./errors";
import { useTranslation } from "react-i18next";

export function Probe({ api = commands }: { api?: Commands }) {
  const { t } = useTranslation();
  const [version, setVersion] = useState("");
  const [active, setActive] = useState<Progress>();
  const [message, setMessage] = useState<ReturnType<typeof errorCode> | "done">();
  useEffect(() => {
    api
      .version()
      .then(setVersion)
      .catch((e) => setMessage(errorCode(e)));
  }, [api]);
  async function start() {
    const id = crypto.randomUUID();
    setActive({ id, percent: -1 });
    setMessage(undefined);
    try {
      await api.probe(id, (event) => setActive((old) => (old?.id === event.id ? event : old)));
      setMessage("done");
    } catch (e) {
      setMessage(errorCode(e));
    } finally {
      setActive(undefined);
    }
  }
  return (
    <div className="flex items-center gap-3">
      <strong>workdoneX {version}</strong>
      <span role="status">
        {message
          ? message === "done"
            ? t("probe.done")
            : t("errors." + message)
          : active && active.percent >= 0
            ? active.percent + "%"
            : ""}
      </span>
      {active ? (
        <ActionButton
          disabled={active.percent < 0}
          onClick={() => api.cancel(active.id).catch((e) => setMessage(errorCode(e)))}
        >
          {t("probe.cancel")}
        </ActionButton>
      ) : (
        <ActionButton onClick={start}>{t("probe.start")}</ActionButton>
      )}
    </div>
  );
}
