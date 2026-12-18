# SimpleToDo

A local desktop task list for macOS, Windows and Linux. The desktop app and its bundled MCP server read and edit the same plain Markdown files. No account, background service or network connection is needed to manage tasks.

## Getting started

Open the packaged SimpleToDo app and accept the default Documents/SimpleToDo folder or choose a dedicated folder. A project is a Markdown file in that folder. Choosing an existing folder makes its top-level Markdown projects accessible to the app and any agent you connect.

Use **Cmd/Ctrl + N** to capture a task. In Today, new tasks are planned for today. In a project, new tasks belong to that project. Inbox holds tasks without a specific project. Examples:

- `Send revised quote #customer`
- `Review onboarding @Product #design tomorrow` (create Product first)
- `Check sensor readings #rnd 2027-01-12`

Today shows unfinished earlier plans as carryover. One date means the day you plan to work on the task. Tags cut across projects. Use **Cmd/Ctrl + K** to search.

Click **Projects** or press `gp` to see all open tasks in active projects, including unscheduled and future work. Each row shows the project name. Inbox stays separate. Use the chevron to collapse the project list or the folder icon to browse individual projects. Agents can request the same overview with `list_tasks` and `{"view":"projects"}`.

## Keyboard

Press **?** for the shortcut reference. Turn Vim commands off in Settings for standard keyboard behavior. In Normal mode, press the keys in a sequence within 800 ms.

| Keys | Action |
| --- | --- |
| j, k · h, l | Move down/up · focus sidebar/list |
| gg, G | First or last item |
| gt, gi, gp | Today, Inbox, Projects |
| Enter | Open or expand |
| o, O | Insert below or above |
| i, a | Edit from the beginning or end |
| x, Space | Toggle completion |
| dd, yy, p | Trash, copy, paste |
| u, Ctrl+r | Undo, redo |
| / | Search |
| Escape | Cancel or leave text entry |

Type normally in text fields. Enter saves a title. Cmd/Ctrl + Enter saves notes.

## Connect a local agent

In Settings, copy the MCP configuration and merge the `simpletodo` entry into your agent's local stdio server configuration. Clients with a form use the same command, argument list and environment variable. Keep `ELECTRON_RUN_AS_NODE=1` scoped to this server. Restart the connection after changing its settings. Copy the configuration again if you move the app, change the task folder or install an update that changes the executable path.

The client launches the server on demand, even with the desktop app closed. Keep the app installed in a stable location. Connected agents can read and change your tasks. Only share email content with an agent permitted to process it.

Example request:

> Turn the email below into tasks. Check for duplicates first, use existing projects and tags, put uncertain items in Inbox and summarize what you added.

SimpleToDo does not fetch your email or send it to a model. Your chosen agent handles the interpretation.

## Editing the files

```md
# Product

- [ ] Review onboarding #design 📅 2027-01-12
    Compare the two options with the product team.
- [x] Send the prototype
```

Write top-level checkboxes with optional trailing tags and a plan date. Indent notes beneath their task. Keep the hidden `<!-- id:… -->` comments the app adds to identify tasks. Archived projects and trashed tasks live in `.archive` and `.trash`. Include hidden folders in backups.

The app watches local edits. The app and server coordinate their writes using a folder lock. Independent editors and sync clients do not honor this lock. Save edits before switching tools and avoid simultaneous edits to the same files across devices. Undo history is local to each running process.

## Development

Use Node.js 24 and npm. From this directory:

```sh
npm ci
npm start
```

- `npm run typecheck` and `npm test` check types and behavior.
- `npm run package` builds the native app in `out/`.
- `npm run smoke` exercises that packaged app with a temporary profile and task folder.
- `npm run make` also creates release archives in `out/make/`.

The desktop workflow runs on native macOS, Windows and Linux runners. Packages are local development builds without distribution signing or notarization.

## Updates

[Download the latest stable release](https://github.com/submicron13/SimpleToDo/releases/latest). Starting with v0.2.0, open **Settings → Check for updates**. The app contacts GitHub only when requested. It sends no task content or local folder paths. Choose **Download ZIP** to save the matching package in a separate folder under Downloads. The app checks its size and GitHub SHA-256 digest before revealing the ZIP. This check detects corrupted downloads. It relies on the security of the GitHub release account.

Quit SimpleToDo, disconnect its MCP server, extract the ZIP and replace the application in its original location. Keep your task folder separate. Reconnect the server after reopening the app.

### Publishing a release

Update RELEASE.md and run `npm version patch --no-git-tag-version` (or select another stable version). Commit both package files and release notes, then push the commit and matching `vX.Y.Z` tag. The desktop workflow tests all three native builds, validates the ZIP files, and publishes the release only when all checks pass. A regular branch push runs checks without publishing.

### Project filenames

Project names like `Product->Research` appear unchanged in the app and MCP. For Windows compatibility, names containing angle brackets use a second dot before the Markdown extension and escape `<`, `>` and `%` as `%3C`, `%3E` and `%25`. For example, `Product->Research` uses `Product-%3EResearch..md`. Ordinary filenames, including literal percent sequences, stay unchanged.
