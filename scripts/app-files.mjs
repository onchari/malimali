// Lists the files the app needs offline, as paths relative to the project root.
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(fileURLToPath(import.meta.url), "../..");

const list = (folder, extension) =>
  readdirSync(path.join(root, folder), { recursive: true })
    .map((file) => folder + "/" + String(file).split(path.sep).join("/"))
    .filter((file) => file.endsWith(extension));

export function appFiles() {
  return [
    "",
    "index.html",
    "boot.js",
    "manifest.json",
    "icon-192.png",
    "icon-512.png",
    "app.css",
    ...[
      ...list("styles", ".css"),
      ...list("Inventory", ".css"),
      ...list("Inventory", ".html"),
      ...list("Sales", ".css"),
      ...list("Sales", ".html"),
      ...list("Sync_UI_plugin/src", ".css"),
      ...list("Sync_UI_plugin/src", ".js"),
      ...list("Sync_UI_plugin/assets/icons", ".svg"),
      ...list("fonts", ".css"),
      ...list("fonts", ".woff2"),
      // Sample data is never needed in the shop.
      ...list("js", ".js").filter((file) => !file.startsWith("js/dev/")),
    ].sort(),
  ].map((file) => "./" + file);
}
