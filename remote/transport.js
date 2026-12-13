// The same send/receive port as the speaker popup. The ordered, reliable
// data channel lets each large message arrive as consecutive 12 KiB parts.
// Commands fit in a single part. Never decode or render markup from a peer.
export function rtcPort(channel) {
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  let receive, pending = "";
  channel.binaryType = "arraybuffer";
  channel.onmessage = ({ data }) => {
    if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > 12289) return;
    const final = new Uint8Array(data)[0] === 1;
    pending += decoder.decode(new Uint8Array(data, 1), { stream: !final });
    if (pending.length > 2_000_000) { channel.close(); return; }
    if (!final) return;
    const text = pending;
    pending = "";
    let message;
    try { message = JSON.parse(text); } catch { return; }
    if (message && typeof message.type === "string") receive?.(message);
  };
  return {
    receive(handler) { receive = handler; },
    send(message) {
      if (channel.readyState !== "open") return;
      const data = encoder.encode(JSON.stringify(message));
      for (let i = 0; i < data.length; i += 12288) {
        const bytes = data.subarray(i, i + 12288);
        const part = new Uint8Array(bytes.length + 1);
        part[0] = i + bytes.length === data.length ? 1 : 0;
        part.set(bytes, 1);
        channel.send(part);
      }
    },
  };
}
