"""Search endpoints — Image Search and Multimodal Search.

POST /api/v1/search/image
    Upload an image → SigLIP 2 Image Encoder → 768-dim embedding
    → pgvector cosine similarity search → Top-K products.

POST /api/v1/search/multimodal
    Upload an image + text query → SigLIP 2 (image + text encoders)
    → weighted fusion of embeddings → pgvector search → Top-K products.

Design constraints:
- Uploaded images are NEVER persisted. They are decoded in-memory,
  passed through the model, then discarded.
- Only product_image embeddings (embedding_type = 'image') are searched
  for Image Search and Multimodal Search.
- Accepted image MIME types: image/jpeg, image/png, image/webp.
- Maximum upload size is enforced by FastAPI's default request body limit
  (can be tuned via Starlette's max_upload_size if needed).
"""

from __future__ import annotations

from decimal import Decimal
from functools import lru_cache
import time
from typing import Annotated
from uuid import UUID

import io
from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile, status
from PIL import Image, UnidentifiedImageError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.api.deps import AdminUser, DBSession
from app.models.ai_search_settings import AiSearchSettings
from app.models.product import Product, ProductEmbedding, ProductImage
from app.models.category import Category
from app.schemas.search import (
    ImageSearchResponse,
    MultimodalSearchResponse,
    SearchResultItem,
    TextSearchResponse,
)
from app.schemas.ai_search_settings import AiSearchSettingsRead, AiSearchSettingsUpdate
from app.service import ai

router = APIRouter()

_ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}
_MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB
_DEFAULT_MODEL = ai.MODEL_ID
_DEFAULT_MIN_SIMILARITY = 0.70
_DEFAULT_MULTIMODAL_ALPHA = 0.50


def _get_ai_settings(db: Session) -> AiSearchSettings | None:
    return db.get(AiSearchSettings, 1)


def _effective_min_similarity(db: Session, requested_value: float | None) -> float:
    if requested_value is not None:
        return requested_value
    saved = _get_ai_settings(db)
    return saved.min_similarity if saved else _DEFAULT_MIN_SIMILARITY


def _effective_multimodal_alpha(db: Session, requested_value: float | None) -> float:
    if requested_value is not None:
        return requested_value
    saved = _get_ai_settings(db)
    return saved.multimodal_alpha if saved else _DEFAULT_MULTIMODAL_ALPHA


@router.get("/settings", response_model=AiSearchSettingsRead, summary="Get global AI search settings")
def get_ai_search_settings(db: DBSession) -> AiSearchSettingsRead:
    saved = _get_ai_settings(db)
    if saved:
        return AiSearchSettingsRead.model_validate(saved)
    return AiSearchSettingsRead(
        min_similarity=_DEFAULT_MIN_SIMILARITY,
        multimodal_alpha=_DEFAULT_MULTIMODAL_ALPHA,
    )


@router.put("/settings", response_model=AiSearchSettingsRead, summary="Update global AI search settings")
def update_ai_search_settings(payload: AiSearchSettingsUpdate, db: DBSession, _: AdminUser) -> AiSearchSettings:
    saved = _get_ai_settings(db)
    if saved is None:
        saved = AiSearchSettings(id=1, **payload.model_dump())
        db.add(saved)
    else:
        saved.min_similarity = payload.min_similarity
        saved.multimodal_alpha = payload.multimodal_alpha
    db.commit()
    db.refresh(saved)
    return saved


def _validate_image(upload: UploadFile) -> None:
    if upload.content_type not in _ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported image type '{upload.content_type}'. Accepted: jpeg, png, webp.",
        )


async def _read_image(upload: UploadFile) -> bytes:
    if upload.size is not None and upload.size > _MAX_IMAGE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Image exceeds the 10 MB size limit.",
        )

    content = bytearray()
    chunk_size = 1024 * 1024
    while chunk := await upload.read(chunk_size):
        content.extend(chunk)
        if len(content) > _MAX_IMAGE_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Image exceeds the 10 MB size limit.",
            )

    image_bytes = bytes(content)
    if not image_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty (0 bytes).",
        )

    try:
        with Image.open(io.BytesIO(image_bytes)) as img:
            img.verify()
            if img.format not in ("JPEG", "PNG", "WEBP"):
                raise HTTPException(
                    status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                    detail=f"Unsupported image format '{img.format}'. Accepted: JPEG, PNG, WEBP.",
                )
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is not a valid or readable image.",
        )

    return image_bytes


