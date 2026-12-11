"""Deterministic query normalization for hybrid product search.

This module is dependency-light so the alias/parser layer can be unit-tested
without loading the encoder or opening a database connection.
"""
from __future__ import annotations

import re
from typing import Any


_CATEGORY_ALIASES: tuple[tuple[str, str], ...] = (
    # --- Sweatshirt & Hoodie (Đặc trưng có mũ / trùm đầu / nỉ) ---
    ("áo có mũ trùm đầu", "Sweatshirt"),
    ("áo có mũ trùm", "Sweatshirt"),
    ("áo có mũ", "Sweatshirt"),
    ("có mũ trùm đầu", "Sweatshirt"),
    ("có mũ trùm", "Sweatshirt"),
    ("mũ trùm đầu", "Sweatshirt"),
    ("mũ trùm", "Sweatshirt"),
    ("nón trùm đầu", "Sweatshirt"),
    ("có nón trùm", "Sweatshirt"),
    ("áo có nón", "Sweatshirt"),
    ("có nón", "Sweatshirt"),
    ("áo hoodie", "Sweatshirt"),
    ("sweatshirt", "Sweatshirt"),
    ("hoodie", "Sweatshirt"),
    ("áo nỉ", "Sweatshirt"),
    ("nỉ", "Sweatshirt"),
    ("pullover", "Sweatshirt"),
    ("sweater", "Sweatshirt"),

    # --- Polo (Đặc trưng cổ bẻ / có cổ / lịch sự) ---
    ("áo có cổ bẻ lịch sự", "Polo"),
    ("áo có cổ bẻ", "Polo"),
    ("áo có cổ", "Polo"),
    ("cổ bẻ lịch sự", "Polo"),
    ("cổ bẻ", "Polo"),
    ("có cổ bẻ", "Polo"),
    ("có cổ", "Polo"),
    ("áo cổ gập", "Polo"),
    ("cổ gập", "Polo"),
    ("polo shirt", "Polo"),
    ("áo polo", "Polo"),
    ("polo", "Polo"),

    # --- Jacket (Áo khoác giữ ấm, áo gió, áo phao) ---
    ("áo khoác đi phượt dã ngoại", "Jacket"),
    ("áo khoác ấm", "Jacket"),
    ("áo mùa đông", "Jacket"),
    ("áo ấm", "Jacket"),
    ("áo khoác gió", "Jacket"),
    ("áo khoác phao", "Jacket"),
    ("áo khoác", "Jacket"),
    ("áo gió", "Jacket"),
    ("jacket", "Jacket"),
    ("jackets", "Jacket"),
    ("khoác", "Jacket"),
    ("fleece", "Jacket"),
    ("blazer", "Jacket"),
    ("vest", "Jacket"),
    ("waistcoat", "Jacket"),

    # --- T-Shirt (Áo thun, áo phông, sơ mi) ---
    ("tee shirt", "T-Shirt"),
    ("t-shirt", "T-Shirt"),
    ("t shirt", "T-Shirt"),
    ("tshirt", "T-Shirt"),
    ("áo thun", "T-Shirt"),
    ("thun", "T-Shirt"),
    ("áo phông", "T-Shirt"),
    ("phông", "T-Shirt"),
    ("sơ mi", "T-Shirt"),
    ("áo sơ mi", "T-Shirt"),
    ("shirt", "T-Shirt"),
    ("shirts", "T-Shirt"),

    # --- Casual Shoes & Giày lười / Không dây ---
    ("giày lười không dây dễ xỏ", "Casual Shoes"),
    ("giày lười không dây", "Casual Shoes"),
    ("giày không dây dễ xỏ", "Casual Shoes"),
    ("giày không dây", "Casual Shoes"),
    ("không dây dễ xỏ", "Casual Shoes"),
    ("giày lười", "Casual Shoes"),
    ("slip on", "Casual Shoes"),
    ("slip-on", "Casual Shoes"),
    ("casual shoes", "Casual Shoes"),
    ("giày thường ngày", "Casual Shoes"),
    ("giày đi chơi", "Casual Shoes"),
    ("loafers", "Casual Shoes"),
    ("loafer", "Casual Shoes"),

    # --- Sports Shoes (Giày sneaker, giày chạy bộ, giày thể thao, tập gym) ---
    ("giày sneaker cổ cao", "Sports Shoes"),
    ("giày sneaker cổ thấp", "Sports Shoes"),
    ("giày cổ cao", "Sports Shoes"),
    ("giày cao cổ", "Sports Shoes"),
    ("giày cổ thấp", "Sports Shoes"),
    ("giày thấp cổ", "Sports Shoes"),
    ("sneaker cổ cao", "Sports Shoes"),
    ("sneaker cổ thấp", "Sports Shoes"),
    ("sneakers cổ cao", "Sports Shoes"),
    ("sneakers cổ thấp", "Sports Shoes"),
    ("giày sneaker", "Sports Shoes"),
    ("giày sneakers", "Sports Shoes"),
    ("sneakers", "Sports Shoes"),
    ("sneaker", "Sports Shoes"),
    ("sports shoes", "Sports Shoes"),
    ("running shoes", "Sports Shoes"),
    ("giày chạy bộ", "Sports Shoes"),
    ("giày thể thao", "Sports Shoes"),
    ("giày tập gym", "Sports Shoes"),
    ("giày tập", "Sports Shoes"),
    ("giày đi bộ", "Sports Shoes"),

    # --- Sandals (Dép xăng đan, quai hậu, quai ngang) ---
    ("dép quai hậu đi mưa", "Sandals"),
    ("dép quai hậu", "Sandals"),
    ("dép xăng đan", "Sandals"),
    ("sandals", "Sandals"),
    ("sandal", "Sandals"),
    ("dép", "Sandals"),
    ("slipper", "Sandals"),
    ("slippers", "Sandals"),

    # --- Root Categories ---
    ("giày dép", "Shoes"),
    ("giày", "Shoes"),
    ("giay", "Shoes"),
    ("shoes", "Shoes"),
    ("shoe", "Shoes"),
    ("quần áo", "Clothing"),
    ("quan ao", "Clothing"),
    ("áo", "Clothing"),
    ("ao", "Clothing"),
    ("clothing", "Clothing"),
    ("apparel", "Clothing"),
    ("topwear", "Clothing"),
)

