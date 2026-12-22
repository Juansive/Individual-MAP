"""经历的时间：统一存成 YYYY-MM。

大多数浏览器有月份选择框，但有的（比如火狐）会显示成普通文本框，什么都能填，所以存之前要整理一遍。
"""
import re
from typing import Optional

_MONTH = re.compile(r"(\d{4})\s*[-/.年]\s*(\d{1,2})(?:\s*月|\s*[-/.月]\s*\d{1,2}\s*日?)?|(\d{4})(\d{2})")


def parse_month(text: str) -> Optional[str]:
    """2024/5、2024.05、2024年5月、2024-05-12、202405 都整理成 2024-05；没填返回空字符串，看不懂返回 None。"""
    text = text.strip()
    if not text:
        return ""
    m = _MONTH.fullmatch(text)
    if not m:
        return None
    year, month = int(m[1] or m[3]), int(m[2] or m[4])
    if not (1900 <= year <= 2100 and 1 <= month <= 12):
        return None
    return f"{year}-{month:02d}"


def year_of(value: str) -> Optional[int]:
    """时间里的年份；没填、或者是以前存进去的错误时间，返回 None。"""
    month = parse_month(value)
    return int(month[:4]) if month else None


def read_month(text: str, old: str, problems: list[str]) -> str:
    """读表单里的一个时间。看不懂时保留原来的，并把要提示用户的话加进 problems。"""
    month = parse_month(text)
    if month is not None:
        return month
    problems.append(f"时间「{text.strip()[:20]}」看不懂，没有保存，请按 2024-05 这样重新填")
    return old if parse_month(old) or old == "now" else ""
