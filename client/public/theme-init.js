(function () {
  try {
    var isProjector = window.location.pathname === "/live-auction/projector";
    var saved = localStorage.getItem("iiitt-theme");
    var theme = saved === "light" || saved === "college" ? "light" : "dark";
    if (isProjector) theme = "dark";
    document.documentElement.setAttribute("data-theme", theme);
    if (theme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  } catch (e) {}
})();