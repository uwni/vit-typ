// Use native script and stylesheet loading so the browser enforces SRI and CSP.
// Removing a script does not guarantee cancellation. A detached script must
// never start the player, and late load events must not touch a new request.
export function loadAsset(element, url, integrity) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      element.onload = element.onerror = null;
      if (error) {
        element.remove();
        reject(error);
      } else resolve();
    };
    const timer = setTimeout(() => finish(new Error("Timeout loading " + url.pathname)), 10000);
    element.onload = () => finish();
    element.onerror = () => finish(new Error("Cannot load " + url.pathname));
    if (integrity) {
      element.integrity = integrity;
      element.crossOrigin = "anonymous";
      element.referrerPolicy = "no-referrer";
    }
    element[element.rel === "stylesheet" ? "href" : "src"] = url.href;
    document.head.append(element);
  });
}
