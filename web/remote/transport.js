// The same send/receive port as the speaker popup. The ordered, reliable
// data channel lets each large message arrive as consecutive 12 KiB parts.
// An optional unordered, unreliable channel carries high-frequency pointer
// samples without head-of-line blocking. Never decode or render markup from a peer.
export function rtcPort(channel, fast = null) {
  const encoder = new TextEncoder(), decoder = new TextDecoder(), fastDecoder = new TextDecoder();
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
  if (fast) {
    fast.binaryType = "arraybuffer";
    fast.onmessage = ({ data }) => {
      if (!(data instanceof ArrayBuffer) || data.byteLength < 2 || data.byteLength > 12289) return;
      const bytes = new Uint8Array(data);
      if (bytes[0] !== 1) return;
      let message;
      try { message = JSON.parse(fastDecoder.decode(bytes.subarray(1))); } catch { return; }
      if (message && typeof message.type === "string") receive?.(message);
    };
  }
  return {
    receive(handler) { receive = handler; },
    send(message) {
      if (channel.readyState !== "open") return;
      const data = encoder.encode(JSON.stringify(message));
      if (message.type === "point" && fast?.readyState === "open" && data.length <= 12288) {
        const part = new Uint8Array(data.length + 1);
        part[0] = 1;
        part.set(data, 1);
        fast.send(part);
        return;
      }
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
