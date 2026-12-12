import base64
from decimal import Decimal
import io
from pathlib import Path
import urllib.request
import uuid
from uuid import UUID

from fastapi import APIRouter, File, HTTPException, Query, UploadFile, status
from PIL import Image
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import selectinload

from app.api.deps import AdminUser, DBSession
from app.api.v1.endpoints.search import _get_siglip2_encoder
from app.models.category import Category
from app.models.product import Product, ProductEmbedding, ProductImage
from app.schemas.product import (
    FilterFacetsResponse,
    PriceRange,
    ProductCreate,
    ProductListResponse,
    ProductOverviewMetrics,
    ProductRead,
    ProductUpdate,
)

router = APIRouter()


def product_query():
    return select(Product).options(selectinload(Product.images), selectinload(Product.category))


def descendant_category_ids(category_id: UUID):
    """Return a recursive CTE containing the chosen category and all descendants."""
    category_tree = select(Category.id).where(Category.id == category_id).cte(name="category_tree", recursive=True)
    child_categories = Category.__table__.alias("child_categories")
    return category_tree.union_all(
        select(child_categories.c.id).where(child_categories.c.parent_id == category_tree.c.id)
    )


def get_product_or_404(product_id: UUID, db: DBSession) -> Product:
    product = db.scalar(product_query().where(Product.id == product_id))
    if product is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")
    return product


def replace_images(product: Product, image_payloads: list) -> None:
    product.images.clear()
    has_primary = any(image.is_primary for image in image_payloads)
    for index, image in enumerate(image_payloads):
        product.images.append(ProductImage(image_url=str(image.image_url), is_primary=image.is_primary or (index == 0 and not has_primary)))


MODEL_NAME = "google/siglip2-base-patch16-256"


def build_canonical_text(product: Product, category_name: str = "") -> str:
    """Build the searchable text representation used for a product text vector."""
    parts = [product.name.strip()]
    for value in (product.gender, product.color, category_name, product.description):
        if value and str(value).strip():
            parts.append(str(value).strip())
    return " ".join(parts)


