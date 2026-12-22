"""发布前去掉图片里的附带信息：GPS 定位、拍摄时间、手机型号、作者、缩略图、动态照片里的视频等。

只删附带信息，不重新压缩，画质不变。保留的只有颜色配置和拍摄方向（没有方向，手机照片会躺着显示）。
每种格式都只留认识的、显示图片需要的部分，其余一律丢掉。只处理发布出去的那份，data/ 里的原文件不动。
"""
import re
import struct
import zlib

CLEAN = "clean"      # 已去掉附带信息，或者本来就没有
PDF = "pdf"          # PDF：可能有作者姓名，程序去不掉，发布清单上提醒
UNKNOWN = "unknown"  # 不认识的格式或损坏的图片：去不掉，发布清单上必须确认

PLAIN_TEXT = {".txt", ".md", ".csv"}


def clean(data: bytes, ext: str = "") -> tuple[bytes, str]:
    """返回 (处理后的内容, 状态)。按文件内容认格式，不看扩展名；去不掉时原样返回。"""
    try:
        if data.startswith(b"\xff\xd8"):
            return _jpeg(data), CLEAN
        if data.startswith(b"\x89PNG\r\n\x1a\n"):
            return _png(data), CLEAN
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            return _webp(data), CLEAN
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return _gif(data), CLEAN
    except (ValueError, IndexError, struct.error):
        return data, UNKNOWN
    if data.startswith(b"%PDF"):
        return data, PDF
    return data, CLEAN if ext.lower() in PLAIN_TEXT else UNKNOWN


# ---------- 拍摄方向 ----------

def _orientation(tiff: bytes) -> int:
    """从 EXIF 里读拍摄方向（1~8），读不出来当作 1（正常）。"""
    try:
        order = {b"II": "<", b"MM": ">"}[tiff[:2]]
        start = struct.unpack_from(order + "I", tiff, 4)[0]
        for i in range(struct.unpack_from(order + "H", tiff, start)[0]):
            tag, _, _, value = struct.unpack_from(order + "HHIH", tiff, start + 2 + i * 12)
            if tag == 0x0112:
                return value if 1 <= value <= 8 else 1
    except (KeyError, struct.error):
        pass
    return 1


def _orientation_exif(value: int) -> bytes:
    """只含拍摄方向这一项的 EXIF。"""
    return b"MM\x00*" + struct.pack(">IHHHIHHI", 8, 1, 0x0112, 3, 1, value, 0, 0)


# ---------- 各种格式 ----------

_NEXT_MARKER = re.compile(rb"\xff+[^\x00\xff\xd0-\xd7]")  # 图像数据里的 FF00 和 FFD0~D7 不是段的开头


def _jpeg(data: bytes) -> bytes:
    head, body, turn, pos = [], [], 1, 2
    while True:
        if data[pos] != 0xFF:
            raise ValueError("不是段的开头")
        while data[pos] == 0xFF:
            pos += 1
        marker = data[pos]
        pos += 1
        if marker == 0xD9:  # 图片结束；后面跟着的东西（动态照片的视频等）不要
            break
        size = struct.unpack_from(">H", data, pos)[0]
        end = pos + size
        if size < 2 or end > len(data):
            raise ValueError("段不完整")
        content = data[pos + 2:end]
        if marker == 0xE1 and content.startswith(b"Exif\x00\x00"):
            turn = _orientation(content[6:])
        if marker == 0xDA:  # 图像数据：一直到下一个段
            found = _NEXT_MARKER.search(data, end)
            if not found:
                raise ValueError("图像数据不完整")
            end = found.start()
        keep = (not 0xE0 <= marker <= 0xEF and marker != 0xFE
                or marker == 0xE0 and content.startswith(b"JFIF\x00")
                or marker == 0xE2 and content.startswith(b"ICC_PROFILE\x00")
                or marker == 0xEE and content.startswith(b"Adobe"))
        if keep:
            (head if marker == 0xE0 else body).append(b"\xff" + bytes([marker]) + data[pos:end])
        pos = end
    if turn != 1:
        exif = b"Exif\x00\x00" + _orientation_exif(turn)
        head.append(b"\xff\xe1" + struct.pack(">H", len(exif) + 2) + exif)
    return b"\xff\xd8" + b"".join(head + body) + b"\xff\xd9"