def _vector_search(
    db: Session,
    query_vector: list[float],
    top_k: int,
    model_name: str,
) -> list[SearchResultItem]:
    """Search product_embeddings (image type only) using cosine similarity.

    Returns up to top_k results ordered by descending similarity score.
    pgvector operator <=> computes cosine distance; score = 1 - distance.
    """
    vector_literal = f"'[{','.join(str(v) for v in query_vector)}]'::vector"

    raw_sql = text(f"""
        SELECT
            p.id          AS product_id,
            p.name        AS name,
            p.description AS description,
            p.gender      AS gender,
            p.color       AS color,
            p.price       AS price,
            c.name        AS category_name,
            pi_primary.image_url AS primary_image_url,
            1 - (pe.embedding <=> {vector_literal}) AS score
        FROM product_embeddings pe
        JOIN products p          ON p.id  = pe.product_id
        LEFT JOIN categories c   ON c.id  = p.category_id
        LEFT JOIN product_images pi_primary
            ON pi_primary.product_id = p.id
           AND pi_primary.is_primary = TRUE
        WHERE pe.embedding_type = 'image'
          AND pe.model_name     = :model_name
        ORDER BY pe.embedding <=> {vector_literal}
        LIMIT :top_k
    """)

    rows = db.execute(raw_sql, {"model_name": model_name, "top_k": top_k}).fetchall()

    return [
        SearchResultItem(
            product_id=row.product_id,
            name=row.name,
            description=row.description,
            gender=row.gender,
            color=row.color,
            price=row.price,
            category_name=row.category_name,
            primary_image_url=row.primary_image_url,
            score=float(row.score),
        )
        for row in rows
    ]


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------

@lru_cache(maxsize=1)
def _get_siglip2_encoder():
    from ai.embedding.siglip2_encoder import Siglip2Encoder
    return Siglip2Encoder()


@router.get(
    "/text",
    response_model=TextSearchResponse,
    summary="Semantic Text Search",
    description="Perform hybrid semantic text search using SigLIP 2 embeddings and pgvector.",
)
def text_semantic_search(
    db: DBSession,
    q: str = Query(min_length=1, max_length=255, description="Natural language search query"),
    top_k: int = Query(default=10, ge=1, le=50, description="Number of results to return"),
    category_id: UUID | None = Query(default=None, description="Optional category filter"),
    gender: str | None = Query(default=None, description="Optional gender filter"),
    color: str | None = Query(default=None, description="Optional color filter"),
    min_price: Decimal | None = Query(default=None, ge=0, description="Minimum price filter"),
    max_price: Decimal | None = Query(default=None, ge=0, description="Maximum price filter"),
    min_similarity: float | None = Query(default=None, ge=-1.0, le=1.0, description="Minimum cosine similarity threshold"),
    sort: str | None = Query(default=None, pattern="^(price_asc|price_desc)?$", description="Optional sort order"),
) -> TextSearchResponse:
    from ai.search.query_rules import parse_query
    from ai.search.semantic_search import normalize_search_query, semantic_search_products

    query_info = normalize_search_query(q)
    parsed_rules = parse_query(q)
    encoder = _get_siglip2_encoder()

    raw_results = semantic_search_products(
        db=db,
        encoder=encoder,
        query=q,
        limit=top_k,
        category_id=category_id,
        gender=gender,
        color=color,
        min_price=min_price,
        max_price=max_price,
        min_similarity=_effective_min_similarity(db, min_similarity),
        sort=sort,
    )

    results = [
        SearchResultItem(
            product_id=UUID(r["product_id"]),
            name=r["name"],
            description=None,
            gender=r["gender"],
            color=r["color"],
            price=Decimal(r["price"]) if r["price"] is not None else None,
            category_name=r["category"],
            primary_image_url=r["image_url"],
            score=max(0.0, min(1.0, float(r["similarity"]))),
        )
        for r in raw_results
    ]

    inferred_category = query_info.get("category")
    if not inferred_category and len(parsed_rules.categories) == 1:
        inferred_category = "Shoes" if parsed_rules.categories[0] == "giay" else "Clothing"

    return TextSearchResponse(
        query=q,
        inferred_category=inferred_category,
        inferred_color=color or query_info.get("color") or (parsed_rules.colors[0] if parsed_rules.colors else None),
        inferred_brand=query_info.get("brand"),
        is_in_scope=query_info.get("is_in_scope", True) and not parsed_rules.is_out_of_scope,
        results=results,
        top_k=top_k,
    )


