// Text boxes grow with their text (5 Dec 2026), so nobody has to drag a corner handle (resize is off in actions.css).
// Browsers with CSS field-sizing do this themselves; for the rest, one listener on the page sizes the box on each
// keystroke, up to 40% of the screen height.
export function startAutoGrow() {
  if (typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content")) return;
  const fit = (t: HTMLTextAreaElement) => {
    if (t.classList.contains("no-grow")) return;
    const max = Math.round(window.innerHeight * 0.4);
    const min = parseFloat(getComputedStyle(t).minHeight) || 0;
    t.style.height = "auto";
    t.style.height = Math.max(min, Math.min(t.scrollHeight + 2, max)) + "px";
    t.style.overflowY = t.scrollHeight + 2 > max ? "auto" : "hidden";
  };
  document.addEventListener("input", (e) => { if (e.target instanceof HTMLTextAreaElement) fit(e.target); }, true);
  // Text put in by the app (Kito's draft) without typing: size boxes that come into focus too.
  document.addEventListener("focusin", (e) => { if (e.target instanceof HTMLTextAreaElement) fit(e.target); }, true);
}
