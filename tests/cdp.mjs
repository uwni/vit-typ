/* A Chrome DevTools Protocol driver in one file: no package to install, no
   browser to download. `CHROME=/path/to/binary` overrides; otherwise the first
   of the usual places that exists is used: a Playwright cache if there is one,
   else the system's Chrome. Nothing here is specific to vit. */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/* the Playwright caches name their directory after a build number, so the
   version is looked up rather than written down */
const cached = (directory, ...rest) => {
  try {
    return readdirSync(directory)
      .filter(entry => entry.startsWith("chromium-") && !entry.includes("headless"))
      .sort()
      .reverse()
      .map(entry => join(directory, entry, ...rest))
      .find(existsSync);
  } catch { return undefined; }
};

export const chrome = () => {
  const tries = [
    process.env.CHROME,
    cached(join(homedir(), "Library/Caches/ms-playwright"),
      "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
    cached(join(homedir(), "Library/Caches/ms-playwright"),
      "chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
    cached(join(homedir(), ".cache/ms-playwright"), "chrome-linux/chrome"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const found = tries.filter(Boolean).find(existsSync);
  if (!found) throw new Error("no Chrome found; set CHROME=/path/to/chrome");
  return found;
};

/* Launch, and return the few things a check needs: evaluate an expression in
   the page, send a raw CDP command, and read what the page complained about. */
export async function open({ width = 1280, height = 800, port = 9333, args: flags = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), "vit-cdp-"));
  const browser = spawn(chrome(), [
    "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--no-sandbox",
    "--force-color-profile=srgb", "--hide-scrollbars",
    `--window-size=${width},${height}`, ...flags, "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore"] });

  let list;
  for (let attempt = 0; attempt < 100 && !list?.length; attempt++) {
    try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { }
    if (!list?.length) await new Promise(resolve => setTimeout(resolve, 100));
  }
  const target = list?.find(entry => entry.type === "page");
  if (!target) { browser.kill(); throw new Error("Chrome did not come up"); }

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(resolve => socket.addEventListener("open", resolve, { once: true }));

  let id = 0;
  const pending = new Map(), listeners = [];
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
    else listeners.forEach(listener => listener(message));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = ++id;
    pending.set(requestId, message => (message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result)));
    socket.send(JSON.stringify({ id: requestId, method, params }));
  });
  const on = listener => listeners.push(listener);

  /* everything the page said went wrong, in order */
  const errors = [];
  on(message => {
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      errors.push(details.exception?.description ?? details.text);
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(message.params.args.map(argument => argument.value ?? argument.description ?? "").join(" "));
    }
  });

  /* The expression is a function body: `return` what the check wants, `await`
     freely. Anything thrown comes back as an Error on this side. */
  const evaluate = async expression => {
    const response = await send("Runtime.evaluate", {
      expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true,
    });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? "evaluate failed");
    return response.result.value;
  };

  await send("Runtime.enable");
  await send("Page.enable");

  const goto = async (url, ready) => {
    const loaded = new Promise(resolve => on(message => message.method === "Page.loadEventFired" && resolve()));
    await send("Page.navigate", { url });
    await loaded;
    if (ready) await evaluate(`
      await new Promise((resolve, reject) => {
        const start = Date.now();
        const poll = () => document.querySelector(${JSON.stringify(ready)}) ? resolve()
          : Date.now() - start > 60000 ? reject(new Error("timed out waiting for ${ready}"))
          : requestAnimationFrame(poll);
        poll();
      });
      return 1;`);
  };

  /* the profile is scratch: the browser is still writing to it as it goes down,
     and a directory left behind in the system's temp is nobody's problem */
  const close = () => {
    socket.close();
    browser.kill();
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); } catch { }
  };
  return { send, on, evaluate, goto, errors, close };
}
