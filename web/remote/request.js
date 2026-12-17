// Only the browser knows whether the controller's registry is same-origin
// with the page. Never follow redirects with a room token or accept a login.
export async function signalRequest(url, { signal, timeoutMs, fetchImpl, ...init }, read) {
  if (signal?.aborted || typeof fetchImpl !== "function") return null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(abort, timeoutMs);
  try {
    const response = await fetchImpl(url, {
      ...init,
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: controller.signal,
    });
    if (controller.signal.aborted || response.redirected) return null;
    // Keep the timeout in effect while consuming the registry body.
    return await read(response);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
