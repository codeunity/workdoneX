import { Collapsible } from "@base-ui/react/collapsible";
import { useTranslation } from "react-i18next";
import type { Changes, Commit } from "./bindings";
import { Alert, useCommitDetails } from "./Git";
import type { Commands } from "./ipc";
import { IconButton } from "./ui";

/** A list item that opens to the details of the commit. They are read only then. */
export function CommitRow({
  api,
  commit,
  repository,
  time,
}: {
  api: Commands;
  commit: Commit;
  repository: string;
  time: string;
}) {
  const { t } = useTranslation();
  return (
    <Collapsible.Root render={<li />} className="px-[18px] py-2">
      <div className="flex gap-3">
        <time dateTime={commit.time} className="w-16 shrink-0 text-muted tabular-nums">
          {time}
        </time>
        <span className="min-w-0 flex-1 wrap-anywhere">{commit.subject}</span>
        {/* The button is taller than a line. The row does not grow with it. */}
        <span className="-my-1.5 -mr-2">
          <Collapsible.Trigger
            render={(props, { open }) => (
              <IconButton
                {...props}
                icon={open ? "up" : "down"}
                aria-label={t("commits.details", { subject: commit.subject })}
              />
            )}
          />
        </span>
      </div>
      <Collapsible.Panel className="mt-1.5 mb-1 pl-19 text-[13px]">
        <Details api={api} repository={repository} hash={commit.hash} />
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

function Details({ api, repository, hash }: { api: Commands; repository: string; hash: string }) {
  const { t } = useTranslation();
  const query = useCommitDetails(api, repository, hash);
  if (query.isError) return <Alert error={query.error} />;
  if (!query.data)
    return (
      <p role="status" className="text-muted">
        {t("commits.reading")}
      </p>
    );
  const { author, body, changes } = query.data;
  return (
    <>
      {body && <p className="mb-3 whitespace-pre-wrap wrap-anywhere">{body}</p>}
      <p className="flex gap-3 text-muted">
        <span className="min-w-0 flex-1 wrap-anywhere">
          {author.name} &lt;{author.email}&gt;
        </span>
        <code title={hash}>{hash.slice(0, 10)}</code>
      </p>
      {changes && <Lines changes={changes} />}
    </>
  );
}

function Lines({ changes: { files, added, removed } }: { changes: Changes }) {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  return (
    <p className="flex gap-3 text-muted tabular-nums">
      <span>{t("commits.files", { count: files, files: format.format(files) })}</span>
      <span className="text-ok">+{format.format(added)}</span>
      <span className="text-danger">−{format.format(removed)}</span>
    </p>
  );
}
