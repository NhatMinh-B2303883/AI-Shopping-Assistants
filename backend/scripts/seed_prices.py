"""seed_prices.py — Gán giá tổng hợp cho 992 sản phẩm (chạy một lần).

Chiến lược định giá:
  - Dựa theo category name (parent hoặc child) → khoảng giá cơ bản
  - Brand premium ×1.3 cho Nike / Adidas / Puma
  - Thêm nhiễu ngẫu nhiên có hạt giống (seed) để giá thực tế và nhất quán
  - Làm tròn xuống bội số 10.000đ để trông tự nhiên

Chạy trong container:
    python scripts/seed_prices.py [--dry-run] [--reset]

Flags:
  --dry-run   In ra nhưng không ghi vào DB
  --reset     Đặt lại price=NULL cho tất cả sản phẩm (rollback)
"""
from __future__ import annotations

import argparse
import hashlib
import sys
from decimal import Decimal

# ---------------------------------------------------------------------------
# Bootstrap sys.path để import app models
# ---------------------------------------------------------------------------
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from sqlalchemy import create_engine, text, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.category import Category
from app.models.product import Product

# ---------------------------------------------------------------------------
# Bảng giá cơ bản (VNĐ) theo tên category (match case-insensitive substring)
# Thứ tự ưu tiên: specific → general
# ---------------------------------------------------------------------------

CATEGORY_PRICE_RANGES: list[tuple[str, int, int]] = [
    # Shoes — specific first
    ("sandal",          150_000,   550_000),
    ("flip",            100_000,   350_000),
    ("casual shoe",     450_000, 1_200_000),
    ("casual",          450_000, 1_100_000),
    ("sport",           700_000, 2_300_000),
    ("running",         800_000, 2_500_000),
    ("cricket",         900_000, 2_000_000),
    ("tennis",          900_000, 2_000_000),
    ("football",        800_000, 2_000_000),
    ("outdoor",         600_000, 1_800_000),
    ("shoe",            500_000, 1_800_000),  # generic shoe fallback
    # Clothing — specific first
    ("t-shirt",         180_000,   500_000),
    ("tshirt",          180_000,   500_000),
    ("polo",            250_000,   650_000),
    ("hoodie",          350_000,   900_000),
    ("sweatshirt",      350_000,   850_000),
    ("jacket",          550_000, 2_000_000),
    ("fleece",          400_000, 1_200_000),
    ("vest",            300_000,   900_000),
    ("track",           300_000,   800_000),
    ("jogger",          250_000,   700_000),
    ("short",           200_000,   550_000),
    ("shirt",           220_000,   650_000),
    ("clothing",        200_000,   700_000),  # generic clothing fallback
]

# Brand premium multiplier
BRAND_PREMIUM: dict[str, float] = {
    "nike":    1.35,
    "adidas":  1.30,
    "puma":    1.25,
    "reebok":  1.20,
    "new balance": 1.25,
    "converse": 1.15,
    "vans":    1.15,
    "under armour": 1.20,
}

# Fallback nếu không khớp category nào
DEFAULT_PRICE_RANGE = (200_000, 800_000)


def _deterministic_rand(seed_str: str, lo: int, hi: int) -> int:
    """Sinh số ngẫu nhiên [lo, hi] có hạt giống từ chuỗi (tái lập được)."""
    h = int(hashlib.md5(seed_str.encode()).hexdigest(), 16)
    return lo + (h % (hi - lo + 1))


def _get_price_range(category_name: str | None, parent_name: str | None) -> tuple[int, int]:
    """Trả về khoảng giá phù hợp nhất dựa vào tên category."""
    combined = " ".join(filter(None, [category_name, parent_name])).lower()
    for keyword, lo, hi in CATEGORY_PRICE_RANGES:
        if keyword in combined:
            return lo, hi
    return DEFAULT_PRICE_RANGE


def _get_brand_multiplier(product_name: str, canonical_text: str | None) -> float:
    text_lower = (product_name + " " + (canonical_text or "")).lower()
    for brand, mult in BRAND_PREMIUM.items():
        if brand in text_lower:
            return mult
    return 1.0


def seed_prices(session: Session, dry_run: bool = False) -> None:
    # Lấy tất cả products kèm category và parent
    products = (
        session.query(Product)
        .outerjoin(Category, Product.category_id == Category.id)
        .all()
    )

    # Map category_id → (name, parent_name)
    cats = {c.id: c for c in session.query(Category).all()}

    updated = 0
    skipped = 0
    total = len(products)

    print(f"[seed_prices] Tổng sản phẩm: {total} | dry_run={dry_run}")

    for p in products:
        cat = cats.get(p.category_id) if p.category_id else None
        parent = cats.get(cat.parent_id) if (cat and cat.parent_id) else None

        cat_name = cat.name if cat else None
        parent_name = parent.name if parent else None

        lo, hi = _get_price_range(cat_name, parent_name)
        mult = _get_brand_multiplier(p.name, p.canonical_text)

        # Áp dụng nhân hệ số brand
        lo_adj = int(lo * mult)
        hi_adj = int(hi * mult)

        # Sinh giá có hạt giống từ product ID (nhất quán, tái lập được)
        raw_price = _deterministic_rand(str(p.id), lo_adj, hi_adj)

        # Làm tròn xuống bội số 10.000đ
        price = (raw_price // 10_000) * 10_000
        price = max(price, 100_000)  # tối thiểu 100k

        if dry_run:
            print(
                f"  [DRY] {p.name[:50]:<50} | cat={cat_name or '?':<20} | "
                f"brand_mult={mult:.2f} | price={price:>12,}đ"
            )
        else:
            p.price = Decimal(str(price))
            updated += 1

    if not dry_run:
        session.commit()
        print(f"[seed_prices] ✅ Đã cập nhật giá cho {updated} sản phẩm (bỏ qua: {skipped}).")
    else:
        print(f"[seed_prices] DRY RUN hoàn tất — không ghi DB. ({total} sản phẩm đã kiểm tra)")


def reset_prices(session: Session) -> None:
    """Đặt lại price=NULL cho tất cả sản phẩm (rollback)."""
    result = session.execute(text("UPDATE products SET price = NULL"))
    session.commit()
    print(f"[seed_prices] 🔄 Đã reset price=NULL cho {result.rowcount} sản phẩm.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed synthetic prices for all products.")
    parser.add_argument("--dry-run", action="store_true", help="Không ghi vào DB, chỉ in kết quả")
    parser.add_argument("--reset", action="store_true", help="Đặt lại price=NULL (rollback)")
    args = parser.parse_args()

    engine = create_engine(settings.database_url, echo=False, pool_pre_ping=True)

    with Session(engine) as session:
        if args.reset:
            reset_prices(session)
        else:
            seed_prices(session, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
