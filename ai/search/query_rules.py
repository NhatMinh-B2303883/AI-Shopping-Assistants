"""Luật hiểu câu truy vấn cho shop CHỈ BÁN ÁO VÀ GIÀY.

Quy ước từ điển:
- Term bình thường: khớp trên văn bản ĐÃ BỎ DẤU (gõ "giày" hay "giay" đều bắt được).
- Term bắt đầu bằng "@": chỉ khớp trên văn bản GIỮ NGUYÊN DẤU (và đúng như đã gõ).
  Dùng cho từ dễ trùng nghĩa khi bỏ dấu: dép/đẹp, tím/tìm, đen/đến, bé/be...

Đầu ra parse_query() là các điều kiện có cấu trúc:
- gender, categories, price_min/price_max  -> lọc CỨNG (WHERE)
- subtypes, colors                         -> lọc MỀM (cộng điểm / re-rank)
- out_of_scope                             -> chỉ dùng khi không có áo/giày trong câu
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import List, Optional

# ----------------------------------------------------------------- GIỚI TÍNH
GENDER_NAM = [
    "nam", "men", "mens", "man", "male", "boy", "boys", "dan ong",
    "ban trai", "con trai", "nam gioi",
]
GENDER_NU = [
    "nu", "women", "womens", "woman", "female", "lady", "ladies",
    "girl", "girls", "phu nu", "ban gai", "con gai", "nu gioi",
]
GENDER_UNISEX = ["unisex", "nam nu", "nu nam", "nam va nu", "dung chung"]
# "tặng bố", "cho vợ"... (chỉ bắt khi đứng sau "cho"/"tặng" để khỏi nhầm "bộ", "mẹo"...)
GIFT_NAM = r"(?:cho|tang) (?:bo|ba|chong|anh|em trai|ban trai|con trai)"
GIFT_NU = r"(?:cho|tang) (?:me|vo|chi|em gai|ban gai|con gai)"

# ----------------------------------------------------------------- LOẠI HÀNG
SHOE = [
    "giay", "sneaker", "sneakers", "boot", "boots", "@bốt", "loafer", "loafers",
    "sandal", "sandals", "xang dan", "@dép", "oxford", "derby", "slip on",
    "cao got", "heels", "shoe", "shoes", "footwear", "trainers", "mules",
]
APPAREL = [
    "ao", "shirt", "shirts", "t shirt", "tshirt", "tee", "tees", "polo",
    "hoodie", "sweater", "sweatshirt", "jacket", "blazer", "cardigan",
    "tank top", "tanktop",
]

# Loại con (lọc mềm). Thứ tự quan trọng: "tee" kiểm tra trước "so_mi".
SUBTYPES = {
    "sneaker": ["sneaker", "sneakers", "giay the thao", "trainers", "giay chay bo", "running"],
    "boot": ["boot", "boots", "@bốt"],
    "loafer": ["loafer", "loafers", "giay luoi"],
    "sandal": ["sandal", "sandals", "xang dan", "@dép"],
    "heels": ["cao got", "heels"],
    "giay_tay": ["giay tay", "oxford", "derby", "giay da"],
    "tee": ["ao thun", "ao phong", "t shirt", "tshirt", "tee", "tees"],
    "polo": ["polo"],
    "so_mi": ["so mi"],
    "hoodie": ["hoodie", "ao ni"],
    "sweater": ["ao len", "sweater", "cardigan"],
    "jacket": ["ao khoac", "jacket", "blazer"],
    "tank": ["ao ba lo", "tank top", "tanktop", "ao sat nach"],
}

# Ngoài phạm vi: shop không bán. (Chỉ chặn khi câu KHÔNG có áo/giày,
# vì "áo khoác jean" vẫn là áo.)
OUT_OF_SCOPE = [
    "@quần", "jean", "jeans", "@váy", "@đầm", "dress", "skirt", "pants",
    "trousers", "shorts", "@túi", "bag", "@balo", "backpack", "@ví",
    "wallet", "@mũ", "@nón", "hat", "@kính", "glasses", "@đồng hồ",
    "watch", "@thắt lưng", "belt", "@tất", "@vớ", "socks", "@khăn",
    "scarf", "@găng", "gloves", "@đồ lót", "@đồ bơi", "@nhẫn",
]

# ----------------------------------------------------------------- MÀU SẮC
COLORS = {
    "den": ["@đen", "@den", "black"],
    "trang": ["trang", "white"],
    "xam": ["xam", "ghi", "gray", "grey"],
    "xanh_duong": ["xanh duong", "xanh da troi", "xanh navy", "navy", "blue"],
    "xanh_la": ["xanh la", "xanh reu", "green", "olive"],
    "do": ["@đỏ", "red"],
    "vang": ["vang", "yellow"],
    "hong": ["hong", "pink"],
    "nau": ["nau", "brown"],
    "kem": ["@be", "kem", "cream", "beige"],
    "cam": ["cam", "orange"],
    "tim": ["@tím", "purple", "violet"],
}
# "xanh" đứng một mình = mơ hồ: coi như khớp cả xanh dương lẫn xanh lá.
COLOR_XANH_ALIASES = ["xanh_duong", "xanh_la"]

# ----------------------------------------------------------------- GIÁ
_N = r"(\d+(?:[.,]\d+)*)\s*(k|nghìn|nghin|ngàn|ngan|triệu|trieu|tr)?"


def _vnd(num: str, unit: Optional[str]) -> Optional[int]:
    if unit in ("k", "nghìn", "nghin", "ngàn", "ngan"):
        mult = 1_000
    elif unit in ("triệu", "trieu", "tr"):
        mult = 1_000_000
    else:
        mult = 1
    if mult > 1:                                   # "500k", "1.5 triệu"
        return int(float(num.replace(",", ".")) * mult)
    n = int(re.sub(r"[.,]", "", num))              # "500.000"
    return n if n >= 1000 else None                # số nhỏ (size 42...) bỏ qua


def _extract_price(text: str):
    """Trả (min, max, text đã cắt cụm giá). Chạy trên chữ thường, còn dấu câu."""
    def cut(m):
        return text[:m.start()] + " " + text[m.end():]

    m = re.search(rf"(?:từ|tu)\s*{_N}\s*(?:đến|den|tới|toi|-)\s*{_N}", text)
    if m:
        return _vnd(m.group(1), m.group(2) or m.group(4)), _vnd(m.group(3), m.group(4)), cut(m)
    m = re.search(rf"(?:dưới|duoi|tối đa|toi da|không quá|khong qua)\s*{_N}", text)
    if m:
        return None, _vnd(m.group(1), m.group(2)), cut(m)
    m = re.search(rf"(?:trên|tren|từ|tu|ít nhất|it nhat)\s*{_N}", text)
    if m:
        return _vnd(m.group(1), m.group(2)), None, cut(m)
    m = re.search(rf"(?:khoảng|khoang|tầm|tam)\s*{_N}", text)
    if m:
        v = _vnd(m.group(1), m.group(2))
        if v:
            return int(v * 0.8), int(v * 1.2), cut(m)
    return None, None, text


# ----------------------------------------------------------------- TIỆN ÍCH
def _strip_accents(s: str) -> str:
    s = s.replace("đ", "d")
    s = unicodedata.normalize("NFD", s)
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def _prepare(q: str):
    lowered = unicodedata.normalize("NFC", q.lower()).replace("'", "").replace("’", "")
    for junk in ("tất cả", "ví dụ"):               # tránh nhầm "tất"(vớ), "ví"(ví tiền)
        lowered = lowered.replace(junk, " ")
    return lowered


def _clean(text: str):
    raw = re.sub(r"[^\w\s]", " ", text)            # bỏ dấu câu, giữ chữ có dấu
    raw = re.sub(r"\s+", " ", raw).strip()
    return raw, _strip_accents(raw)


def _hit(term: str, raw: str, plain: str) -> bool:
    text, t = (raw, term[1:]) if term.startswith("@") else (plain, term)
    return re.search(rf"(?<!\w){re.escape(t)}(?!\w)", text) is not None


def _any(terms, raw, plain) -> bool:
    return any(_hit(t, raw, plain) for t in terms)


# ----------------------------------------------------------------- KẾT QUẢ
@dataclass
class Parsed:
    categories: List[str] = field(default_factory=list)   # "ao" / "giay"; rỗng = tìm cả hai
    gender: Optional[str] = None                          # "nam" / "nu" / None
    subtypes: List[str] = field(default_factory=list)
    colors: List[str] = field(default_factory=list)
    price_min: Optional[int] = None
    price_max: Optional[int] = None
    out_of_scope: List[str] = field(default_factory=list)

    @property
    def is_out_of_scope(self) -> bool:
        return not self.categories and bool(self.out_of_scope)


def parse_query(q: str) -> Parsed:
    p = Parsed()
    lowered = _prepare(q)
    p.price_min, p.price_max, lowered = _extract_price(lowered)
    raw, plain = _clean(lowered)

    # giới tính: unisex / cả hai giới -> không lọc
    plain_g = re.sub(r"(?<!\w)nam (?:nay|ngoai|\d{4})", " ", plain)   # "năm nay", "năm 2026"
    if not _any(GENDER_UNISEX, raw, plain_g):
        nam = _any(GENDER_NAM, raw, plain_g) or re.search(GIFT_NAM, plain_g)
        nu = _any(GENDER_NU, raw, plain_g) or re.search(GIFT_NU, plain_g)
        if nam and not nu:
            p.gender = "nam"
        elif nu and not nam:
            p.gender = "nu"

    # loại hàng
    if _any(SHOE, raw, plain):
        p.categories.append("giay")
    if _any(APPAREL, raw, plain):
        p.categories.append("ao")

    # loại con (một cụm chỉ tính một loại: "áo thun" không tính thêm "so_mi")
    for name, terms in SUBTYPES.items():
        if _any(terms, raw, plain):
            p.subtypes.append(name)
    if "tee" in p.subtypes and "so_mi" in p.subtypes and not re.search(r"(?<!\w)so mi", plain):
        p.subtypes.remove("so_mi")

    # màu
    for name, terms in COLORS.items():
        if _any(terms, raw, plain):
            p.colors.append(name)
    if re.search(r"(?<!\w)xanh(?!\w)", plain) and not any(c.startswith("xanh") for c in p.colors):
        p.colors += COLOR_XANH_ALIASES

    # ngoài phạm vi
    p.out_of_scope = [t.lstrip("@") for t in OUT_OF_SCOPE if _hit(t, raw, plain)]
    return p


# ----------------------------------------------------------------- GỢI Ý EMBEDDING
COLOR_EN = {
    "den": "black", "trang": "white", "xam": "gray", "xanh_duong": "blue",
    "xanh_la": "green", "do": "red", "vang": "yellow", "hong": "pink",
    "nau": "brown", "kem": "beige", "cam": "orange", "tim": "purple",
}
SUB_EN = {
    "sneaker": "sneakers", "boot": "boots", "loafer": "loafers", "sandal": "sandals",
    "heels": "high heels", "giay_tay": "leather dress shoes", "tee": "t-shirt",
    "polo": "polo shirt", "so_mi": "button-up shirt", "hoodie": "hoodie",
    "sweater": "sweater", "jacket": "jacket", "tank": "tank top",
}
CAT_EN = {"giay": "shoes", "ao": "shirt"}
GENDER_EN = {"nam": "men's", "nu": "women's"}

# Ánh xạ lọc mềm cho Product.name / Product.color / Category.name
SUBTYPE_DB_PATTERNS = {
    "sneaker": ("Sneaker", "Sports", "Running", "Trainer"),
    "boot": ("Boot", "Chukka"),
    "loafer": ("Loafer", "Slip On", "Slip-On"),
    "sandal": ("Sandal", "Flip Flop", "Slipper"),
    "heels": ("Heel",),
    "giay_tay": ("Oxford", "Derby", "Formal", "Leather"),
    "tee": ("T-Shirt", "Tshirt", "Tee"),
    "polo": ("Polo",),
    "so_mi": ("Shirt",),
    "hoodie": ("Hoodie", "Sweatshirt"),
    "sweater": ("Sweater", "Sweatshirt", "Cardigan"),
    "jacket": ("Jacket", "Blazer"),
    "tank": ("Tank", "Sleeveless"),
}

COLOR_DB_PATTERNS = {
    "den": ("Black",),
    "trang": ("White",),
    "xam": ("Grey", "Gray", "Charcoal", "Silver"),
    "xanh_duong": ("Blue", "Navy"),
    "xanh_la": ("Green", "Olive"),
    "do": ("Red", "Maroon"),
    "vang": ("Yellow", "Gold"),
    "hong": ("Pink", "Magenta"),
    "nau": ("Brown", "Tan", "Khaki"),
    "kem": ("Beige", "Cream"),
    "cam": ("Orange",),
    "tim": ("Purple", "Lavender"),
}


def embedding_text(p: Parsed, original: str) -> str:
    """Câu tiếng Anh gọn để đưa vào text encoder (cần A/B test với câu gốc)."""
    noun = SUB_EN.get(p.subtypes[0]) if p.subtypes else None
    if not noun and len(p.categories) == 1:
        noun = CAT_EN[p.categories[0]]
    if not noun:
        return original
    parts = [
        " and ".join(COLOR_EN[c] for c in p.colors[:2]) if p.colors else None,
        GENDER_EN.get(p.gender),
        noun,
    ]
    return " ".join(x for x in parts if x)