def load_product_image(image_url: str) -> Image.Image | None:
    """Load one product image for embedding generation without persisting a copy."""
    url_str = image_url.strip()
    if url_str.startswith("data:image/"):
        _, encoded = url_str.split(",", 1)
        return Image.open(io.BytesIO(base64.b64decode(encoded))).convert("RGB")
    if url_str.startswith("/uploads/"):
        path = Path("/app/uploads") / Path(url_str).name
        return Image.open(path).convert("RGB") if path.is_file() else None
    if url_str.startswith("/catalog-images/"):
        path = Path("/data/products/images") / Path(url_str).name
        return Image.open(path).convert("RGB") if path.is_file() else None
    if url_str.startswith("/catalog-images-web/"):
        path = Path("/data/products/images_web") / Path(url_str).name
        return Image.open(path).convert("RGB") if path.is_file() else None
    if url_str.startswith(("http://", "https://")):
        request = urllib.request.Request(url_str, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(request, timeout=6) as response:
            return Image.open(io.BytesIO(response.read())).convert("RGB")
    return None


def regenerate_product_embeddings(
    product: Product,
    db: DBSession,
    include_images: bool = True,
) -> None:
    """Replace SigLIP 2 vectors for a product in the same DB transaction.

    Text is indexed once per product. Image embeddings are regenerated when
    images change (or on product creation).
    """
    encoder = _get_siglip2_encoder()
    if include_images:
        db.execute(delete(ProductEmbedding).where(ProductEmbedding.product_id == product.id))
        db.flush()
    else:
        db.execute(
            delete(ProductEmbedding).where(
                ProductEmbedding.product_id == product.id,
                ProductEmbedding.embedding_type == "text",
            )
        )
        db.flush()

    db.add(ProductEmbedding(
        product_id=product.id,
        product_image_id=None,
        embedding_type="text",
        embedding=encoder.encode_texts([product.canonical_text or product.name])[0],
        model_name=MODEL_NAME,
    ))

    if not include_images:
        return

    for product_image in product.images:
        image = load_product_image(product_image.image_url)
        if image is None:
            raise ValueError(f"Không đọc được ảnh sản phẩm: {product_image.image_url}")
        try:
            vector = encoder.encode_images([image])[0]
        finally:
            image.close()
        db.add(ProductEmbedding(
            product_id=product.id,
            product_image_id=product_image.id,
            embedding_type="image",
            embedding=vector,
            model_name=MODEL_NAME,
        ))


@router.post("/upload-image", summary="Upload Product Image")
async def upload_product_image(file: UploadFile = File(...), _: AdminUser = None) -> dict[str, str]:
    """Tải ảnh sản phẩm lên máy chủ từ Admin Dashboard."""
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Chỉ chấp nhận file hình ảnh (JPEG, PNG, WEBP).")

    ext = Path(file.filename or "image.jpg").suffix or ".jpg"
    filename = f"{uuid.uuid4().hex}{ext}"
    dest = Path("/app/uploads") / filename
    dest.parent.mkdir(parents=True, exist_ok=True)

    content = await file.read()
    with open(dest, "wb") as f:
        f.write(content)

    return {"image_url": f"/uploads/{filename}"}


@router.get("", response_model=ProductListResponse)
def list_products(
    db: DBSession,
    q: str | None = Query(default=None, min_length=1, max_length=255),
    category_id: UUID | None = None,
    gender: str | None = None,
    color: str | None = None,
    min_price: Decimal | None = Query(default=None, ge=0),
    max_price: Decimal | None = Query(default=None, ge=0),
    sort: str = Query(default="price_asc", pattern="^(newest|price_asc|price_desc)$"),
    limit: int = Query(default=24, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> ProductListResponse:
    statement = select(Product)
    if q:
        term = f"%{q.strip()}%"
        statement = statement.where(or_(Product.name.ilike(term), Product.description.ilike(term)))
    if category_id:
        category_tree = descendant_category_ids(category_id)
        statement = statement.where(Product.category_id.in_(select(category_tree.c.id)))
    if gender:
        statement = statement.where(Product.gender.ilike(gender.strip()))
    if color:
        statement = statement.where(Product.color.ilike(color.strip()))
    if min_price is not None:
        statement = statement.where(Product.price >= min_price)
    if max_price is not None:
        statement = statement.where(Product.price <= max_price)

    total = db.scalar(select(func.count()).select_from(statement.order_by(None).subquery())) or 0
    order_by = {
        "newest": Product.created_at.desc(),
        "price_asc": Product.price.asc().nullslast(),
        "price_desc": Product.price.desc().nullslast(),
    }[sort]
    items_statement = statement.options(selectinload(Product.images), selectinload(Product.category))
    items = list(db.scalars(items_statement.order_by(order_by).limit(limit).offset(offset)).unique())
    return ProductListResponse(items=items, total=total, limit=limit, offset=offset)


@router.get("/filters", response_model=FilterFacetsResponse)
def get_product_filters(db: DBSession) -> FilterFacetsResponse:
    colors = list(
        db.scalars(select(Product.color).distinct().where(Product.color.is_not(None)).order_by(Product.color))
    )
    genders = list(
        db.scalars(select(Product.gender).distinct().where(Product.gender.is_not(None)).order_by(Product.gender))
    )
    price_min, price_max = db.execute(select(func.min(Product.price), func.max(Product.price))).one()
    return FilterFacetsResponse(colors=colors, genders=genders, price=PriceRange(min=price_min, max=price_max))


@router.get("/metrics", response_model=ProductOverviewMetrics)
def get_product_overview_metrics(db: DBSession) -> ProductOverviewMetrics:
    """Return live catalog and text-vector coverage for dashboard displays."""
    total_products = db.scalar(select(func.count(Product.id))) or 0
    vectorized_products = db.scalar(
        select(func.count(func.distinct(ProductEmbedding.product_id))).where(
            ProductEmbedding.embedding_type == "text"
        )
    ) or 0
    return ProductOverviewMetrics(
        total_products=int(total_products),
        vectorized_products=int(vectorized_products),
    )


@router.get("/{product_id}", response_model=ProductRead)
def get_product(product_id: UUID, db: DBSession) -> Product:
    return get_product_or_404(product_id, db)


@router.post("", response_model=ProductRead, status_code=status.HTTP_201_CREATED)
def create_product(payload: ProductCreate, db: DBSession, _: AdminUser) -> Product:
    """Tạo sản phẩm mới và TỰ ĐỘNG sinh 2 vector nhúng (Text + Image) bằng SigLIP 2."""
    if payload.category_id and db.get(Category, payload.category_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")

    product = Product(
        name=payload.name.strip(),
        description=payload.description,
        category_id=payload.category_id,
        gender=payload.gender,
        color=payload.color,
        price=payload.price,
        stock_quantity=payload.stock_quantity,
        external_id=payload.external_id.strip() if payload.external_id else None,
        canonical_text=payload.canonical_text.strip() if payload.canonical_text else None,
    )
    replace_images(product, payload.images)
    db.add(product)
    try:
        db.flush()
        category = db.get(Category, product.category_id) if product.category_id else None
        category_name = category.name if category else ""
        product.canonical_text = product.canonical_text or build_canonical_text(product, category_name)
        regenerate_product_embeddings(product, db, include_images=payload.images is not None)
        db.commit()
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Không thể tạo vector AI cho sản phẩm: {exc}",
        ) from exc

    return get_product_or_404(product.id, db)


@router.patch("/{product_id}", response_model=ProductRead)
def update_product(product_id: UUID, payload: ProductUpdate, db: DBSession, _: AdminUser) -> Product:
    product = get_product_or_404(product_id, db)
    if payload.category_id and db.get(Category, payload.category_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")
    for field in (
        "name",
        "description",
        "category_id",
        "gender",
        "color",
        "price",
        "stock_quantity",
        "external_id",
        "canonical_text",
    ):
        if field in payload.model_fields_set:
            value = getattr(payload, field)
            if field in ("name", "external_id") and isinstance(value, str):
                value = value.strip() or None
            setattr(product, field, value)
    if payload.images is not None:
        replace_images(product, payload.images)
    try:
        db.flush()
        # Nếu Admin không nhập canonical_text riêng, xây lại từ dữ liệu mới nhất.
        # Điều này bảo đảm tên, màu, giới tính, danh mục hay mô tả sửa đổi đều
        # xuất hiện trong vector text mới.
        if "canonical_text" in payload.model_fields_set:
            product.canonical_text = product.canonical_text.strip() if product.canonical_text else None
        if not product.canonical_text or any(
            field in payload.model_fields_set
            for field in ("name", "description", "category_id", "gender", "color")
        ):
            category = db.get(Category, product.category_id) if product.category_id else None
            category_name = category.name if category else ""
            product.canonical_text = build_canonical_text(product, category_name)
        regenerate_product_embeddings(product, db, include_images=payload.images is not None)
        db.commit()
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Không thể tái tạo vector AI cho sản phẩm: {exc}",
        ) from exc
    return get_product_or_404(product.id, db)


@router.delete("/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_product(product_id: UUID, db: DBSession, _: AdminUser) -> None:
    product = get_product_or_404(product_id, db)
    db.delete(product)
    db.commit()
