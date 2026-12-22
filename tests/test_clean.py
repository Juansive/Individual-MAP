"""发布前去掉图片附带信息：定位等不留，图像数据和拍摄方向保留，去不掉的如实说明。"""
import struct
import zlib

import pytest

from app import clean

SECRET = b"GPS-31.2304N-121.4737E"


def exif(turn=1) -> bytes:
    """带拍摄方向和一段“定位”的 EXIF（小端，和 clean 自己写的大端不同）。"""
    return b"II*\x00" + struct.pack("<IHHHIHHI", 8, 1, 0x0112, 3, 1, turn, 0, 0) + SECRET


def seg(marker: int, content: bytes) -> bytes:
    return b"\xff" + bytes([marker]) + struct.pack(">H", len(content) + 2) + content


SCAN = seg(0xDA, b"\x01\x01\x00\x00\x3f\x00") + b"\x12\xff\x00\x34\xff\xd0\x56"


def jpeg(turn=1) -> bytes:
    return (b"\xff\xd8" + seg(0xE0, b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00") + seg(0xE1, b"Exif\x00\x00" + exif(turn))
            + seg(0xE1, b"http://ns.adobe.com/xap/1.0/\x00" + SECRET) + seg(0xE2, b"ICC_PROFILE\x00color")
            + seg(0xE2, b"MPF\x00" + SECRET) + seg(0xED, SECRET) + seg(0xFE, SECRET) + seg(0xDB, b"\x00" * 65)
            + SCAN + seg(0xFE, SECRET) + SCAN + b"\xff\xd9" + b"ftypmp42" + SECRET)  # 渐进式有多段；末尾是动态照片的视频


def chunk(kind: bytes, content: bytes) -> bytes:
    return struct.pack(">I", len(content)) + kind + content + struct.pack(">I", zlib.crc32(kind + content))


def real_png(turn=1) -> bytes:
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)) + chunk(b"tEXt", b"Author\x00" + SECRET)
            + chunk(b"eXIf", exif(turn)) + chunk(b"IDAT", zlib.compress(b"\x00\x01\x02\x03")) + chunk(b"IEND", b"") + SECRET)


def webp(turn=1) -> bytes:
    def part(kind, content):
        return kind + struct.pack("<I", len(content)) + content + b"\x00" * (len(content) % 2)
    body = (b"WEBP" + part(b"VP8X", b"\x0c" + b"\x00" * 9) + part(b"VP8 ", b"image") + part(b"EXIF", exif(turn))
            + part(b"XMP ", SECRET))
    return b"RIFF" + struct.pack("<I", len(body)) + body + SECRET


def gif() -> bytes:
    def blocks(content):
        return bytes([len(content)]) + content + b"\x00"
    return (b"GIF89a" + struct.pack("<HHBBB", 1, 1, 0x80, 0, 0) + b"\x00" * 6 + b"\x21\xfe" + blocks(SECRET)
            + b"\x21\xff\x0bNETSCAPE2.0" + blocks(b"\x01\x00\x00") + b"\x21\xff\x0bXMP DataXMP" + blocks(SECRET)
            + b"\x21\xf9" + blocks(b"\x00" * 4) + b"\x2c" + b"\x00" * 9 + b"\x02" + blocks(b"\x44\x01") + b"\x3b" + SECRET)


@pytest.mark.parametrize("make", [jpeg, real_png, webp, gif])
def test_metadata_removed(make):
    out, state = clean.clean(make())
    assert state == clean.CLEAN and SECRET not in out
    assert clean.clean(out) == (out, clean.CLEAN)  # 结果仍然是完整的图片，再处理一遍不变


@pytest.mark.parametrize("make", [jpeg, real_png, webp])
def test_orientation_kept(make):
    """手机竖着拍的照片靠方向标记转正，去掉定位时要留下它。"""
    out = clean.clean(make(6))[0]
    assert SECRET not in out
    assert clean._orientation(out[out.index(b"MM\x00*"):]) == 6


def test_image_data_untouched():
    out = clean.clean(jpeg())[0]
    assert out.count(SCAN) == 2 and b"ICC_PROFILE\x00color" in out and out.endswith(b"\xff\xd9")
    out = clean.clean(gif())[0]
    assert b"NETSCAPE2.0" in out and b"\x02\x02\x44\x01\x00" in out


def test_cannot_clean_is_reported():
    assert clean.clean(b"%PDF-1.7 ...") == (b"%PDF-1.7 ...", clean.PDF)
    assert clean.clean(b"....ftypheic", ".heic")[1] == clean.UNKNOWN
    assert clean.clean("说明".encode(), ".txt")[1] == clean.CLEAN
    for broken in (jpeg()[:60], real_png()[:50], webp()[:40], gif()[:40]):
        assert clean.clean(broken) == (broken, clean.UNKNOWN)
