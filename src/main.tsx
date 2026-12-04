import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "./App.tsx";
import { logError } from "./utils/logger.ts";
import { showToast } from "./utils/utils.ts";
import { loadDatabase } from "./state/state.ts";
import { getTheme } from "./state/settings-repository.ts";
import { applyTheme } from "./navigation.ts";
import { CLOUD_ENABLED, watchAuth, loadRole, signOutUser } from "./state/cloud.ts";
import { LoginScreen } from "./components/layout/LoginScreen.tsx";

window.addEventListener("error", e => {
  logError("main", "erreur non gérée", e.error || e.message);
  showToast("Une erreur inattendue est survenue. Voir la console pour les détails.", "error");
});

window.addEventListener("unhandledrejection", e => {
  logError("main", "promesse rejetée non gérée", e.reason);
  showToast("Une erreur inattendue est survenue. Voir la console pour les détails.", "error");
});

async function startApp(root: Root) {
  // Blocking, in this order, before the first render: appState must hold real data (not
  // defaults) and the theme must be applied before React ever paints, or the app would flash
  // empty/default content and the wrong theme for a frame. Everything else the app used to wire
  // up here at startup (activity drawer/backup/reconciliation/calendar/datepicker handlers,
  // dropdown population, saved UI state) now happens in App.tsx's own mount effect instead —
  // it doesn't need to block the first paint, just to run once React has actually committed.
  await loadDatabase();
  applyTheme(getTheme() || "dark");
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

document.addEventListener("DOMContentLoaded", () => {
  const rootElement = document.getElementById("root");
  if (!rootElement) return;
  const root = createRoot(rootElement);

  if (!CLOUD_ENABLED) {
    void startApp(root);
    return;
  }

  // Cloud mode: nothing loads until a user with an authorized role is signed in.
  let started = false;
  watchAuth(async user => {
    if (started) {
      // Signed out (here or in another tab) after the app was running: start over cleanly.
      if (!user) location.reload();
      return;
    }
    if (!user) {
      root.render(<LoginScreen />);
      return;
    }
    try {
      const role = await loadRole(user.uid);
      if (!role) {
        await signOutUser();
        root.render(<LoginScreen message="Ce compte n'a pas encore accès à l'application. Contactez l'administratrice." />);
        return;
      }
      started = true;
      await startApp(root);
    } catch (e) {
      logError("main", "connexion / chargement des données en ligne", e);
      root.render(<LoginScreen message="Impossible de charger les données. Vérifiez votre connexion Internet puis réessayez." />);
      started = false;
      await signOutUser();
    }
  });
});
