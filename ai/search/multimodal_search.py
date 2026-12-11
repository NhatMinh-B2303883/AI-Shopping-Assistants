"""Multimodal search: fuse image + text embeddings for product retrieval.

Given raw image bytes and a text refinement query, this module encodes each
modality independently using the SigLIP 2 encoder, then combines them via
weighted late fusion:

    v_fused = α · v_image + (1 − α) · v_text      (L2-normalised)

The fused vector is used to query pgvector (cosine distance) against product
image embeddings, returning products that match both the visual style and the
textual intent.

Pre-filtering for metadata (price range, category, color, gender, brand) is
enforced in PostgreSQL before vector distance ranking, ensuring exact business
constraints are satisfied while retrieving top-k highest similarity items.
"""
from __future__ import annotations

import io
import math
from decimal import Decimal
from typing import Any
from uuid import UUID

from PIL import Image
from sqlalchemy import not_, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from ai.embedding.siglip2_encoder import DEFAULT_MODEL_NAME, Siglip2Encoder
from ai.search.query_normalization import (
    _COLOR_FILTER_PATTERNS,
    normalize_search_query,
)
from app.models.category import Category
from app.models.product import Product, ProductEmbedding, ProductImage

DEFAULT_MIN_SIMILARITY: float = 0.50  # Ngưỡng tương đồng mặc định 50% cho Multimodal Fusion


def _l2_normalize(vec: list[float]) -> list[float]:
    """Return a unit-length copy of *vec* (L2 normalisation)."""
    norm = math.sqrt(sum(v * v for v in vec))
    if norm == 0.0:
        return vec
    return [v / norm for v in vec]


def _fuse_vectors(
    image_vector: list[float],
    text_vector: list[float],
    image_weight: float,
) -> list[float]:
    """Weighted late fusion of two L2-normalised vectors.

    ``image_weight`` (α) controls the blend:
    - α = 1.0  → pure image search
    - α = 0.0  → pure text search
    - α = 0.5  → equal blend (default)

    The result is L2-normalised so that cosine distance remains meaningful.
    """
    if not 0.0 <= image_weight <= 1.0:
        raise ValueError("image_weight (α) must be between 0.0 and 1.0.")
    if len(image_vector) != len(text_vector):
        raise ValueError(
            f"Vector dimension mismatch: image={len(image_vector)}, "
            f"text={len(text_vector)}."
        )

    text_weight = 1.0 - image_weight
    fused = [
        image_weight * iv + text_weight * tv
        for iv, tv in zip(image_vector, text_vector)
    ]
    return _l2_normalize(fused)


