// Applies the saved light/dark choice before the first paint (see
// src/lib/theme.js). A classic script in <head>, not a module, because
// modules run only after the page has been parsed — too late to avoid a flash.
(function () {
  try {
    var t = localStorage.getItem("theme");
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
  } catch (e) { /* follow the device setting */ }
})();
