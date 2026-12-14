# Rebuilding the QR reader

The controller bundles `reader.wasm`. Ordinary package builds use the
checked-in binary, and a deck author only needs Typst.

To update the reader, install CMake 3.24 or later and unpack
[WASI SDK 35](https://github.com/WebAssembly/wasi-sdk/releases/tag/wasi-sdk-35).
Set `WASI_SDK_PATH` to the absolute SDK directory. From the repository root run

```sh
cmake -S web/remote/qr -B dist/qr -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE="$WASI_SDK_PATH/share/cmake/wasi-sdk-p1.cmake"
cmake --build dist/qr --parallel
cp dist/qr/reader.wasm web/remote/qr/reader.wasm
npm run build
npm run test:remote
```

CMake fetches the pinned [ZXing-C++ source](https://github.com/zxing-cpp/zxing-cpp/tree/16f1d281f280700abb73ea14b16f6af197a98a09)
and verifies its SHA-256. To use an existing checkout at that revision,
pass `-DFETCHCONTENT_SOURCE_DIR_ZXING=/absolute/path/to/zxing-cpp` to
the first command. Keep the revision, archive hash, upstream license
and version in `web/build.mjs` in sync when updating ZXing.

The build enables the QR reader and omits writers, other barcode formats
and Unicode conversion. The camera loop already tries several crop sizes,
so the reader processes just one resolution per call. It returns raw bytes
to preserve embedded zeros and non-UTF-8 data in the compressed payload.
LTO needs both `-wasm-enable-eh` and `-wasm-use-legacy-eh=true` at link
time so ZXing's catch handlers survive and browsers without exnref can
load the module.