def multimodal_search_products(
    db: Session,
    encoder: Siglip2Encoder,
    image_bytes: bytes,
    text_query: str,
    *,
    limit: int = 40,
    image_weight: float = 0.5,
    category_id: UUID | None = None,
    gender: str | None = None,
    color: str | None = None,
    min_price: Decimal | None = None,
    max_price: Decimal | None = None,
    min_similarity: float | None = DEFAULT_MIN_SIMILARITY,
    model_name: str = DEFAULT_MODEL_NAME,
) -> list[dict[str, Any]]:
    """Find products matching both a query image and a text refinement.

    The uploaded image and text query are each encoded into 768-dim vectors
    by SigLIP 2, then combined via weighted late fusion before querying
    pgvector. Optional metadata filters (category, color, gender, price range)
    are applied in PostgreSQL before vector ranking.
    """
    # --- Validate inputs ---
    if not image_bytes:
        raise ValueError("Image bytes must not be empty.")
    text_query = text_query.strip()
    if not text_query:
        raise ValueError("Text query must not be empty.")
    if not 1 <= limit <= 100:
        raise ValueError("limit must be between 1 and 100.")
    if not 0.0 <= image_weight <= 1.0:
        raise ValueError("image_weight must be between 0.0 and 1.0.")
    if min_similarity is None:
        min_similarity = DEFAULT_MIN_SIMILARITY
    if not -1.0 <= min_similarity <= 1.0:
        raise ValueError("min_similarity must be between -1.0 and 1.0.")
    if min_price is not None and max_price is not None and min_price > max_price:
        raise ValueError("min_price cannot be greater than max_price.")

    # --- Chuẩn hóa câu text query bằng bộ quy tắc thông minh ---
    query_info = normalize_search_query(text_query)
    normalized_text = query_info["normalized_query"]

    # --- Encode image ---
    try:
        pil_image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    except Exception as exc:
        raise ValueError(f"Cannot decode query image: {exc}") from exc

    image_vector = encoder.encode_images([pil_image])[0]
    pil_image.close()

    # --- Encode normalized text ---
    text_vector = encoder.encode_texts([normalized_text])[0]

    # --- Validate dimensions ---
    if len(image_vector) != 768 or len(text_vector) != 768:
        raise ValueError(
            f"Expected 768-dim vectors, got image={len(image_vector)}, text={len(text_vector)}."
        )

    # --- Weighted late fusion + L2 normalisation ---
    query_vector = _fuse_vectors(image_vector, text_vector, image_weight)

    # --- Build pgvector cosine distance query on image embeddings ---
    distance_expr = ProductEmbedding.embedding.cosine_distance(query_vector)
    stmt = (
        select(Product, distance_expr.label("cosine_distance"))
        .join(ProductEmbedding, ProductEmbedding.product_id == Product.id)
        .options(joinedload(Product.category), selectinload(Product.images))
        .where(
            ProductEmbedding.embedding_type == "image",
            ProductEmbedding.product_image_id.is_not(None),
            ProductEmbedding.model_name == model_name,
        )
    )

    # --- 1. Lọc Danh mục (Category) ---
    if category_id is not None:
        cat_ids = select(Category.id).where(or_(Category.id == category_id, Category.parent_id == category_id))
        stmt = stmt.where(Product.category_id.in_(cat_ids))
    else:
        inferred_category = query_info.get("category")
        is_sandal_query = query_info.get("is_sandal_query", False)
        if inferred_category is not None:
            if inferred_category == "Shoes" and not is_sandal_query:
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

    # --- 2. Lọc Màu sắc (Color): Ưu tiên param trực tiếp, sau đó tới suy luận từ text ---
    target_color = color.strip() if (color and color.strip()) else query_info.get("color")
    if target_color:
        c_lower = target_color.lower()
        if c_lower in _COLOR_FILTER_PATTERNS:
            patterns = _COLOR_FILTER_PATTERNS[c_lower]
            stmt = stmt.where(or_(*[Product.color.ilike(f"%{pat}%") for pat in patterns]))
        else:
            stmt = stmt.where(Product.color.ilike(f"%{target_color}%"))

    # --- 3. Lọc Thương hiệu (Brand): nếu có tên hãng trong text query ---
    brand = query_info.get("brand")
    if brand:
        stmt = stmt.where(Product.name.ilike(f"%{brand}%"))

    # --- 4. Lọc Kiểu dáng giày cổ cao / cổ thấp (High-top / Low-top) ---
    if query_info.get("is_high_top"):
        stmt = stmt.where(Product.category.has(Category.name != "Sandals"))
        stmt = stmt.where(
            or_(
                Product.name.ilike("%High%"),
                Product.name.ilike("%Mid%"),
                Product.name.ilike("%Chukka%"),
                Product.name.ilike("%Boot%"),
            )
        )
    elif query_info.get("is_low_top"):
        stmt = stmt.where(Product.category.has(Category.name != "Sandals"))
        stmt = stmt.where(
            not_(
                or_(
                    Product.name.ilike("%High%"),
                    Product.name.ilike("%Mid%"),
                    Product.name.ilike("%Boot%"),
                )
            )
        )

    # --- 5. Lọc Giới tính (Gender) ---
    if gender is not None and gender.strip():
        stmt = stmt.where(Product.gender.ilike(gender.strip()))

    # --- 6. Lọc Khoảng giá (Price range) ---
    if min_price is not None:
        stmt = stmt.where(Product.price >= min_price)
    if max_price is not None:
        stmt = stmt.where(Product.price <= max_price)

    # --- 7. Ngưỡng tương đồng (Min Similarity) thích ứng thông minh ---
    if min_similarity is not None:
        # Khi có biến đổi màu sắc (target_color từ text query hoặc bộ lọc phụ),
        # cosine similarity tự nhiên sẽ giảm xuống vùng 0.50 - 0.68 do khác biệt lớn về kênh màu thị giác.
        # Hệ thống tự động nới lỏng ngưỡng xuống tối đa 0.40 để bảo đảm lấy được các sản phẩm chuẩn kiểu dáng khác màu.
        if target_color:
            effective_min_sim = min(min_similarity, 0.40)
        else:
            effective_min_sim = min(min_similarity, 0.50)
        stmt = stmt.where(distance_expr <= 1.0 - effective_min_sim)

    # Sắp xếp theo khoảng cách Cosine nhỏ nhất (độ tương đồng cao nhất)
    stmt = stmt.order_by(distance_expr.asc(), Product.name.asc()).limit(limit)
    rows = db.execute(stmt).all()

    # --- Build result dicts ---
    results: list[dict[str, Any]] = []
    for product, raw_distance in rows:
        distance = float(raw_distance)
        primary_image = next(
            (img for img in product.images if img.is_primary),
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
