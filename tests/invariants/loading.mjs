import { open } from "../cdp.mjs";
import { check, unavailable } from "./context.mjs";

export async function checkLoading({ page, address }) {
  /* The deck is up as soon as the frame it opens on is in, and the others come
     in behind it. Held back at the network, they are not in when it lands; a
     move to one of them waits for its drawing, then lands where it was asked to,
     with that frame's marks named and its thumbnail drawn. */
  {
    const fresh = await open({ width: 1280, height: 800, port: 9470 });
    let result;
    try {
      /* Only a few files are asked for at a time, and the next as one comes,
         so once the move is asked for, every file is let through, including
         those asked for after the held ones are. */
      const held = [];
      let releasing = false;
      fresh.on(message => {
        if (message.method !== "Fetch.requestPaused") return;
        const { requestId, request } = message.params;
        if (releasing || /\/frames\/1\.1\.svg$/.test(request.url)) fresh.send("Fetch.continueRequest", { requestId });
        else held.push(requestId);
      });
      await fresh.send("Fetch.enable", { patterns: [{ urlPattern: "*/frames/*" }] });
      await fresh.goto(address, ".vit-deck[data-ready]");
      /* the frame after the first with the most marks, as the table lists them */
      const landed = await fresh.evaluate(`
        const arrived = () => Array.from({ length: vit.total }, (_, frame) => frame).filter(vitFrames.arrived).length;
        const marks = new Map();
        for (const id of Object.keys(vitRegions)) {
          const [frame, label] = id.split(' ');
          if (+frame > 0 && label.startsWith('vit:')) marks.set(+frame, (marks.get(+frame) ?? 0) + 1);
        }
        const [target, count] = [...marks].sort((first, second) => second[1] - first[1])[0] ?? [-1, 0];
        if (count < 2) return { applicable: false, arrived: arrived(), index: vit.index };
        window.__held = { target, done: new Promise(resolve => {
          vit.deck.addEventListener('vit:move-done', resolve, { once: true });
          setTimeout(resolve, 20000);
        }) };
        vit.go(target);
        return { applicable: true, arrived: arrived(), index: vit.index, target };`);
      releasing = true;
      for (const requestId of held.splice(0)) await fresh.send("Fetch.continueRequest", { requestId });
      const moved = !landed.applicable ? null : await fresh.evaluate(`
        await window.__held.done;
        const slide = [...vit.deck.querySelectorAll('.vit-slide')][window.__held.target];
        const marks = [...slide.querySelectorAll('.vit-mark[data-vit-key]')];
        vit.mode = 'desk';
        while (vit.moving) await new Promise(resolve => requestAnimationFrame(resolve));
        await new Promise(resolve => setTimeout(resolve, 100));
        const thumbnail = document.querySelectorAll('.vit-thumb')[[...vit.deck.querySelectorAll('.vit-group')].indexOf(slide.closest('.vit-group'))];
        return { index: vit.index, marks: marks.length, named: marks.every(mark => mark.style.viewTransitionName.startsWith('m-')),
          drawn: !!thumbnail?.querySelector('.vit-stand > use') };`);
      result = { landed, moved, errors: fresh.errors };
    } finally { fresh.close(); }
    check("the deck lands on its first frame before the others are in",
      result.landed.arrived === 1 && result.landed.index === 0, JSON.stringify(result));
    check("and a move to a frame not yet in waits for it, then lands there whole",
      !result.landed.applicable ? unavailable() : result.moved.index === result.landed.target && result.moved.marks > 1
        && result.moved.named && result.moved.drawn && result.errors.length === 0, JSON.stringify(result));
    await page.send("Page.bringToFront");
  }

  /* A deck opened on its last page asks for that page's file first and lands
     as soon as it is in, without waiting for any page before it; the others
     are asked for behind it, the nearest first (how many at once is counted
     on the two-hundred-page deck, below). They come in
     out of document order then, and every drawing that plays itself still
     plays with its own options: the deck says how many of tween's pointers
     each frame takes, so a frame finds its own whatever has come before it. */
  {
    const last = await page.evaluate(`return document.querySelectorAll('.vit-deck .vit-group').length;`);
    const fresh = await open({ width: 1280, height: 800, port: 9471 });
    let result;
    try {
      const held = [], warnings = [];
      let releasing = false;
      const opening = new RegExp(`/frames/${last}\\.1\\.svg$`);
      fresh.on(message => {
        if (message.method === "Runtime.consoleAPICalled" && message.params.type === "warning") {
          warnings.push(message.params.args.map(argument => argument.value ?? "").join(" "));
        }
        if (message.method !== "Fetch.requestPaused") return;
        const { requestId, request } = message.params;
        if (releasing || opening.test(request.url)) fresh.send("Fetch.continueRequest", { requestId });
        else held.push({ requestId, url: request.url });
      });
      await fresh.send("Fetch.enable", { patterns: [{ urlPattern: "*/frames/*" }] });
      await fresh.goto(`${address}#${last}`, ".vit-deck[data-ready]");
      /* what has been asked for behind it, while nothing else is let through */
      await new Promise(resolve => setTimeout(resolve, 300));
      const landed = await fresh.evaluate(`
        const files = [...document.querySelectorAll('.vit-page')].map(page => new URL(page.dataset.src, document.baseURI).href);
        return { frames: files.length, index: vit.index,
          arrived: files.filter((_, frame) => vitFrames.arrived(frame)).length,
          opened: files.indexOf(new URL('frames/${last}.1.svg', document.baseURI).href),
          asked: ${JSON.stringify(held.map(request => request.url))}.map(url => files.indexOf(url)) };`);
      releasing = true;
      for (const { requestId } of held.splice(0)) await fresh.send("Fetch.continueRequest", { requestId });
      const played = await fresh.evaluate(`
        await vitFrames.all();
        return [...document.querySelectorAll('[data-typst-label="tween-play"]')].map(group => ({
          name: group.querySelector('[data-tween]')?.dataset.tween ?? null,
          durations: [...new Set(group.getAnimations({ subtree: true })
            .filter(animation => animation.id === 'tween:play').map(animation => animation.effect.getTiming().duration))],
        }));`);
      result = { landed, played, warnings, errors: fresh.errors };
    } finally { fresh.close(); }
    check("a deck opened on its last page lands there before any page before it is in",
      result.landed.opened > 0 && result.landed.index === result.landed.opened && result.landed.arrived === 1,
      JSON.stringify(result.landed));
    check("and asks for the others behind it, the nearest first",
      result.landed.asked.length > 0
        && result.landed.asked.slice(0, 6).every(frame => frame >= 0 && Math.abs(frame - result.landed.opened) <= 12),
      JSON.stringify(result.landed));
    const durations = new Map(result.played.map(({ name, durations }) => [name, durations.join(" ")]));
    check("drawings that come in out of order each play with their own options",
      result.played.length === 3 && durations.get("") === "800" && durations.get("slow") === "5000" && durations.get("fast") === "300"
        && result.warnings.length === 0 && result.errors.length === 0,
      JSON.stringify(result.played) + " " + JSON.stringify(result.warnings) + " " + JSON.stringify(result.errors));
    await page.send("Page.bringToFront");
  }

  /* A browser may have no idle time to give for as long as the page keeps
     drawing: headless Chrome, with 1400 animations running on the page a deck
     of 389 frames opened on, called no idle callback for as long as it was
     watched, and the deck stayed at its first frame, its rail empty. Here the
     browser's idle callback is replaced, first by one that is never called:
     a drawing asked for (`put`, as a thumbnail asks for its frame's) while its
     file is on its way still goes in as soon as the file comes. Then by one
     that is called only when the timeout it was given runs out, which is all
     such a browser does: the deck still fills. */
  {
    const fresh = await open({ width: 1280, height: 800, port: 9476 });
    let result;
    try {
      const held = [];
      let releasing = false;
      fresh.on(message => {
        if (message.method !== "Fetch.requestPaused") return;
        const { requestId, request } = message.params;
        if (releasing || /\/frames\/1\.1\.svg$/.test(request.url)) fresh.send("Fetch.continueRequest", { requestId });
        else held.push(requestId);
      });
      const never = await fresh.send("Page.addScriptToEvaluateOnNewDocument",
        { source: "window.requestIdleCallback = () => 0;" });
      await fresh.send("Fetch.enable", { patterns: [{ urlPattern: "*/frames/*" }] });
      await fresh.goto(address, ".vit-deck[data-ready]");
      const asked = await fresh.evaluate(`
        window.__wanted = vit.total - 1;
        return { frame: window.__wanted, put: vitFrames.put(window.__wanted), arrived: vitFrames.arrived(window.__wanted) };`);
      releasing = true;
      for (const requestId of held.splice(0)) await fresh.send("Fetch.continueRequest", { requestId });
      const came = await fresh.evaluate(`
        const start = performance.now();
        while (!vitFrames.arrived(window.__wanted) && performance.now() - start < 5000) {
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        return { arrived: vitFrames.arrived(window.__wanted),
          inAll: Array.from({ length: vit.total }, (_, frame) => frame).filter(vitFrames.arrived).length };`);
      await fresh.send("Fetch.disable");
      await fresh.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: never.identifier });
      await fresh.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.requestIdleCallback = (callback, options) =>
        options?.timeout >= 0 ? setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), options.timeout) : 0;` });
      await fresh.goto(address, ".vit-deck[data-ready]");
      const filled = await fresh.evaluate(`
        const start = performance.now();
        const all = await Promise.race([vitFrames.all().then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 30000))]);
        return { all, total: vit.total, ms: Math.round(performance.now() - start),
          inAll: Array.from({ length: vit.total }, (_, frame) => frame).filter(vitFrames.arrived).length };`);
      result = { asked, came, filled, errors: fresh.errors };
    } finally { fresh.close(); }
    check("a drawing asked for goes in as soon as its file comes, though the browser is never idle",
      result.asked.put === false && result.asked.arrived === false && result.came.arrived && result.errors.length === 0,
      JSON.stringify(result));
    check("and a deck the browser gives no idle time to still fills",
      result.filled.all && result.filled.inAll === result.filled.total && result.errors.length === 0, JSON.stringify(result.filled));
    await page.send("Page.bringToFront");
  }
}
