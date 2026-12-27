# workdoneX — product idea

Status: draft. Combines `ideas.md`, `projects-concept.md`, mockup feedback up to revision 6, two settling
rounds with a peer model (GPT Astra 6.3) and Christoph's decisions.

---

## Why

At the end of a working day (or week) a codeunity team member wants to know:
**"What did I work on, for which project?"** Often they then report it, as a time record in codeunity
time (which becomes the invoice at the end of the month) or somewhere else.

The answer is scattered today: commits in several repositories, agent sessions in Claude Code, Codex and
T3 Code, meetings in the calendar, the time the computer was on. Gathering it by hand is slow, and work
that never became a commit gets forgotten.

workdoneX gathers that **evidence of work done** and shows it per day and project. It helps to summarize
it and, optionally, to report it to codeunity time.

The predecessor, the `workdone` CLI, covers only git commits. workdoneX sits next to it and starts from
scratch; workdone will probably become obsolete.

## Who

- The whole codeunity team. Everyone installs the app and configures it for themselves.
- You see **your own work**: the identities you configure. Git data is public, so choosing someone else's
  git identity is allowed.

## Use cases

Three levels, all valid. Each builds on the one before; none is required.

1. **See** — what did I do on a day or in a range? A timeline and a terse list. No reporting, no
   summarizing. This is the home of the app.
2. **Summarize** — let an agent summarize the work, per project or across everything visible, e.g. to
   write a time record by hand in codeunity time or any other system.
3. **Report** — guided reporting to codeunity time: per project, summarize and post time records to the
   linked time project. A bonus for those who use the integration.

### What a codeunity time record is

A **day**, a **time project**, a **duration**, a **description**, and **on site or remote**.

