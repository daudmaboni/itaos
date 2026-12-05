// Tab bar helper (Actions redesign, 5 Dec 2026): keeps the open tab in view and tells the wrapper whether more
// tabs are hidden to the left or right, so the bar can fade that edge (actions.css).
import { useEffect, useRef } from "react";

export function useTabBar<T extends HTMLElement>(active: string, ready = true) {
  const wrap = useRef<T | null>(null);
  useEffect(() => {
    const w = wrap.current;
    const bar = w?.querySelector<HTMLElement>(".tabbar");
    if (!w || !bar) return;
    const edges = () => {
      w.classList.toggle("more-left", bar.scrollLeft > 4);
      w.classList.toggle("more-right", bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 4);
    };
    edges();
    bar.addEventListener("scroll", edges, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(edges) : null;
    ro?.observe(bar);
    return () => { bar.removeEventListener("scroll", edges); ro?.disconnect(); };
  }, [ready]);
  // Bring the open tab into view inside the bar only (never scrolls the page).
  useEffect(() => {
    const bar = wrap.current?.querySelector<HTMLElement>(".tabbar");
    const on = bar?.querySelector<HTMLElement>("button.on");
    if (!bar || !on) return;
    const left = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
    const reduce = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    bar.scrollTo({ left: Math.max(0, left), behavior: reduce ? "auto" : "smooth" });
  }, [active, ready]);
  return wrap;
}
