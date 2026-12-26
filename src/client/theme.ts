/**
 * Built to `/theme.js`: a blocking classic script in <head>, before the stylesheet (no inline script, because of the CSP).
 * Sets `data-theme` from storage before the first paint, so a chosen theme never flashes. No value means "system".
 */
(() => {
  const STORAGE_KEY = "conduit-dashboard.theme";
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "dark" || value === "light") document.documentElement.setAttribute("data-theme", value);
  } catch {
    /* storage blocked: the system theme applies */
  }
})();
