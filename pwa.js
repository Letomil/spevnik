// Registrácia offline režimu (service worker) – aplikácia sa dá pridať na plochu telefónu.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