_PNG_KEEP = {b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS", b"gAMA", b"cHRM", b"sRGB", b"iCCP", b"cICP", b"sBIT", b"bKGD",
             b"pHYs", b"acTL", b"fcTL", b"fdAT"}


def _png_chunk(kind: bytes, content: bytes) -> bytes:
    return struct.pack(">I", len(content)) + kind + content + struct.pack(">I", zlib.crc32(kind + content))


def _png(data: bytes) -> bytes:
    chunks, turn, pos, kind = [], 1, 8, b""
    while kind != b"IEND":
        size, kind = struct.unpack_from(">I4s", data, pos)
        end = pos + 12 + size
        if end > len(data):
            raise ValueError("数据块不完整")
        if kind == b"eXIf":
            turn = _orientation(data[pos + 8:end - 4])
        elif kind in _PNG_KEEP:
            chunks.append(data[pos:end])
        pos = end
    if turn != 1:
        chunks.insert(1, _png_chunk(b"eXIf", _orientation_exif(turn)))
    return data[:8] + b"".join(chunks)


_WEBP_KEEP = {b"VP8 ", b"VP8L", b"VP8X", b"ALPH", b"ANIM", b"ANMF", b"ICCP"}


def _webp(data: bytes) -> bytes:
    chunks, turn, pos = [], 1, 12
    total = min(len(data), 8 + struct.unpack_from("<I", data, 4)[0])
    while pos < total:
        kind, size = struct.unpack_from("<4sI", data, pos)
        content = data[pos + 8:pos + 8 + size]
        if len(content) != size:
            raise ValueError("数据块不完整")
        if kind == b"EXIF":
            turn = _orientation(content.removeprefix(b"Exif\x00\x00"))
        elif kind in _WEBP_KEEP:
            chunks.append((kind, content))
        pos += 8 + size + size % 2
    if not chunks:
        raise ValueError("没有图像数据")
    if chunks[0][0] == b"VP8X":  # 文件头里记着“有没有 EXIF / XMP”，要跟着改
        flags = chunks[0][1][0] & ~0x0C | (0x08 if turn != 1 else 0)
        chunks[0] = (b"VP8X", bytes([flags]) + chunks[0][1][1:])
        if turn != 1:
            chunks.append((b"EXIF", _orientation_exif(turn)))
    body = b"WEBP" + b"".join(k + struct.pack("<I", len(c)) + c + b"\x00" * (len(c) % 2) for k, c in chunks)
    return b"RIFF" + struct.pack("<I", len(body)) + body


def _gif(data: bytes) -> bytes:
    def table(flags: int) -> int:  # 颜色表占多少字节
        return 3 * 2 ** ((flags & 7) + 1) if flags & 0x80 else 0

    def skip_blocks(p: int) -> int:
        while data[p]:
            p += data[p] + 1
        return p + 1

    pos = 13 + table(data[10])
    out = [data[:pos]]
    while data[pos] != 0x3B:
        start = pos
        if data[pos] == 0x2C:  # 一帧图像
            pos = skip_blocks(pos + 11 + table(data[pos + 9]))
            keep = True
        elif data[pos] == 0x21:  # 扩展：只留动画控制和循环次数，注释、XMP 等不要
            pos = skip_blocks(pos + 2)
            keep = data[start + 1] == 0xF9 or data[start + 3:start + 14] in (b"NETSCAPE2.0", b"ANIMEXTS1.0")
        else:
            raise ValueError("不认识的数据块")
        if keep:
            out.append(data[start:pos])
    return b"".join(out) + b"\x3b"
