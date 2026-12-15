// The stage and its speaker popup share one deck and one presentation clock.
export const session = { black: false, began: 0, speaker: null, parts: null };
export const root = document.documentElement;
export let deck = null;
export let vit;
export const attach = player => { vit = player; deck = player.deck; };

/* One reader and one writer for everything the presenter chooses. */
export const store = (key, value) => {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { }
  return value;
};

export { fractionOf } from "../runtime/input.js";

export const chromes = [];
export const chromeIn = windowDocument =>
  chromes.find(windowChrome => windowChrome.document === windowDocument) ?? chromes[0] ?? {};

export const clients = new Set();
export const refresh = () => { for (const client of clients) client.sync(); };
export const inkChanged = () => { for (const client of clients) client.ink(); };
