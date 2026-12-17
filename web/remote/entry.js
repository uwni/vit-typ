// Lightweight remote-pairing hook wired into the core player.
// Lazily loads the desktop host pairing bundle (`remote.js`) on first `R` press.
import { loadAsset } from "../loader.js";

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
    const integrity = player.dataset.remoteIntegrity;
    if (!integrity && url.protocol !== "file:") url.searchParams.set("v", __VIT_REMOTE_VERSION__);
    loadAsset(script, url, integrity).then(() => {
      if (!window.vitRemote?.pairing) throw new Error("Missing pairing entry");
      status("idle");
      vit.pair();
    }).catch(error => {
      script.remove();
      status("idle");
      console.error("[vit]", error);
      window.alert("Remote unavailable. Could not load remote.js.");
    });
  };
  vit.pair.help = "Pair or disconnect a remote";
}
