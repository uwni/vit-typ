// Typst 0.15 serves the bundle on loopback. It injects its EventSource
// into HTML documents (notes.html, even if empty), but passes the player's
// index.html asset through verbatim. Use that opt-in, including --no-reload,
// without executing the notes or probing /__events on static servers.
import { isLocalHttp } from "./remote/protocol.js";
import { createHttpSource, positionForHash } from "./source.js";
import { createModel } from "./runtime/model.js";

// Frame filenames are ordinals. Follow uniquely titled slides across edits,
// then keep unclaimed page numbers for untitled, renamed or repeated titles.
// The same mapping moves presenter ink with its page.
function mapPages(groups, pages) {
  const unique = list => {
    const titles = new Map();
    list.forEach(({ title }, index) => {
      const key = title.trim();
      if (key) titles.set(key, titles.has(key) ? null : index);
    });
    return titles;
  };
  const before = unique(groups), after = unique(pages);
  const matched = groups.map(({ title }, i) => before.get(title) === i ? after.get(title) ?? null : null);
  const claimed = new Set(matched);
  return matched.map((index, i) => index ?? (i < pages.length && !claimed.has(i) ? i : null));
}

function destination(previous, next, mirror, pages) {
  // The speaker owns both preview positions, including the next step.
  if (mirror) return positionForHash(next.manifest, new URL(frameElement?.src || location.href).hash);
  const { current, model, at } = previous;
  const page = model.groupAt(current);
  const index = pages[page.index] ?? Math.min(page.index, next.groups.length - 1);
  const target = next.groups[index];
  const frame = Math.min(target.from + current - page.from, target.to - 1);
  return { frame, at: model.peeked?.frame === current ? model.peeked.was : at(current) };
}

function waitForDraw(deck, signal) {
  return new Promise(resolve => {
    const done = () => {
      signal.removeEventListener("abort", done);
      resolve();
    };
    signal.addEventListener("abort", done, { once: true });
    deck.addEventListener("vit:drawn", done, { once: true, signal });
  });
}

export async function watch(runtime, source, mirror, html, prepare) {
  const { vit } = runtime;
  const base = source.baseURL;
  if (!isLocalHttp(base) || base.pathname !== "/") return;
  let pending;
  const refresh = async () => {
    pending?.cancel();
    const fresh = pending = createHttpSource(base, { cache: "no-store", credentials: source.credentials });
    const { signal } = fresh;
    const previous = runtime.active;
    try {
      const model = createModel(await fresh.manifest());
      const pages = mapPages(previous.model.groups, model.groups);
      const position = () => destination(previous, model, mirror, pages);
      const { revision: next } = await prepare(fresh, model, mirror, position().frame);
      // Release the source at the synchronous handoff, before the animation
      // finishes. A save during the animation must leave live requests alone.
      const commit = () => { pending = null; };
      while (!signal.aborted) {
        while (vit.moving && !signal.aborted) await waitForDraw(vit.deck, signal);
        if (signal.aborted) return;
        const { frame } = position();
        if (!next.frames.arrived(frame)) {
          await next.frames.stage(frame);
          continue;
        }
        if (await runtime.replaceContent(next, frame, position, pages, commit)) return;
      }
    } catch (error) {
      if (!signal.aborted) console.warn("[vit] keeping the previous deck:", error);
    } finally {
      if (pending === fresh) {
        fresh.cancel();
        pending = null;
      }
    }
  };

  if (mirror) {
    document.addEventListener("vit:watch", refresh);
    return;
  }
  html ??= await source.text("notes.html").catch(() => "");
  if (!html.includes('<script>new EventSource("/__events")') || !window.EventSource) return;
  const events = new EventSource("/__events");
  let connected = false;
  events.addEventListener("open", () => {
    if (connected) refresh(); // edits may have been missed while disconnected
    connected = true;
  });
  events.addEventListener("reload", refresh);
}
