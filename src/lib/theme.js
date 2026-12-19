// Light / dark appearance, chosen per device in the account panel.
//
//   "system"  follow the device setting (prefers-color-scheme) — the default
//   "light"   always light
//   "dark"    always dark
//
// The choice is a data-theme attribute on <html>; styles/tokens.css swaps
// the colour tokens on it. Kept in localStorage only: it's a preference of
// this screen, not of the account. src/theme-init.js applies it before the
// first paint so a dark choice doesn't flash light on load.

export var THEMES = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" }
];

var KEY = "theme";

export function getTheme() {
  var t = null;
  try { t = localStorage.getItem(KEY); } catch (e) { /* private mode: fall back */ }
  return t === "light" || t === "dark" ? t : "system";
}

export function setTheme(id) {
  try {
    if (id === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, id);
  } catch (e) { /* still applied for this visit */ }
  applyTheme(id);
}

export function applyTheme(id) {
  var root = document.documentElement;
  if (id === "light" || id === "dark") root.setAttribute("data-theme", id);
  else root.removeAttribute("data-theme");
}