# Whitelist thương hiệu có trong catalog của cửa hàng
_BRAND_ALIASES: tuple[str, ...] = (
    "nike", "adidas", "puma", "reebok", "lotto", "fila", "asics", "converse", "vans",
    "crocs", "bata", "clarks", "red tape", "gas", "wrangler", "lee", "levis", "woodland",
    "wildcraft", "flying machine", "spykar", "john players", "arrow", "peter england",
    "french connection", "fcuk", "elle", "chimp", "inkfruit", "tribord", "benetton", "ucb",
    "proline", "umbro", "catwalk", "buckaroo", "coolers"
)

# Nhận diện màu sắc và nhóm màu sắc trừu tượng
_COLOR_ALIASES: tuple[tuple[str, str], ...] = (
    ("off-white", "White"),
    ("off white", "White"),
    ("navy blue", "Blue"),
    ("light blue", "Blue"),
    ("dark blue", "Blue"),
    ("xanh dương", "Blue"),
    ("xanh biển", "Blue"),
    ("xanh lá cây", "Green"),
    ("xanh lá", "Green"),
    ("black", "Black"),
    ("đen", "Black"),
    ("white", "White"),
    ("trắng", "White"),
    ("blue", "Blue"),
    ("xám", "Grey"),
    ("grey", "Grey"),
    ("gray", "Grey"),
    ("brown", "Brown"),
    ("nâu", "Brown"),
    ("green", "Green"),
    ("red", "Red"),
    ("đỏ", "Red"),
    ("pink", "Pink"),
    ("hồng", "Pink"),
    ("yellow", "Yellow"),
    ("vàng", "Yellow"),
    ("orange", "Orange"),
    ("cam", "Orange"),
    ("purple", "Purple"),
    ("tím", "Purple"),
    ("navy", "Navy"),
    ("beige", "Beige"),
    ("kem", "Beige"),
    # Nhóm màu trừu tượng (Abstract Color Groups)
    ("màu tối", "Dark"),
    ("tông tối", "Dark"),
    ("màu sẫm", "Dark"),
    ("tối màu", "Dark"),
    ("màu sáng", "Light"),
    ("tông sáng", "Light"),
    ("sáng màu", "Light"),
)

_COLOR_FILTER_PATTERNS: dict[str, tuple[str, ...]] = {
    "Black": ("black",),
    "White": ("white", "off-white", "off white"),
    "Blue": ("blue",),
    "Navy": ("navy",),
    "Grey": ("grey", "gray"),
    "Brown": ("brown",),
    "Green": ("green",),
    "Red": ("red",),
    "Pink": ("pink",),
    "Yellow": ("yellow",),
    "Orange": ("orange",),
    "Purple": ("purple",),
    "Beige": ("beige", "cream"),
    # Mở rộng cho nhóm màu trừu tượng
    "Dark": ("black", "navy", "grey", "gray", "charcoal", "brown", "dark", "olive"),
    "Light": ("white", "off-white", "beige", "cream", "yellow", "pink"),
}

