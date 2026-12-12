from fastapi import APIRouter

from app.api.v1.endpoints import auth, camera, categories, payments, products, search

api_router = APIRouter()
api_router.include_router(auth.router, prefix="/auth", tags=["authentication"])
api_router.include_router(categories.router, prefix="/categories", tags=["categories"])
api_router.include_router(products.router, prefix="/products", tags=["products"])
api_router.include_router(search.router, prefix="/search", tags=["AI search"])
api_router.include_router(camera.router, prefix="/camera", tags=["camera sync"])
api_router.include_router(payments.router, prefix="/payments", tags=["payments & orders"])
api_router.include_router(payments.ipn_router, prefix="/payment", tags=["sepay ipn"])
