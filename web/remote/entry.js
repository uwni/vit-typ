// Included only for remote-enabled bundles, before chrome binds the toolbar.
// The stage and phone share the QR libraries. Load them on first use.
document.addEventListener("vit:ready", ({ detail: vit }) => {
  if (window.name.startsWith("vit-mirror")) return;
  let show, state = "idle";
  const status = value => {
    state = value;
    vit.deck.dispatchEvent(new CustomEvent("vit:pairing", { detail: value }));
  };
  vit.pair = () => {
    if (state === "loading" || document.body.classList.contains("vit-black") || document.querySelector("dialog[open]")) return;
    if (window.vitRemote?.pairing) {
      show ??= window.vitRemote.pairing(vit, status);
      show();
      return;
    }
    status("loading");
    const script = document.createElement("script");
    script.src = "controller/app.js" + (location.protocol === "file:" ? "" : "?v=" + __VIT_CONTROLLER_VERSION__);
    script.onload = script.onerror = () => {
      status("idle");
      if (window.vitRemote?.pairing) return vit.pair();
      script.remove();
      window.alert("Remote unavailable. Check that controller/app.js is beside the deck, then try again.");
    };
    document.head.append(script);
  };
  vit.pair.help = "Pair or disconnect a remote";
}, { once: true });
