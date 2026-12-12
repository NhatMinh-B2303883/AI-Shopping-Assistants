from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pathlib import Path
from fastapi.staticfiles import StaticFiles

from app.api.v1.endpoints.payments import ipn_router as sepay_ipn_router
from app.api.v1.router import api_router
from app.core.config import settings


def create_application() -> FastAPI:
    app = FastAPI(title=settings.app_name, version="0.1.0")
    
    # Full-resolution catalog images (product detail / zoom).
    CATALOG_IMAGES_DIR = Path("/data/products/images")
    if CATALOG_IMAGES_DIR.is_dir():
        app.mount(
            "/catalog-images",
            StaticFiles(directory=str(CATALOG_IMAGES_DIR)),
            name="catalog-images",
        )

    # Web-optimized catalog images (product cards / lists).
    CATALOG_IMAGES_WEB_DIR = Path("/data/products/images_web")
    if CATALOG_IMAGES_WEB_DIR.is_dir():
        app.mount(
            "/catalog-images-web",
            StaticFiles(directory=str(CATALOG_IMAGES_WEB_DIR)),
            name="catalog-images-web",
        )

    # Thư mục ảnh tải lên từ Admin Dashboard
    UPLOADS_DIR = Path("/app/uploads")
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    app.mount(
        "/uploads",
        StaticFiles(directory=str(UPLOADS_DIR)),
        name="uploads",
    )

    cors_origins = settings.cors_origins_list
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.\d+\.\d+\.\d+)(:\d+)?$",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_router, prefix=settings.api_v1_prefix)
    app.include_router(sepay_ipn_router, prefix="/payment", tags=["sepay ipn"])

    @app.get("/health", tags=["health"])
    def health_check() -> dict[str, str]:
        return {"status": "ok"}

    return app


app = create_application()
