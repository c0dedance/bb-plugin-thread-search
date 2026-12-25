import { definePluginApp, experimental_lazy } from "@get-bb/plugin-sdk/app";
import { overlayStore } from "./src/ui/overlay-store";

const SearchSpotlightOverlay = experimental_lazy(() =>
  import("./src/ui/SpotlightOverlay.js").then((mod) => ({
    default: mod.SearchSpotlightOverlay,
  })),
);

const SettingsPanel = experimental_lazy(() =>
  import("./src/ui/SettingsPanel.js").then((mod) => ({
    default: mod.SettingsPanel,
  })),
);

export default definePluginApp((app) => {
  app.commands.register({
    id: "open-search",
    title: "Thread Search: Natural language search",
    defaultShortcut: { key: "k", mod: true, shift: true },
    run: () => {
      overlayStore.toggle();
    },
  });

  app.experimental_sidebarFooter.register({
    kind: "action",
    id: "open-search",
    label: "Natural language thread search",
    icon: "Sparkles",
    onActivate: () => {
      overlayStore.toggle();
    },
  });

  app.slots.experimental_appOverlay({
    id: "spotlight",
    component: SearchSpotlightOverlay,
  });

  app.slots.settingsSection({
    id: "index-status",
    title: "Thread Index & Shortcut",
    description:
      "Inspect the local SQLite thread index and trigger manual synchronization.",
    component: SettingsPanel,
  });
});
