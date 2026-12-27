"""JPEG previews for the Python 3.8 and 3.10 runtimes."""


def encode_preview(data, width: int, height: int, encoding: str):
    """Preserve the 800-pixel width limit and the existing JPEG quality."""
    import cv2
    import numpy as np

    if encoding not in ("rgb8", "bgr8", "mono8"):
        # JPEG cannot represent alpha. Callers use the generic fallback.
        raise ValueError("Unsupported JPEG input")
    pixels = np.frombuffer(bytes(data), dtype=np.uint8)
    if encoding == "mono8":
        pixels = pixels.reshape(height, width)
    else:
        pixels = pixels.reshape(height, width, 3)
        if encoding == "rgb8":
            pixels = pixels[..., ::-1]
    if width > 800:
        height = int(height * (800 / width))
        width = 800
        pixels = cv2.resize(pixels, (width, height), interpolation=cv2.INTER_CUBIC)
    ok, jpeg = cv2.imencode(".jpg", pixels, [cv2.IMWRITE_JPEG_QUALITY, 70])
    if not ok:
        raise ValueError("JPEG encoding failed")
    return width, height, jpeg.tobytes()
