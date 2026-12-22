// Runs before the first paint so the page never flashes the wrong theme.
(() => {
  const root = document.documentElement;
  let theme = "system";
  try {
    theme = localStorage.getItem("herald.theme") || "system";
  } catch {}
  const dark =
    theme === "dark" ||
    (theme === "system" && !matchMedia("(prefers-color-scheme: light)").matches);
  root.classList.toggle("dark", dark);

  // The installed app's title bar and the phone's status bar follow the theme, also when it changes.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  const paint = () =>
    meta.setAttribute("content", root.classList.contains("dark") ? "#0b0e14" : "#f8f9fc");
  paint();
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ["class"] });
})();
