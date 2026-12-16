/* ── transition ──────────────────────────────────────────────────────
   `types` are handed to the API and deck.css selects on them; falsy means no
   transition, land at once. `setup` runs before the old snapshot is captured
   and pushes its clean-ups onto `undo`, a stack, so what was changed twice is
   restored to what it was first, and onto `ready` what needs the transition's
   own animations to exist (they do once it is ready).

   Starting one while another runs skips that one, and its clean-ups run here
   first, synchronously: read mid-transition, a name temporarily "none" would
   be recorded as the value to restore and stay that way for good.

   `update` is told whether this transition is still the one being captured.
   A skipped transition's update half runs all the same (the browser calls
   it while starting the one that overtook it), and by then its own clean-ups
   have been run, so anything it changed there would never be put back. The
   move itself still has to happen; what must not is the dressing for a
   capture that is no longer taking place. */
export function createTransition(session) {
  let pendingUndo = null;
  return (types, update, setup, done) => {
    if (pendingUndo) pendingUndo();
    if (!types) { update(false); done?.(); return; }
    const undo = [], ready = [];
    setup?.(undo, ready);
    const flush = () => {
      if (pendingUndo === flush) pendingUndo = null;
      while (undo.length) undo.pop()();
    };
    pendingUndo = flush;
    session.busy++;
    session.active.pauseForCapture();
    const viewTransition = document.startViewTransition({
      types,
      update() {
        // A rebuild can go stale between the old snapshot and this callback.
        if (update(pendingUndo === flush) === false) viewTransition.skipTransition();
      },
    });
    /* Overtaking one is how the player answers a presenter pressing faster than
       the deck moves, so the skip it rejects with is expected, not a fault. */
    viewTransition.ready.then(() => {
      if (pendingUndo === flush) for (const callback of ready) callback();
    }, () => { });
    const clear = () => {
      flush();
      session.busy--;
      session.active.render();     // the stage is settled again, and what moves by itself may
      done?.();
    };
    viewTransition.finished.then(clear, clear);
  };
}
