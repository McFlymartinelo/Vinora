(() => {
  try {
    const root = document.documentElement;
    const storedTheme = localStorage.getItem("aura-theme");
    const isDark =
      storedTheme === "dark" ||
      (storedTheme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    root.dataset.theme = isDark ? "dark" : "light";
    root.dataset.accent = localStorage.getItem("aura-accent") || "bordeaux";
    root.style.colorScheme = isDark ? "dark" : "light";
  } catch {
    // Le thème sera initialisé par ThemeProvider si le stockage est indisponible.
  }
})();
