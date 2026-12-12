from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class BuyerProfileRead(BaseModel):
    buyer_name: str
    phone: str
    address: str
    email: str


class CheckoutCartItem(BaseModel):
    product_id: UUID
    quantity: int = Field(ge=1, le=99)


class PaymentSessionCreate(BaseModel):
    buyer_name: str = Field(min_length=1, max_length=120)
    buyer_phone: str = Field(min_length=6, max_length=30)
    buyer_email: str | None = Field(default=None, max_length=254)
    shipping_address: str = Field(min_length=3, max_length=500)
    note: str | None = Field(default=None, max_length=1000)
    voucher_code: str | None = Field(default=None, max_length=50)
    items: list[CheckoutCartItem] = Field(min_length=1)


class PaymentSessionRead(BaseModel):
    session_id: str
    order_code: str
    status: str
    buyer_name: str
    subtotal_amount: Decimal
    discount_amount: Decimal
    total_amount: Decimal
    item_count: int
    order_id: UUID | None = None
    paid_at: datetime | None = None


class PaymentConfirmResponse(BaseModel):
    status: str
    order_id: UUID
    order_code: str
    total_amount: Decimal
    paid_at: datetime


class OrderCancelRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=500)


class OrderItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    product_id: UUID | None
    product_name: str
    product_image_url: str | None
    unit_price: Decimal
    quantity: int
    line_total: Decimal


class OrderRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    order_code: str
    is_guest: bool
    buyer_name: str
    buyer_phone: str
    buyer_email: str | None
    shipping_address: str
    note: str | None
    subtotal_amount: Decimal
    discount_amount: Decimal
    voucher_code: str | None
    total_amount: Decimal
    payment_method: str
    payment_status: str = "PENDING"
    invoice_number: str | None = None
    sepay_transaction_id: str | None = None
    status: str
    paid_at: datetime | None
    cancelled_at: datetime | None
    cancel_reason: str | None
    created_at: datetime
    items: list[OrderItemRead]


class OrderListResponse(BaseModel):
    items: list[OrderRead]
    total: int
    limit: int
    offset: int


class SalesPeriodSummary(BaseModel):
    order_count: int
    revenue: Decimal


class TopSellingProductRead(BaseModel):
    product_id: UUID | None
    product_name: str
    product_image_url: str | None
    quantity_sold: int
    revenue: Decimal


class CancellationReasonStatisticRead(BaseModel):
    reason: str
    order_count: int
    percentage: float


class AdminSalesStatisticsRead(BaseModel):
    start_month: str
    end_month: str
    period_summary: SalesPeriodSummary
    cancelled_orders: int
    cancellation_reason_distribution: list[CancellationReasonStatisticRead]
    top_products: list[TopSellingProductRead]
    cancelled_order_details: list[OrderRead]


class SePayCheckoutResponse(BaseModel):
    action_url: str
    fields: dict[str, str]
    order_id: UUID
    invoice_number: str
