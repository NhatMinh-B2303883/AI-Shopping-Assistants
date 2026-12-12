"""Hybrid text search for products indexed with SigLIP 2 text embeddings.

The vector model supplies semantic ranking. Product type, brand, and color are parsed
from common English/Vietnamese aliases and applied as deterministic SQL filters
before ranking. This module does not create its own database session or load the
model per query.
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import case, not_, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from ai.embedding.siglip2_encoder import DEFAULT_MODEL_NAME, Siglip2Encoder
from app.models.category import Category
from app.models.product import Product, ProductEmbedding

from ai.search.query_normalization import _COLOR_FILTER_PATTERNS, normalize_search_query
from ai.search.query_rules import (
    COLOR_DB_PATTERNS,
    SUBTYPE_DB_PATTERNS,
    embedding_text,
    parse_query,
)


def semantic_search_products(
    db: Session,
    encoder: Siglip2Encoder,
    query: str,
    *,
    limit: int = 10,
    category_id: UUID | None = None,
    gender: str | None = None,
    color: str | None = None,
    min_price: Decimal | None = None,
    max_price: Decimal | None = None,
    min_similarity: float | None = None,
    sort: str | None = None,
    model_name: str = DEFAULT_MODEL_NAME,
) -> list[dict[str, Any]]:
    """Return hybrid results: inferred metadata filters, then vector ranking."""
    query = query.strip()
    if not query:
        raise ValueError("Search query must not be empty.")
    if not 1 <= limit <= 100:
        raise ValueError("limit must be between 1 and 100.")
    if min_similarity is not None and not -1.0 <= min_similarity <= 1.0:
        raise ValueError("min_similarity must be between -1.0 and 1.0.")
    if min_price is not None and max_price is not None and min_price > max_price:
        raise ValueError("min_price cannot be greater than max_price.")

    query_info = normalize_search_query(query)
    parsed_rules = parse_query(query)
    if not query_info.get("is_in_scope", True) or parsed_rules.is_out_of_scope:
        return []

    normalized_query = query_info["normalized_query"] or query
    rule_embedding_text = embedding_text(parsed_rules, normalized_query)
    encoder_query = rule_embedding_text if normalized_query == query else normalized_query
    query_vector = encoder.encode_texts([encoder_query])[0]
    if len(query_vector) != 768:
        raise ValueError(f"Expected a 768-dimensional query vector, got {len(query_vector)}.")

    distance_expr = ProductEmbedding.embedding.cosine_distance(query_vector)
    stmt = (
        select(Product, distance_expr.label("cosine_distance"))
        .join(ProductEmbedding, ProductEmbedding.product_id == Product.id)
        .options(joinedload(Product.category), selectinload(Product.images))
        .where(
            ProductEmbedding.embedding_type == "text",
            ProductEmbedding.product_image_id.is_(None),
            ProductEmbedding.model_name == model_name,
        )
    )

    if category_id is not None:
        cat_ids = select(Category.id).where(or_(Category.id == category_id, Category.parent_id == category_id))
        stmt = stmt.where(Product.category_id.in_(cat_ids))

    inferred_category = query_info["category"]
    is_sandal_query = query_info.get("is_sandal_query", False) or ("sandal" in parsed_rules.subtypes)

    if inferred_category is None and len(parsed_rules.categories) == 1:
        inferred_category = "Shoes" if parsed_rules.categories[0] == "giay" else "Clothing"

    if inferred_category is not None:
        if inferred_category == "Shoes" and not is_sandal_query:
            # Người dùng tìm GIÀY nói chung -> Chỉ lấy Casual Shoes và Sports Shoes, LOẠI BỎ Sandals
            stmt = stmt.where(
                Product.category.has(
                    or_(
                        Category.name.ilike("Casual Shoes"),
                        Category.name.ilike("Sports Shoes"),
                    )
                )
            )
        else:
            stmt = stmt.where(
                Product.category.has(
                    or_(
                        Category.name.ilike(inferred_category),
                        Category.parent.has(Category.name.ilike(inferred_category)),
                    )
                )
            )

    # 1. Lọc màu sắc: Hỗ trợ cả màu cụ thể và nhóm màu trừu tượng (Dark/Light)
    effective_color = color.strip() if (color and color.strip()) else query_info.get("color")
    if effective_color:
        patterns = _COLOR_FILTER_PATTERNS.get(effective_color.title(), (effective_color.lower(),))
        stmt = stmt.where(or_(*(Product.color.ilike(f"%{pattern}%") for pattern in patterns)))

    # 2. Strict Brand Filter: Nếu người dùng nêu đích danh thương hiệu, chỉ trả về đúng thương hiệu đó
    inferred_brand = query_info.get("brand")
    if inferred_brand is not None:
        stmt = stmt.where(
            or_(
                Product.name.ilike(f"%{inferred_brand}%"),
                Product.canonical_text.ilike(f"%{inferred_brand}%"),
            )
        )

    # 3. Lọc cổ cao / cổ thấp (High-top / Low-top)
    is_high_top = query_info.get("is_high_top", False)
    is_low_top = query_info.get("is_low_top", False)

    if is_high_top:
        # Loại trừ Sandals, lọc ra các mẫu High/Mid/Chukka/Boot
        stmt = stmt.where(Product.category.has(Category.name != "Sandals"))
        stmt = stmt.where(
            or_(
                Product.name.ilike("%High%"),
                Product.name.ilike("%Mid%"),
                Product.name.ilike("%Chukka%"),
                Product.name.ilike("%Boot%"),
            )
        )
    elif is_low_top:
        # Loại trừ Sandals và loại bỏ các mẫu High/Mid/Boot
        stmt = stmt.where(Product.category.has(Category.name != "Sandals"))
        stmt = stmt.where(
            not_(or_(
                Product.name.ilike("%High%"),
                Product.name.ilike("%Mid%"),
                Product.name.ilike("%Boot%"),
            ))
        )

    if gender is not None:
        stmt = stmt.where(Product.gender.ilike(gender.strip()))
    elif parsed_rules.gender == "nam":
        stmt = stmt.where(Product.gender.ilike("Men"))
    elif parsed_rules.gender == "nu":
        stmt = stmt.where(Product.gender.ilike("Women"))

    effective_min_price = min_price if min_price is not None else (
        Decimal(parsed_rules.price_min) if parsed_rules.price_min is not None else None
    )
    effective_max_price = max_price if max_price is not None else (
        Decimal(parsed_rules.price_max) if parsed_rules.price_max is not None else None
    )

    if effective_min_price is not None:
        stmt = stmt.where(Product.price >= effective_min_price)
    if effective_max_price is not None:
        stmt = stmt.where(Product.price <= effective_max_price)
    if min_similarity is not None:
        stmt = stmt.where(distance_expr <= 1.0 - min_similarity)

    keywords = query_info.get("keywords") or []
    is_solid = query_info.get("is_solid", False)
    is_slip_on = query_info.get("is_slip_on", False)

    order_clauses = []

    # 4. Ưu tiên sản phẩm trơn / không họa tiết (Solid)
    if is_solid:
        solid_boost = case(
            (Product.name.ilike("%Solid%"), 0),
            (or_(Product.name.ilike("%Printed%"), Product.name.ilike("%Stripes%"), Product.name.ilike("%Graphic%")), 2),
            else_=1,
        )
        order_clauses.append(solid_boost.asc())

    # 5. Ưu tiên sản phẩm lười / không dây (Slip-on / Canvas / Loafer)
    if is_slip_on:
        slip_boost = case(
            (or_(
                Product.name.ilike("%Slip On%"),
                Product.name.ilike("%Slip-On%"),
                Product.name.ilike("%Loafer%"),
                Product.name.ilike("%Canvas%"),
                Product.name.ilike("%Slipper%"),
            ), 0),
            else_=1,
        )
        order_clauses.append(slip_boost.asc())

    if sort == "price_asc":
        order_clauses.append(Product.price.asc().nullslast())
        order_clauses.append(distance_expr.asc())
        order_clauses.append(Product.name.asc())
    elif sort == "price_desc":
        order_clauses.append(Product.price.desc().nullslast())
        order_clauses.append(distance_expr.asc())
        order_clauses.append(Product.name.asc())
    else:
        # 6. Lọc mềm theo loại con (subtype) từ query_rules
        if parsed_rules.subtypes:
            subtype_patterns = [
                pat
                for sub in parsed_rules.subtypes
                for pat in SUBTYPE_DB_PATTERNS.get(sub, ())
            ]
            if subtype_patterns:
                sub_conds = [
                    or_(
                        Product.name.ilike(f"%{pat}%"),
                        Product.category.has(Category.name.ilike(f"%{pat}%")),
                    )
                    for pat in subtype_patterns
                ]
                order_clauses.append(case((or_(*sub_conds), 0), else_=1).asc())

        # 7. Lọc mềm theo màu sắc từ query_rules (khi chưa lọc cứng màu)
        if not effective_color and parsed_rules.colors:
            color_patterns = [
                pat
                for cname in parsed_rules.colors
                for pat in COLOR_DB_PATTERNS.get(cname, ())
            ]
            if color_patterns:
                col_conds = [Product.color.ilike(f"%{pat}%") for pat in color_patterns]
                order_clauses.append(case((or_(*col_conds), 0), else_=1).asc())

        if keywords:
            kw_conditions = [Product.name.ilike(f"%{kw}%") for kw in keywords]
            kw_match = case(
                (or_(*kw_conditions), 0),
                else_=1,
            )
            order_clauses.append(kw_match.asc())

        order_clauses.append(distance_expr.asc())
        order_clauses.append(Product.name.asc())

    stmt = stmt.order_by(*order_clauses).limit(limit)
    rows = db.execute(stmt).all()
    results: list[dict[str, Any]] = []

    for product, raw_distance in rows:
        distance = float(raw_distance)
        primary_image = next(
            (image for image in product.images if image.is_primary),
            product.images[0] if product.images else None,
        )
        results.append(
            {
                "product_id": str(product.id),
                "external_id": product.external_id,
                "name": product.name,
                "category": product.category.name if product.category else None,
                "gender": product.gender,
                "color": product.color,
                "price": str(product.price) if product.price is not None else None,
                "image_url": primary_image.image_url if primary_image else None,
                "distance": distance,
                "similarity": 1.0 - distance,
            }
        )
    return results
