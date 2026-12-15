export const MAX_QR_SIDE = 960;

// Each scan owns its instance and frame buffer. Loading the controller or
// pairing by hand doesn't require WebAssembly.
export async function createReader() {
  const compressed = Uint8Array.from(atob(__VIT_QR_WASM__), c => c.charCodeAt(0));
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate"));
  const bytes = await new Response(stream).arrayBuffer();

  // The C++ runtime needs random bytes at startup. It has no environment
  // or open file descriptors in the browser.
  const badFile = () => 8; // WASI EBADF
  const { instance } = await WebAssembly.instantiate(bytes, {
    wasi_snapshot_preview1: {
      random_get(ptr, size) {
        crypto.getRandomValues(new Uint8Array(memory.buffer, ptr, size));
        return 0;
      },
      environ_sizes_get(count, size) {
        const view = new DataView(memory.buffer);
        view.setUint32(count, 0, true);
        view.setUint32(size, 0, true);
        return 0;
      },
      environ_get: () => 0,
      fd_close: badFile, fd_seek: badFile, fd_write: badFile,
      proc_exit() { throw new Error("QR reader stopped"); },
    },
  });
  const { memory, frame, scan, _initialize } = instance.exports;
  _initialize();
  const ptr = frame();
  return ({ data, width, height }) => {
    if (width !== height || width > MAX_QR_SIDE) throw new RangeError("Invalid QR crop");
    new Uint8Array(memory.buffer, ptr, data.length).set(data);
    const length = scan(width);
    // scan() may grow memory, invalidating all earlier views.
    return length ? new Uint8Array(memory.buffer, ptr, length) : null;
  };
}
