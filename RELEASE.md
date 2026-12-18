## SimpleToDo 0.2.1

Fixed [#1](https://github.com/submicron13/SimpleToDo/issues/1). You can now create and rename projects with angle brackets, including names like `Product->Research`. SimpleToDo preserves the name in the app and MCP and escapes the brackets in the Markdown filename. Existing projects need no changes.

The project form now displays validation errors directly below the name field.

If you're on v0.2.0, open **Settings → Check for updates** to download and verify the ZIP for your computer.

| Computer | ZIP name contains |
| --- | --- |
| Apple silicon Mac | `darwin-arm64` |
| Windows, Intel or AMD 64-bit | `win32-x64` |
| Linux, Intel or AMD 64-bit | `linux-x64` |

Extract the ZIP before launching. To upgrade, quit SimpleToDo and stop any connected SimpleToDo MCP server. On macOS replace the app bundle. On Windows and Linux replace the extracted application folder. Keep the same path to preserve your agent configuration. Keep your Markdown folder separate from the application.

Version 0.1.0 users need to download this release manually once. The builds have no distribution signing certificate or Apple notarization, so your operating system may display a warning.