def is_query_in_scope(query: str) -> bool:
    """Flexible Domain Scope: kiểm tra xem từ khóa có thuộc phạm vi Áo, Giày hoặc Brand của shop không."""
    source = query.casefold().strip()
    if not source:
        return False
    # 1. Khớp bất kỳ định danh loại sản phẩm hợp lệ (Áo, Giày, Quần áo, Sneaker, Hoodie...)
    for alias, _ in _CATEGORY_ALIASES:
        pattern = re.compile(rf"(?<!\w){re.escape(alias.casefold())}(?!\w)")
        if pattern.search(source):
            return True
    # 2. Khớp bất kỳ thương hiệu nào có trong shop (Nike, Puma, Adidas...)
    for brand in _BRAND_ALIASES:
        pattern = re.compile(rf"(?<!\w){re.escape(brand.casefold())}(?!\w)")
        if pattern.search(source):
            return True
    return False


def _alias_matches(
    query: str,
    aliases: tuple[tuple[str, str], ...],
    kind: str,
) -> list[tuple[int, int, str, str]]:
    """Select longest non-overlapping alias matches from the original query."""
    source = query.casefold()
    candidates: list[tuple[int, int, str, str]] = []
    for alias, canonical in sorted(aliases, key=lambda item: len(item[0]), reverse=True):
        pattern = re.compile(rf"(?<!\w){re.escape(alias.casefold())}(?!\w)")
        for match in pattern.finditer(source):
            candidates.append((match.start(), match.end(), canonical, kind))

    selected: list[tuple[int, int, str, str]] = []
    for candidate in sorted(candidates, key=lambda item: (-(item[1] - item[0]), item[0])):
        start, end, _, _ = candidate
        if any(start < chosen_end and end > chosen_start for chosen_start, chosen_end, _, _ in selected):
            continue
        selected.append(candidate)
    return sorted(selected, key=lambda item: item[0])


def _extract_brand(query: str) -> str | None:
    """Extract recognized brand name from the query, matching longest brand alias first."""
    source = query.casefold()
    for brand in sorted(_BRAND_ALIASES, key=len, reverse=True):
        pattern = re.compile(rf"(?<!\w){re.escape(brand.casefold())}(?!\w)")
        if pattern.search(source):
            return brand
    return None


def _extract_attributes(query: str) -> dict[str, bool]:
    """Phát hiện các đặc tính ngữ nghĩa nâng cao (Solid / Formal / Slip-on / High-top / Low-top)."""
    source = query.casefold()
    
    # 1. Không họa tiết / Áo trơn (Solid)
    solid_patterns = [r"\bkhông\s+họa\s+tiết\b", r"\bkhông\s+in\s+hình\b", r"\bkhông\s+hoa\s+văn\b", r"\báo\s+trơn\b", r"\bmàu\s+trơn\b", r"\btrơn\b", r"\bsolid\b"]
    is_solid = any(re.search(p, source) for p in solid_patterns)

    # 2. Thanh lịch / Lịch sự / Đi tiệc / Công sở (Formal)
    formal_patterns = [r"\bthanh\s+lịch\b", r"\blịch\s+sự\b", r"\bđi\s+tiệc\b", r"\bcông\s+sở\b", r"\bđi\s+làm\b", r"\bphỏng\s+vấn\b"]
    is_formal = any(re.search(p, source) for p in formal_patterns)

    # 3. Không dây / Dễ xỏ / Giày lười (Slip-on)
    slip_on_patterns = [r"\bkhông\s+dây\b", r"\bdễ\s+xỏ\b", r"\bgiày\s+lười\b", r"\bxỏ\s+chân\b", r"\bslip[- ]?on\b"]
    is_slip_on = any(re.search(p, source) for p in slip_on_patterns)

    # 4. Giày cổ cao (High-top / Mid-top)
    high_top_patterns = [r"\bcổ\s+cao\b", r"\bcao\s+cổ\b", r"\bcổ\s+lửng\b", r"\bhigh[- ]?top\b", r"\bmid[- ]?top\b"]
    is_high_top = any(re.search(p, source) for p in high_top_patterns)

    # 5. Giày cổ thấp (Low-top)
    low_top_patterns = [r"\bcổ\s+thấp\b", r"\bthấp\s+cổ\b", r"\blow[- ]?top\b", r"\blow[- ]?cut\b"]
    is_low_top = any(re.search(p, source) for p in low_top_patterns)

    # 6. Kiểm tra xem có chứa từ chỉ dép / sandal không
    sandal_patterns = [r"\bdép\b", r"\bsandal\b", r"\bsandals\b", r"\bxăng\s+đan\b", r"\bquai\s+hậu\b", r"\bslipper\b", r"\bslippers\b"]
    is_sandal_query = any(re.search(p, source) for p in sandal_patterns)

    return {
        "is_solid": is_solid,
        "is_formal": is_formal,
        "is_slip_on": is_slip_on,
        "is_high_top": is_high_top,
        "is_low_top": is_low_top,
        "is_sandal_query": is_sandal_query,
    }


