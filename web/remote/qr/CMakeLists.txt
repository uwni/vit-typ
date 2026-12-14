# Optional maintainer build. The normal package build uses reader.wasm directly.
cmake_minimum_required(VERSION 3.24)
project(vit_qr LANGUAGES CXX)

include(FetchContent)
FetchContent_Declare(zxing
    URL https://codeload.github.com/zxing-cpp/zxing-cpp/tar.gz/16f1d281f280700abb73ea14b16f6af197a98a09
    URL_HASH SHA256=e7c5c123dcc17c62629f800e179a9c67c650ce08a2d593aa5d04bffe109f3f7a
    SOURCE_SUBDIR core)
set(ZXING_READERS ON)
set(ZXING_WRITERS OFF)
set(ZXING_ENABLE_QRCODE ON)
foreach(feature 1D AZTEC DATAMATRIX MAXICODE PDF417 UNICODE)
    set(ZXING_ENABLE_${feature} OFF)
endforeach()

set(CMAKE_CXX_STANDARD 20)
add_compile_options(-Os -flto -fno-rtti -fwasm-exceptions)
FetchContent_MakeAvailable(zxing)
add_executable(reader reader.cpp)
set_target_properties(reader PROPERTIES SUFFIX ".wasm")
# Use the original Wasm exception encoding for browsers without exnref.
# SDK 33's bitcode libunwind declares the C++ exception tag as a function.
target_link_libraries(reader PRIVATE ZXing::ZXing
    "${WASI_SDK_PREFIX}/share/wasi-sysroot/lib/wasm32-wasip1/eh/libunwind.a")
target_link_options(reader PRIVATE -mexec-model=reactor -flto -fwasm-exceptions
    -Wl,-mllvm,-wasm-use-legacy-eh=true -Wl,--strip-all,--export=frame,--export=scan)
