import { Menu, type MenuItemConstructorOptions } from "electron";

/**
 * The app's menu. Native menus with every shortcut are DT3's; this one
 * gives what a desktop app cannot do without.
 *
 * **No Undo or Redo item.** A menu item with Cmd/Ctrl+Z takes the key
 * before the page sees it and runs Chromium's own text undo, which knows
 * nothing of the engine's history — Cmd+Z would undo letters in a field
 * instead of the last change (ARCHITECTURE invariant 45: history shortcuts go
 * through `historyKey`, in the page). The clipboard items stay: on macOS
 * Cmd+C/X/V/A reach a text field only through the Edit menu.
 *
 * No zoom items either: Cmd+= and Cmd+− are the Page view's zoom.
 */
export function appMenu(options: { devTools: boolean; seed: () => void }): Menu {
  const mac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            label: "Inevoice",
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : [{ label: "File", submenu: [{ role: "quit" }] } satisfies MenuItemConstructorOptions]),
    {
      label: "Edit",
      submenu: [{ role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "pasteAndMatchStyle" }, { role: "delete" }, { role: "selectAll" }],
    },
    { label: "View", submenu: [{ role: "reload" }, { role: "togglefullscreen" }] },
    { role: "windowMenu" },
    ...(options.devTools
      ? [
          {
            label: "Developer",
            submenu: [
              { label: "Seed the worked example", click: options.seed },
              { role: "toggleDevTools" },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
  ];
  return Menu.buildFromTemplate(template);
}
