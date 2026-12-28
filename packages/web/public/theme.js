// Runs before the page is drawn, so it never flashes in the wrong colors.
(() => {
  let theme = null;
  try {
    theme = localStorage.getItem("ch-theme");
  } catch {}
  if (theme !== "light" && theme !== "dark") {
    theme = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  document.documentElement.dataset.theme = theme;
})();
