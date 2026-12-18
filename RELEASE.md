## SimpleToDo 0.3.0

Click **Projects** or press `gp` for a single list of open tasks across all active projects. Each task shows its project, and you can edit or complete it right there. The overview includes future and unscheduled work and leaves out Inbox, completed tasks, archived projects and Trash. [Issue #2](https://github.com/submicron13/SimpleToDo/issues/2)

The chevron still collapses the sidebar list, and the folder icon opens the project directory. Agents can use `list_tasks` with `{"view":"projects"}` for the same overview.

On v0.2.x, open **Settings → Check for updates** to download and verify the ZIP for your computer.

| Computer | ZIP name contains |
| --- | --- |
| Apple silicon Mac | `darwin-arm64` |
| Windows, Intel or AMD 64-bit | `win32-x64` |
| Linux, Intel or AMD 64-bit | `linux-x64` |

Extract the ZIP before launching. To upgrade, quit SimpleToDo and stop any connected SimpleToDo MCP server. On macOS replace the app bundle. On Windows and Linux replace the extracted application folder. Keep the same path to preserve your agent configuration. Keep your Markdown folder separate from the application.

Version 0.1.0 users need to download this release manually once. The builds have no distribution signing certificate or Apple notarization, so your operating system may display a warning.
