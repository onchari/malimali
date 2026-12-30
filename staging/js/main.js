// Entry point: mounts the page fragments, then loads the features that use them.
import "./ui/actions.js?build=80e509788720"; // First, so a tap runs its action before anything else sees it.
import { mountShell } from "./app/shell.js?build=80e509788720";

try {
  await mountShell();
  await import("./app/features.js?build=80e509788720");
  const { initializeBundledPlugins } = await import(
    "./settings/plugin-manager.js?build=80e509788720"
  );
  await initializeBundledPlugins();
} catch (error) {
  console.error("[APP BOOT]", error);
  const errorMessage = document.getElementById("app-boot-error");
  if (errorMessage) {
    errorMessage.textContent =
      "The app could not load all features. Check your connection and refresh the page.";
    errorMessage.hidden = false;
  }
}