def _extract_keywords(query: str, brand: str | None, matches: list[tuple[int, int, str, str]]) -> list[str]:
    """Extract residual descriptive keywords after removing category, color, brand, and stopwords."""
    source = query.casefold()
    masked = list(source)
    for start, end, _, _ in matches:
        for i in range(start, min(end, len(masked))):
            masked[i] = " "
    if brand:
        for m in re.finditer(rf"(?<!\w){re.escape(brand.casefold())}(?!\w)", source):
            for i in range(m.start(), min(m.end(), len(masked))):
                masked[i] = " "
    clean = re.sub(
        r"(?<!\w)(?:màu|áo|đôi|chiếc|giày|dép|tìm|kiếm|cho|tôi|muốn|cần|mua|và|với|của|shop|đẹp|giá|rẻ|nam|nữ|men|women|boy|girl)(?!\w)",
        " ",
        "".join(masked),
        flags=re.IGNORECASE,
    )
    tokens = [tok for tok in re.findall(r"\b\w+\b", clean) if len(tok) >= 2]
    return tokens


def normalize_search_query(query: str) -> dict[str, Any]:
    """Normalize common query aliases and infer taxonomy, color, brand, and keywords."""
    query = query.strip()
    matches = _alias_matches(query, _CATEGORY_ALIASES, "category")
    matches += _alias_matches(query, _COLOR_ALIASES, "color")
    matches.sort(key=lambda item: (item[0], item[1]))

    categories = {value for _, _, value, kind in matches if kind == "category"}
    if len(categories) > 1 and "Clothing" in categories:
        categories.discard("Clothing")
    colors = {value for _, _, value, kind in matches if kind == "color"}
    if len(categories) == 1:
        category = next(iter(categories))
    elif categories == {"Jacket", "Sweatshirt"}:
        # Ví dụ: "áo khoác ... có nón/mũ" -> ưu tiên Jacket để không bị mất bộ lọc danh mục
        category = "Jacket"
    else:
        category = None
    color = next(iter(colors)) if len(colors) == 1 else None

    brand = _extract_brand(query)
    keywords = _extract_keywords(query, brand, matches)
    attributes = _extract_attributes(query)

    # Nếu câu hỏi có tính thanh lịch / lịch sự / đi tiệc và chỉ nhận diện là Clothing chung chung -> Polo
    if attributes["is_formal"] and (category is None or category == "Clothing"):
        category = "Polo"

    # Replace recognized words/phrases with canonical English labels before embedding
    parts: list[str] = []
    cursor = 0
    for start, end, canonical, _kind in matches:
        if start < cursor:
            continue
        parts.append(query[cursor:start])
        parts.append(canonical.lower())
        cursor = end
    parts.append(query[cursor:])
    normalized = "".join(parts)
    
    # Bổ sung từ khóa tiếng Anh định hướng nếu người dùng tìm cổ cao hoặc cổ thấp
    if attributes["is_high_top"]:
        normalized += " high top mid shoes"
    elif attributes["is_low_top"]:
        normalized += " low top shoes"

    # Bổ sung từ khóa tiếng Anh cho áo khoác mùa đông / giữ ấm / có nón
    q_lower = query.lower()
    if any(kw in q_lower for kw in ("mùa đông", "trời lạnh", "giữ ấm", "ấm áp", "áo ấm", "ấm")):
        normalized += " winter warm fleece padded"
    if category == "Jacket" and any(kw in q_lower for kw in ("có nón", "có mũ", "nón trùm", "mũ trùm")):
        normalized += " hooded"

    normalized = re.sub(r"(?<!\w)(?:màu|áo|đôi|giày|tìm kiếm|tìm|cho tôi|tôi muốn)(?!\w)", " ", normalized, flags=re.IGNORECASE)
    normalized = re.sub(r"\s+", " ", normalized).strip(" ,.;:!?\t\r\n")
    if not normalized:
        normalized = query

    in_scope = is_query_in_scope(query)

    return {
        "normalized_query": normalized,
        "category": category,
        "color": color,
        "brand": brand,
        "keywords": keywords,
        "is_in_scope": in_scope,
        "is_solid": attributes["is_solid"],
        "is_formal": attributes["is_formal"],
        "is_slip_on": attributes["is_slip_on"],
        "is_high_top": attributes["is_high_top"],
        "is_low_top": attributes["is_low_top"],
        "is_sandal_query": attributes["is_sandal_query"],
    }