- There is **no start or end time**. The timeline helps to remember the day; records are durations.
- Durations in **0.5 h steps** (as in codeunity time's own form), at most 12 h.
- "On site" ("Vor Ort") means at the customer, billed with its own rate. Being in the codeunity office
  is not "on site".
- Records that are part of an invoice (being prepared or done) are locked: shown with a lock icon,
  read-only.
- Several records per day and time project are normal.
- The invoice adds up hours per time project (on site and remote separately); the attached report lists
  every record with its description.

## Core concepts

### Evidence

Anything that shows work was done: a commit, an agent session, a meeting. Evidence has a time (a point or
an interval) and belongs to at most one project. A session has a start and an end; a commit is a point
in time.

### Day context (later)

Hints about the working day that belong to no project: computer on/off and activity, active applications,
office presence. They frame the day and never count as work on a project. Office presence is a weak hint:
usually only "entered the office", nothing for home office.

### Projects

**A project is a named group of work you want to review and report together.** It is the only project
concept in workdoneX.

- Only the **name** is required. Icon and color are set by default and can be changed (like T3 Code).
- A project collects **where you work on it**: local git repositories (also several, also several
  checkouts or worktrees of one repository — a commit counts once), folders, agent workspaces.
- Projects are suggested, never created silently:
  - **Scan a folder** (as in workdone): every git repository below a root is offered.
  - **From recent work**: T3 Code projects, Codex projects, and the folders agent sessions ran in.
  - **From codeunity time**: "Create linked project" from a time project (linked 1:1).
- Projects stay the same when you sign in, sign out or switch accounts.

### Assigning evidence

- Each piece of evidence belongs to **one project**. A manual assignment always wins and can become a rule.
- Why an item belongs to a project ("matched through repository harbor-web") is shown in the item's
  details, not in the list.
- Evidence that matches no project, or several, is in **Unassigned**. It is left out of summaries and
  reports until assigned. Assigning happens in the item's details.

### Sources

Sources add evidence. Each can be switched on or off and configured on its own; all are optional.
Settings of a source live with the source (e.g. git identities under Git).

| Source | Adds |
|---|---|
| Git | commits of your identities in your projects' local repositories |
| Agent sessions | sessions from Claude Code, Codex, T3 Code — also work that never became a commit; the same session seen by T3 Code and by Claude/Codex is shown once |
| Later: computer activity, Microsoft 365 calendar, active applications, office presence | day context and meetings |

### Integrations

Integrations connect workdoneX to other systems. Today only **codeunity time**. When an integration is
active, everything it offers is active; there are no feature switches.

**codeunity time**

- Sign-in (Keycloak) lives only here. The app never asks for a sign-in anywhere else.
- After sign-in, the time projects you can see are listed (searchable). For each time project you assign
  one or more workdoneX projects. **Each workdoneX project belongs to at most one time project.**
  That is the whole setup. Shortcut: "Create linked project".
- Reporting always goes to the linked time project (no switching per record). For e.g. support work,
  create a separate workdoneX project linked to the support time project.
- Links belong to the account. Signing out keeps the projects. Changing a link affects only new records.

### Summaries

- One feature, used in three places:
  - **main heading** — one summary across all visible projects and dates;
  - **project heading** — one summary for that project;
  - **report dialog** — turned into the record description.
- Shown inline, collapsible, editable, copyable. Edited text is never overwritten silently.
- Summaries cite their evidence so they can be checked.
- Summary writers: Claude (Claude Code) and Codex (GPT models) — through the locally installed CLIs and the
  user's own subscription, as T3 Code does it. No API keys. All optional. Without an agent the user writes text
  themselves.
- Settings → **Summaries**: default writer/model, effort, verbosity, and **input level** (titles and
  metadata / selected excerpts / full transcripts). Each can be changed before a summary. Default input
  level: titles and metadata. The user sees a preview of what is sent to which agent before it is sent.
- Session sources (Claude Code, Codex, T3 Code) and summary writers (Claude, Codex) are two separate lists.

## Main view

- **Scope bar**: date picker · projects · sources (projects and sources use the same multi-select;
  "Manage projects" and "Add project" inside the projects picker).
- **Timeline** of the scope, across all selected projects.
- **Evidence list** below, grouped by **day**, then by **project**:
  - project heading: color, name, and its actions;
  - each row: time, source icon, title, chevron. Nothing else: no project label, no status.
  - the chevron expands the row **inline** with details (source, repository/folder, duration, why it
    belongs to the project, change assignment; for a commit see "First release");
  - clicking an item in the timeline scrolls to and expands its row;
  - **Unassigned (n)** is the last group.
- **Project heading actions**:

  | State | Actions |
  |---|---|
  | signed out | Summarize |
  | signed in, project not linked | Summarize · Link to time |
  | signed in, linked | Summarize · Report time |
  | signed in, unfinished report | Summarize · Resume report |

- The overview shows **no booking status** (no "in draft", no booked totals). That lives in the report
  dialog.
- Little prose: no explanatory sentences or repeated labels.

## Report time (dialog)

Opens from a project heading, as a **dialog**. It never switches the main view.

- One record per **workdoneX project and day**, to the linked time project.
- Per day: the project's evidence of that day (compact), **existing records** of that day and time
  project (locked ones with a lock), then the new record: **duration** (0.5 h steps), **description**
  (typed or from a summary), **on site / remote** (must be chosen).
- **Duration hint**: session time of the day (overlapping sessions merged, clipped to the day) is shown as
  a hint next to the empty field. Nothing is prefilled; the user types the duration. Commits add no time.
  Concurrent sessions are not double counted. Nothing is subtracted automatically.
- Opened from a day: that day. When a range is selected, the dialog offers to extend to the range: one
  compact section per day, one expanded at a time. A day without evidence can be added.
- More than one record for a day can be added by hand.
- The post button names the result: "Post 4 records · 12.5 h".
- Closing keeps the edits (→ "Resume report" in the heading). Opening without editing creates nothing.
- The description shown is exactly what is posted. Evidence references, paths and session content stay
  local.
- Existing records are only shown; editing them happens in codeunity time.

## App

- Look and feel like T3 Code: dense, calm, sidebar left, main area right. One consistent content width.
- Sidebar: quick dates (today, yesterday, this week, last week, this month, last month), saved scopes once
  the first one is saved; bottom left: settings, update available. No sign-in or account entry.
- Dialogs in the style of T3 Code's settings.
- Settings: General (language de/en, date/time), Appearance (color scheme, themes), Projects, Sources
  (Git with identities, Agent sessions), Summaries, **Integrations** (codeunity time), About & updates.
  Features that are not available yet are not shown.
- Light and dark mode, themes possible later. Fast startup.

## Constraints

- Windows and macOS.
- Usable without sign-in and without any agent.
- Releases via GitHub; nice to have: in-app update with changelog.
- Extensible: new sources and integrations can be added easily.
- Privacy: sessions stay local unless the user sends them; tracking active applications is opt-in.
- Tech stack: see `architecture.md`.

## First release

Git only, as the `workdone` CLI does it, with a better interface.

- **Repositories**: scan a folder and tick the repositories to track. One entry per repository; linked
  worktrees belong to it. Only repositories that are available locally. A repository is not a project.
- **Identities**: the email addresses that mark a commit as yours. New ones that git uses in the ticked
  repositories are offered for confirmation. More can be added from the authors found there or typed.
- **Commits** of these identities for the chosen dates, read live from git, grouped by day and repository.
  Arrows step through the dates by day, week or month. The list can be limited to some repositories. A
  commit in several clones is shown once.
- **Details** of a commit, inline below its row: the rest of the message, the author as recorded, the number of
  files and of lines added and removed, the short hash. Merges show no lines, as most are the work of others.
- **Fetching** on request, for commits pushed from another computer. It uses the access that git already has.
  Nothing is fetched by itself, and there is no sign-in.

## Later

- Projects, which can group several repositories, assignment, Unassigned.
- Agent sessions from Claude Code, Codex, T3 Code.
- Summaries (Claude, Codex).
- codeunity time: sign-in, project links, existing records, report dialog, posting.
- Computer activity. Adding a source must be easy.
- Month review, splitting one piece of evidence across projects, switching a record to another time project,
  Microsoft 365 calendar, active applications, office presence, other outputs (copy/export, status report,
  issue tracker worklogs), automatic duration estimation, remote-only repositories.

## Known issue in codeunity time

The time API creates records but returns no IDs and has no protection against a repeated request. After an
interrupted post, workdoneX cannot tell safely what was created. codeunity/time#431 adds a single-record create
that is safe to repeat; posting is built on it.
