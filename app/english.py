"""个人网站用的英文。

网站主要给英文读者看，所以：
- 固定的名字（类型、技能类别、级别、等级、进化路线、特效、关联）在这里对照成英文；
- 用户自己写的内容（标题、描述、技能……）有选填的英文栏（字段名带 _en），填了就用英文，没填先显示中文。
只影响生成的个人网站，素材库和本地星图还是中文。
"""

# 每种经历类型的英文组名（列表里用超大英文字；3D 星图里用首字母大写的写法，见 kind_title）
KIND_EN = {
    "education": "EDUCATION", "internship": "EXPERIENCE", "project": "PROJECTS", "competition": "COMPETITIONS",
    "award": "HONORS", "certificate": "CERTIFICATES", "research": "RESEARCH", "campus": "CAMPUS",
    "volunteer": "VOLUNTEER", "other": "OTHERS",
}
SKILL_EN = {"tech": "TECH", "tool": "TOOLS", "language": "LANGUAGES", "soft": "SOFT SKILLS", "": "OTHERS"}
# 常用级别；自己写的其他级别原样显示
LEVEL_EN = {"国际级": "International", "国家级": "National", "省级": "Provincial", "市级": "Municipal",
            "校级": "University-level", "院级": "Department-level"}
FEATURED_EN = {"crown": "Crown", "spotlight": "Spotlight", "wings": "Wings of Light", "comet": "Comet Tail",
               "infinity": "Infinity", "fireworks": "Fireworks", "stardust": "Rising Stardust", "heartbeat": "Heartbeat"}
# 关联：key 和 models.RELATIONS 一致，(从起点看, 从终点看)
RELATION_EN = {"produced": ("Led to", "Came from"), "during": ("Included", "Part of"), "related": ("Related", "Related")}

ENTRY_LEVEL_EN = {1: "Stardust", 2: "Planet", 3: "Moonlit Planet", 4: "Halo Planet", 5: "Radiant Planet"}
KIND_LEVEL_EN = {1: "Nebula", 2: "Protostar", 3: "Divergence", 4: "Ascent", 5: "Maturity", 6: "Brilliance",
                 7: "Galaxy", 8: "Legend"}
# 进化路线：key → (路线名, Lv3~Lv8 的名字)，和 levels.EVOLUTION_PATHS 一一对应
PATH_EN = {
    "star": ("Path of the Star", ("Binary Star", "Halo Star", "Prominence Star", "Corona Star", "Spiral Galaxy",
                                  "Radiant Galaxy")),
    "planet": ("Path of the Planet", ("Moon Cluster", "Ringed Planet", "Twin-Ring Planet", "Ringed Moon System",
                                      "Ring Galaxy", "Crown Rings")),
    "nebula": ("Path of the Nebula", ("Nebula Filament", "Nebula Cloud", "Pulsar Nebula", "Aurora Nebula",
                                      "Sea of Nebulae", "Supernova Remnant")),
    "blackhole": ("Path of the Black Hole", ("Dark Core", "Accreting Black Hole", "Lensing Black Hole",
                                             "Jet Black Hole", "Twin-Jet Black Hole", "Quasar")),
}


def pick(obj, field: str) -> str:
    """obj 的某一项：填了英文就用英文，没填用原来的。"""
    return getattr(obj, field + "_en").strip() or getattr(obj, field)


def kind_title(key: str) -> str:
    return KIND_EN.get(key, "OTHERS").capitalize()


def org_names(entries) -> dict[str, str]:
    """机构 → 英文名。同一个机构只要有一条经历填了英文，其他经历也用它。只传公开的经历进来。"""
    return {e.org: e.org_en.strip() for e in entries if e.org and e.org_en.strip()}


def kind_level_name(level: int, path: str = "") -> str:
    """大类等级的英文名，规则和 levels.kind_growth 一致：有进化路线时 Lv3 起按路线取名。"""
    return PATH_EN[path][1][level - 3] if path in PATH_EN and level >= 3 else KIND_LEVEL_EN[level]


def has_chinese(text: str) -> bool:
    return any("\u4e00" <= c <= "\u9fff" for c in text)
