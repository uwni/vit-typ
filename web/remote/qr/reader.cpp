#include "ReadBarcode.h"

#include <algorithm>
#include <cstdint>

// The camera supplies one square RGBA crop. Once ZXing has finished with
// the pixels, reuse the start of the buffer for the unmodified QR bytes.
constexpr int maxSide = 960;
static uint8_t pixels[maxSide * maxSide * 4];

extern "C" uint8_t* frame() { return pixels; }

extern "C" int scan(int side)
{
    if (side <= 0 || side > maxSide)
        return 0;

    try {
        using namespace ZXing;
        auto options = ReaderOptions().formats(BarcodeFormat::QRCode).tryInvert(false).tryDownscale(false);
        auto code = ReadBarcode({pixels, side, side, ImageFormat::RGBA}, options);
        if (!code.isValid())
            return 0;

        const auto& bytes = code.bytes();
        if (bytes.size() > sizeof(pixels))
            return 0;
        std::copy(bytes.begin(), bytes.end(), pixels);
        return bytes.size();
    } catch (...) {
        return 0;
    }
}
