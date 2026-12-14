// The stage and its speaker popup share one deck and one presentation clock.
export const session = { black: false, began: 0, speaker: null, parts: null };
export const root = document.documentElement;
export const deck = document.querySelector(".vit-deck");
export let vit;
export const attach = player => { vit = player; };

/* One reader and one writer for everything the presenter chooses. */
export const store = (key, value) => {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { }
  return value;
};

/* Where in a box a pointer is, as two fractions; outside it, nothing. The
   speaker view's preview is a box like any other. */
export const fractionOf = (pointer, element) => {
  const bounds = element.getBoundingClientRect();
  const x = (pointer.clientX - bounds.left) / bounds.width;
  const y = (pointer.clientY - bounds.top) / bounds.height;
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
};

export const chromes = [];
export const chromeIn = windowDocument =>
  chromes.find(windowChrome => windowChrome.document === windowDocument) ?? chromes[0] ?? {};

export const clients = new Set();
export const refresh = () => { for (const client of clients) client.sync(); };
export const inkChanged = () => { for (const client of clients) client.ink(); };
