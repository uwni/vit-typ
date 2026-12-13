// Included only for remote-enabled bundles, before chrome binds the toolbar.
// The stage and phone share the QR libraries. Load them on first use.
document.addEventListener("vit:ready", ({ detail: vit }) => {
  if (window.name.startsWith("vit-mirror")) return;
  const button = document.querySelector('.vit-bar [data-act="remote"]');
  let show;
  vit.pair = () => {
    if (button.disabled || document.body.classList.contains("vit-black") || document.querySelector("dialog[open]")) return;
    if (window.vitRemote?.pairing) {
      show ??= window.vitRemote.pairing(vit, button);
      show();
      return;
    }
    button.disabled = true;
    const script = document.createElement("script");
    script.src = "controller/app.js";
    script.onload = script.onerror = () => {
      button.disabled = false;
      if (window.vitRemote?.pairing) return vit.pair();
      script.remove();
      window.alert("Remote unavailable. Check that controller/app.js is beside the deck, then try again.");
    };
    document.head.append(script);
  };
}, { once: true });
