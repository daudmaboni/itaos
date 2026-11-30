// Coming back to a page puts you where you left it (30 Nov 2026).
//
// Tabs, filters and "show more" on a page used to live only in React state. Going deeper (a chat, another page)
// and pressing Back rebuilt the page from scratch: Actions went back to Today, Buyers lost its filter, and the
// page started at the top. Now each history entry keeps its own small memory (history.state.itaMem) and its
// scroll position (history.state.itaScroll):
//  - useEntryState() is useState whose value is saved on the current history entry, so Back restores it;
//  - a new visit to the page (a menu tap, a fresh link) is a new entry, so it starts clean as before;
//  - the scroll position is saved as you scroll and put back when Back lands on the entry, retried for a moment
//    while the page's data comes in, and dropped the instant you touch or scroll yourself.
import { useCallback, useState } from "react";

type Mem = Record<string, unknown>;
const state = (): Record<string, any> => (history.state && typeof history.state === "object" ? history.state : {});
const mem = (): Mem => (state().itaMem && typeof state().itaMem === "object" ? state().itaMem : {});

function save(patch: Record<string, unknown>) {
  if (history.state == null) return; // an entry backStack hasn't numbered yet: leave it to backStack
  try { history.replaceState({ ...state(), ...patch }, ""); } catch { /* Safari: too many replaceState calls */ }
}

/** useState kept on this history entry: Back to this page brings the value back. */
export function useEntryState<T>(key: string, init: T | (() => T)): [T, (v: T | ((p: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    const m = mem();
    return key in m ? (m[key] as T) : typeof init === "function" ? (init as () => T)() : init;
  });
  const set = useCallback((next: T | ((p: T) => T)) => {
    setV((p) => {
      const val = typeof next === "function" ? (next as (p: T) => T)(p) : next;
      // Popups add entries of their own; their memory isn't the page's, so only page entries are written.
      if (!state().itaLayer) save({ itaMem: { ...mem(), [key]: val } });
      return val;
    });
  }, [key]);
  return [v, set];
}

let restoring = 0;
export function startPageMemory() {
  let t = 0;
  addEventListener("scroll", () => {
    if (restoring) return;
    clearTimeout(t);
    const at = location.href, d = state().itaDepth;
    // Saved only if still on the same entry (a link tapped meanwhile must not get this page's position).
    t = window.setTimeout(() => { if (!state().itaLayer && location.href === at && state().itaDepth === d) save({ itaScroll: Math.round(scrollY) }); }, 180);
  }, { passive: true });

  addEventListener("popstate", () => {
    const y = Number(state().itaScroll) || 0;
    if (state().itaLayer || y <= 0) return;
    const end = Date.now() + 2500;
    const stop = () => { restoring = 0; removeEventListener("touchstart", stop); removeEventListener("wheel", stop); };
    addEventListener("touchstart", stop, { passive: true, once: true });
    addEventListener("wheel", stop, { passive: true, once: true });
    restoring = 1;
    const step = () => {
      if (!restoring) return;
      if (Math.abs(scrollY - y) > 2) scrollTo({ top: y });
      // Keep trying while the page is still loading and too short to reach the spot.
      if (Date.now() < end) requestAnimationFrame(step); else stop();
    };
    // After the page change has drawn (App reacts to hashchange right after popstate).
    requestAnimationFrame(() => requestAnimationFrame(step));
  });
}
