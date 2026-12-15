// Lightweight remote-pairing hook wired into the core player.
// Lazily loads the desktop host pairing bundle (`remote.js`) on first `R` press.
export function initRemoteEntry(vit, { controllerURL, offline = false } = {}) {
  if (window.name.startsWith("vit-mirror")) return;
  let show, state = "idle";
  const status = value => {
    state = value;
    vit.deck.dispatchEvent(new CustomEvent("vit:pairing", { detail: value }));
  };
  vit.pair = () => {
    if (state === "loading" || document.body.classList.contains("vit-black") || document.querySelector("dialog[open]")) return;
    if (window.vitRemote?.pairing) {
      show ??= window.vitRemote.pairing(vit, status, { controllerURL, offline });
      show();
      return;
    }
    status("loading");
    const script = document.createElement("script");
    const base = __VIT_HOSTED__ ? "/remote.js" : "remote.js";
    const version = typeof __VIT_REMOTE_VERSION__ === "string" && __VIT_REMOTE_VERSION__
      ? "?v=" + __VIT_REMOTE_VERSION__ : "";
    script.src = base + (location.protocol === "file:" ? "" : version);
    script.onload = script.onerror = () => {
      status("idle");
      if (window.vitRemote?.pairing) return vit.pair();
      script.remove();
      window.alert("Remote unavailable. Check that remote.js is beside the deck, then try again.");
    };
    document.head.append(script);
  };
  vit.pair.help = "Pair or disconnect a remote";
}