@router.post(
    "/image",
    response_model=ImageSearchResponse,
    summary="Image Search",
    description=(
        "Upload a product image to find visually similar products. "
        "The image is processed in memory and never saved to the database."
    ),
)
async def image_search(
    db: DBSession,
    image: Annotated[UploadFile, File(description="Query image (jpeg / png / webp, max 10 MB)")],
    top_k: int = Query(default=10, ge=1, le=50, description="Number of results to return"),
    category_id: UUID | None = Query(default=None, description="Optional category filter"),
    gender: str | None = Query(default=None, description="Optional gender filter"),
    min_price: Decimal | None = Query(default=None, ge=0, description="Minimum price filter"),
    max_price: Decimal | None = Query(default=None, ge=0, description="Maximum price filter"),
    min_similarity: float | None = Query(default=None, ge=0.0, le=1.0, description="Optional override of the global similarity threshold"),
) -> ImageSearchResponse:
    _validate_image(image)
    image_bytes = await _read_image(image)

    from ai.search.image_search import image_search_products

    encoder = _get_siglip2_encoder()
    raw_results = image_search_products(
        db=db,
        encoder=encoder,
        image_bytes=image_bytes,
        limit=top_k,
        category_id=category_id,
        gender=gender,
        min_price=min_price,
        max_price=max_price,
        min_similarity=_effective_min_similarity(db, min_similarity),
    )

    results = [
        SearchResultItem(
            product_id=UUID(r["product_id"]),
            name=r["name"],
            description=None,
            gender=r["gender"],
            color=r["color"],
            price=Decimal(r["price"]) if r["price"] is not None else None,
            category_name=r["category"],
            primary_image_url=r["image_url"],
            score=max(0.0, min(1.0, float(r["similarity"]))),
        )
        for r in raw_results
    ]

    return ImageSearchResponse(results=results, top_k=top_k)


@router.get(
    "/similar/{product_id}",
    response_model=ImageSearchResponse,
    summary="Similar Products by Product ID",
    description="Find visually similar products using the product's stored SigLIP 2 image embedding.",
)
def similar_products(
    product_id: UUID,
    db: DBSession,
    top_k: int = Query(default=20, ge=1, le=50, description="Number of results to return"),
    min_similarity: float | None = Query(default=None, ge=0.0, le=1.0),
) -> ImageSearchResponse:
    product = db.get(Product, product_id)
    if product is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")

    from ai.search.image_search import similar_products_by_product_id

    threshold = min_similarity if min_similarity is not None else 0.50
    raw_results = similar_products_by_product_id(
        db=db,
        product_id=product_id,
        limit=top_k,
        min_similarity=threshold,
    )
    results = [
        SearchResultItem(
            product_id=UUID(r["product_id"]),
            name=r["name"],
            description=None,
            gender=r["gender"],
            color=r["color"],
            price=Decimal(r["price"]) if r["price"] is not None else None,
            category_name=r["category"],
            primary_image_url=r["image_url"],
            score=max(0.0, min(1.0, float(r["similarity"]))),
        )
        for r in raw_results
    ]
    return ImageSearchResponse(results=results, top_k=top_k)


@router.post(
    "/multimodal",
    response_model=MultimodalSearchResponse,
    summary="Multimodal Search (Image + Text)",
    description=(
        "Upload an image along with a text refinement query. "
        "The two embeddings are fused into a single query vector used "
        "to find products matching both the visual style and textual intent. "
        "The uploaded image is processed in memory and never saved."
    ),
)
async def multimodal_search(
    db: DBSession,
    image: Annotated[UploadFile, File(description="Query image (jpeg / png / webp, max 10 MB)")],
    text_query: Annotated[str, Form(min_length=1, max_length=512, description="Text refinement, e.g. 'white color, for running'")],
    top_k: int = Query(default=40, ge=1, le=100, description="Number of results to return"),
    image_weight: float | None = Query(default=None, ge=0.0, le=1.0, description="Optional override of the global image-weight setting"),
    category_id: UUID | None = Query(default=None, description="Optional category filter"),
    gender: str | None = Query(default=None, description="Optional gender filter"),
    color: str | None = Query(default=None, description="Optional color filter"),
    min_price: Decimal | None = Query(default=None, ge=0, description="Minimum price filter"),
    max_price: Decimal | None = Query(default=None, ge=0, description="Maximum price filter"),
    min_similarity: float | None = Query(default=None, ge=0.0, le=1.0, description="Optional override of the global similarity threshold"),
) -> MultimodalSearchResponse:
    _validate_image(image)
    image_bytes = await _read_image(image)

    from ai.search.multimodal_search import multimodal_search_products

    encoder = _get_siglip2_encoder()
    effective_image_weight = _effective_multimodal_alpha(db, image_weight)
    raw_results = multimodal_search_products(
        db=db,
        encoder=encoder,
        image_bytes=image_bytes,
        text_query=text_query,
        limit=top_k,
        image_weight=effective_image_weight,
        category_id=category_id,
        gender=gender,
        color=color,
        min_price=min_price,
        max_price=max_price,
        min_similarity=_effective_min_similarity(db, min_similarity),
    )

    results = [
        SearchResultItem(
            product_id=UUID(r["product_id"]),
            name=r["name"],
            description=None,
            gender=r["gender"],
            color=r["color"],
            price=Decimal(r["price"]) if r["price"] is not None else None,
            category_name=r["category"],
            primary_image_url=r["image_url"],
            score=max(0.0, min(1.0, float(r["similarity"]))),
        )
        for r in raw_results
    ]

    return MultimodalSearchResponse(
        text_query=text_query,
        image_weight=effective_image_weight,
        text_weight=round(1.0 - effective_image_weight, 4),
        results=results,
        top_k=top_k,
    )
