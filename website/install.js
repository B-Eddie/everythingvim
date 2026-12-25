// Offers the store for the visitor's own browser first. The HTML defaults to Chrome.
if (/\b(Firefox|FxiOS)\//.test(navigator.userAgent)) {
  const chrome = document.querySelector("[data-install=primary]").href;
  const firefox = document.querySelector("[data-install=secondary]").href;
  for (const link of document.querySelectorAll("[data-install]")) {
    const primary = link.dataset.install === "primary";
    link.href = primary ? firefox : chrome;
    link.textContent = primary ? "Add to Firefox" : "Get it for Chrome";
  }
}
