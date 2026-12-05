// Apply the saved font before first paint so the page does not flash in the other font.
try { const f = localStorage.getItem("itaos-font"); if (f && f !== "geist") document.documentElement.dataset.font = f; } catch { /* storage unavailable */ }
import React from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./dashboard.css";
import "./mobile.css";
import "./graphite.css";
import "./glass.css";
import "./chat-wa.css";
import "./auth.css";
import "./guards.css";   // Fake payment guard, Why people didn't buy, Staff leak guard
import "./products.css"; // My products (main stylesheet, so the page is never shown unstyled)
import "./calls.css";    // Call them cards
import "./island.css";   // always in the main stylesheet, loaded last so nothing out-ranks the pop-up
import "./compact.css";  // tighter cards on phones; after the others so it wins
import "./soft.css";
import "./cards.css"; // follow-up cards in labelled steps (30 Nov 2026)
import "./actions.css"; // Actions tab bar + Call them cards (5 Dec 2026); last, so it wins
import "./sidenav.css"; // glass sidebar on wide computers (5 Dec 2026); last, so it wins
import { installPressSounds } from "./sound";
installPressSounds();     // soft white cards + glowing green revenue card (23 Nov 2026)
import { startPwa } from "./pwa";
import { startPullRefresh } from "./pullRefresh";
import { startNoZoom } from "./noZoom";
import { startChatReturn } from "./chatReturn";
import { startBackStack } from "./backStack";
import { startPageMemory } from "./pageMemory";
import { startGlassCards } from "./glassCards";
import { startPageScrollbar } from "./pageScrollbar";
import { startAutoGrow } from "./autoGrow";
import { hasSavedSignIn } from "./authStore";

startBackStack(); // first, so every other listener sees numbered history entries
startPageMemory();
startPwa();
startPullRefresh();
startNoZoom();
startChatReturn();
startGlassCards();
startPageScrollbar();
startAutoGrow();

// "/" is the public homepage; the app lives at "/app".
// "/r/<code>" is the public page a printed receipt's QR opens.
// Old links ("/#dashboard") and Supabase sign-in links that land on "/" with tokens are sent on to the app.
const APP_VIEWS = /^#(dashboard|kito|report|actions|chats|content|connect|settings)\b/;
const AUTH_HASH = /(access_token|refresh_token|error_description|type=(magiclink|recovery|signup|invite))=?/;
const path = location.pathname.replace(/\/+$/, "") || "/";
const isApp = path === "/app" || path.startsWith("/app/");

// The front door (26 Nov 2026): someone already signed in on this device, or opening the installed app
// (older phone installs still start at "/?source=pwa"), goes straight to the app, not the sales page.
// "/?home" (the "itaOS homepage" link inside the app) shows the homepage for the rest of that tab.
const HOME_PASS = "itaos-see-home";
if (path === "/" && /[?&]home\b/.test(location.search)) { try { sessionStorage.setItem(HOME_PASS, "1"); } catch { /* blocked */ } }
const browsingHome = (() => { try { return sessionStorage.getItem(HOME_PASS) === "1"; } catch { return false; } })();
const fromInstalledApp = /[?&]source=pwa\b/.test(location.search);

if (!isApp && (APP_VIEWS.test(location.hash) || AUTH_HASH.test(location.hash) || /[?&]code=/.test(location.search))) {
  location.replace("/app" + location.search + location.hash);
} else if (path === "/" && !browsingHome && (fromInstalledApp || hasSavedSignIn())) {
  location.replace("/app" + location.hash);
} else {
  const root = createRoot(document.getElementById("root")!);
  const isAdmin = path === "/app/admin";
  const isReceipt = path.startsWith("/r/"); // public receipt check from a printed QR (ReceiptCheck.tsx)
  (isReceipt ? import("./ReceiptCheck") : isAdmin ? import("./AdminPage") : isApp ? import("./App") : import("./Home")).then(({ default: Page }) => {
    root.render(<React.StrictMode><Page /></React.StrictMode>);
  });
}
