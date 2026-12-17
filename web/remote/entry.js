// Lightweight remote-pairing hook wired into the core player.
// Lazily loads the desktop host pairing bundle (`remote.js`) on first `R` press.
export function initRemoteEntry(vit, player) {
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
    const url = new URL("remote.js", player.src || location.href);
    if (player.dataset.remoteIntegrity) {
      script.integrity = player.dataset.remoteIntegrity;
      script.crossOrigin = "anonymous";
      script.referrerPolicy = "no-referrer";
    } else if (url.protocol !== "file:") {
      url.searchParams.set("v", __VIT_REMOTE_VERSION__);
    }
    script.src = url.href;
    script.onload = script.onerror = () => {
      status("idle");
      if (window.vitRemote?.pairing) return vit.pair();
      script.remove();
      window.alert("Remote unavailable. Could not load remote.js.");
    };
    document.head.append(script);
  };
  vit.pair.help = "Pair or disconnect a remote";
}
