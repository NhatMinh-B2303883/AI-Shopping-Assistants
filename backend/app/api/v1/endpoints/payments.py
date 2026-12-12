"""Mock QR Payment Relay & Order History Endpoints."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
import html
import json
import re
import time
from typing import Any
from uuid import UUID
import uuid

from fastapi import APIRouter, HTTPException, Query, Request, status
from fastapi.responses import HTMLResponse, JSONResponse
from sqlalchemy import func, select, update
from sqlalchemy.orm import selectinload

from app.api.deps import AdminUser, CurrentUser, DBSession, OptionalCurrentUser
from app.models.order import Order, OrderItem
from app.models.product import Product
from app.models.user import User
from app.schemas.payment import (
    AdminSalesStatisticsRead,
    BuyerProfileRead,
    CancellationReasonStatisticRead,
    OrderListResponse,
    OrderRead,
    OrderCancelRequest,
    PaymentConfirmResponse,
    PaymentSessionCreate,
    PaymentSessionRead,
    SalesPeriodSummary,
    SePayCheckoutResponse,
    TopSellingProductRead,
)
from app.service.sepay import (
    build_checkout_fields,
    fetch_sepay_order_status,
    get_checkout_url,
    verify_ipn_request,
)

router = APIRouter()
ipn_router = APIRouter()

# In-memory temporary store for pending QR payment sessions (nothing written to DB until QR is paid)
_payment_sessions: dict[str, dict[str, Any]] = {}
_SESSION_TTL_SECONDS = 900  # 15 minutes
_REVENUE_ORDER_STATUSES = ("PAID", "SHIPPING")


def _cleanup_expired_sessions() -> None:
    now = time.time()
    expired = [
        sid for sid, data in _payment_sessions.items()
        if now - data.get("created_ts", 0) > _SESSION_TTL_SECONDS
    ]
    for sid in expired:
        _payment_sessions.pop(sid, None)


@router.get("/buyer-profile", response_model=BuyerProfileRead)
def get_buyer_profile(current_user: CurrentUser) -> BuyerProfileRead:
    """Trả về thông tin người mua đã lưu cho tài khoản đang đăng nhập."""
    return BuyerProfileRead(
        buyer_name=current_user.saved_buyer_name or current_user.name,
        phone=current_user.saved_phone or "",
        address=current_user.saved_address or "",
        email=current_user.email,
    )


@router.post("/session", response_model=PaymentSessionRead)
def create_payment_session(
    payload: PaymentSessionCreate,
    db: DBSession,
    current_user: OptionalCurrentUser,
) -> PaymentSessionRead:
    """Tạo phiên thanh toán QR tạm thời (chưa lưu hóa đơn vào DB)."""
    _cleanup_expired_sessions()

    product_ids = [item.product_id for item in payload.items]
    products = list(
        db.scalars(
            select(Product)
            .options(selectinload(Product.images))
            .where(Product.id.in_(product_ids))
        )
    )
    product_map = {p.id: p for p in products}

    resolved_items: list[dict[str, Any]] = []
    subtotal = Decimal("0.00")
    total_qty = 0

    for req_item in payload.items:
        prod = product_map.get(req_item.product_id)
        if prod is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Sản phẩm không tồn tại: {req_item.product_id}",
            )
        unit_price = prod.price if prod.price is not None else Decimal("0.00")
        line_total = unit_price * req_item.quantity
        subtotal += line_total
        total_qty += req_item.quantity

        primary_img = next((img for img in prod.images if img.is_primary), prod.images[0] if prod.images else None)
        resolved_items.append(
            {
                "product_id": prod.id,
                "product_name": prod.name,
                "product_image_url": primary_img.image_url if primary_img else None,
                "unit_price": unit_price,
                "quantity": req_item.quantity,
                "line_total": line_total,
            }
        )

    # Kiểm tra mã giảm giá hợp lệ (SOUL20 -> giảm 20%)
    voucher_code = (payload.voucher_code or "").strip().upper() or None
    discount = Decimal("0.00")
    if voucher_code == "SOUL20":
        discount = (subtotal * Decimal("0.20")).quantize(Decimal("1"))
    else:
        voucher_code = None

    total_amount = max(Decimal("0.00"), subtotal - discount)
    session_id = uuid.uuid4().hex[:16].upper()
    order_code = f"ES{datetime.now(timezone.utc).strftime('%y%m%d')}{uuid.uuid4().hex[:6].upper()}"

    _payment_sessions[session_id] = {
        "session_id": session_id,
        "order_code": order_code,
        "status": "pending",
        "created_ts": time.time(),
        "user_id": current_user.id if current_user else None,
        "is_guest": current_user is None,
        "buyer_name": payload.buyer_name.strip(),
        "buyer_phone": payload.buyer_phone.strip(),
        "buyer_email": payload.buyer_email.strip() if payload.buyer_email else (current_user.email if current_user else None),
        "shipping_address": payload.shipping_address.strip(),
        "note": payload.note.strip() if payload.note else None,
        "voucher_code": voucher_code,
        "subtotal_amount": subtotal,
        "discount_amount": discount,
        "total_amount": total_amount,
        "item_count": total_qty,
        "items": resolved_items,
        "order_id": None,
        "paid_at": None,
    }

    return PaymentSessionRead(
        session_id=session_id,
        order_code=order_code,
        status="pending",
        buyer_name=payload.buyer_name.strip(),
        subtotal_amount=subtotal,
        discount_amount=discount,
        total_amount=total_amount,
        item_count=total_qty,
    )


@router.get("/status/{session_id}", response_model=PaymentSessionRead)
def get_payment_status(session_id: str) -> PaymentSessionRead:
    """Kiểm tra trạng thái phiên thanh toán QR (dùng cho polling và trang quét QR)."""
    _cleanup_expired_sessions()
    session = _payment_sessions.get(session_id)
    if session is None:
        return PaymentSessionRead(
            session_id=session_id,
            order_code="",
            status="not_found",
            buyer_name="",
            subtotal_amount=Decimal("0.00"),
            discount_amount=Decimal("0.00"),
            total_amount=Decimal("0.00"),
            item_count=0,
        )

    return PaymentSessionRead(
        session_id=session["session_id"],
        order_code=session["order_code"],
        status=session["status"],
        buyer_name=session["buyer_name"],
        subtotal_amount=session["subtotal_amount"],
        discount_amount=session["discount_amount"],
        total_amount=session["total_amount"],
        item_count=session["item_count"],
        order_id=session["order_id"],
        paid_at=session["paid_at"],
    )


@router.post("/confirm/{session_id}", response_model=PaymentConfirmResponse)
def confirm_payment(session_id: str, db: DBSession) -> PaymentConfirmResponse:
    """Xác nhận đã quét QR thanh toán thành công -> Tạo hóa đơn vào PostgreSQL."""
    _cleanup_expired_sessions()
    session = _payment_sessions.get(session_id)
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Phiên thanh toán không tồn tại hoặc đã hết hạn.",
        )

    if session["status"] == "cancelled":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Phiên thanh toán đã bị hủy.",
        )

    # Idempotent: nếu đã thanh toán rồi thì trả lại thông tin hóa đơn đã tạo
    if session["status"] == "paid" and session["order_id"] is not None:
        return PaymentConfirmResponse(
            status="paid",
            order_id=session["order_id"],
            order_code=session["order_code"],
            total_amount=session["total_amount"],
            paid_at=session["paid_at"],
        )

    paid_at = datetime.now(timezone.utc)
    order = Order(
        order_code=session["order_code"],
        user_id=session["user_id"],
        is_guest=session["is_guest"],
        buyer_name=session["buyer_name"],
        buyer_phone=session["buyer_phone"],
        buyer_email=session["buyer_email"],
        shipping_address=session["shipping_address"],
        note=session["note"],
        subtotal_amount=session["subtotal_amount"],
        discount_amount=session["discount_amount"],
        voucher_code=session["voucher_code"],
        total_amount=session["total_amount"],
        payment_method="QR_MOCK",
        payment_session_id=session["session_id"],
        payment_status="PAID",
        invoice_number=session["order_code"],
        status="PAID",
        paid_at=paid_at,
    )

    for item in session["items"]:
        order.items.append(
            OrderItem(
                product_id=item["product_id"],
                product_name=item["product_name"],
                product_image_url=item["product_image_url"],
                unit_price=item["unit_price"],
                quantity=item["quantity"],
                line_total=item["line_total"],
            )
        )

    db.add(order)
    _deduct_stock_for_items(db, session["items"])
    order.stock_deducted = True

    # Nếu là người dùng đã đăng nhập -> lưu lại thông tin người mua cho các lần sau
    # Nếu là khách vãng lai (user_id is None) -> KHÔNG lưu hồ sơ người mua
    if session["user_id"] is not None:
        user = db.get(User, session["user_id"])
        if user is not None:
            user.saved_buyer_name = session["buyer_name"]
            user.saved_phone = session["buyer_phone"]
            user.saved_address = session["shipping_address"]

    db.commit()
    db.refresh(order)

    session["status"] = "paid"
    session["order_id"] = order.id
    session["paid_at"] = paid_at

    return PaymentConfirmResponse(
        status="paid",
        order_id=order.id,
        order_code=order.order_code,
        total_amount=order.total_amount,
        paid_at=paid_at,
    )


@router.post("/cancel/{session_id}")
def cancel_payment(session_id: str) -> dict[str, str]:
    """Hủy phiên thanh toán tạm -> Không tạo hóa đơn nào trong DB."""
    session = _payment_sessions.get(session_id)
    if session and session["status"] == "pending":
        session["status"] = "cancelled"
    return {"status": "cancelled"}


@router.get("/orders/me", response_model=OrderListResponse)
def get_my_orders(
    current_user: CurrentUser,
    db: DBSession,
    limit: int = Query(default=5, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
) -> OrderListResponse:
    """Lấy lịch sử giao dịch có phân trang của người dùng đang đăng nhập."""
    base_stmt = select(Order).where(Order.user_id == current_user.id)
    total = db.scalar(select(func.count()).select_from(base_stmt.subquery())) or 0
    items = list(
        db.scalars(
            base_stmt.options(selectinload(Order.items))
            .order_by(Order.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
    )
    return OrderListResponse(items=items, total=total, limit=limit, offset=offset)


def _deduct_stock_for_items(db: DBSession, resolved_items: list[dict[str, Any]]) -> None:
    """Atomically deduct product stock; raises HTTP 409 if any item has insufficient stock."""
    for item in resolved_items:
        pid = item.get("product_id")
        qty = int(item.get("quantity") or 0)
        if pid is None or qty <= 0:
            continue
        res = db.execute(
            update(Product)
            .where(Product.id == pid, Product.stock_quantity >= qty)
            .values(stock_quantity=Product.stock_quantity - qty)
        )
        if res.rowcount == 0:
            prod = db.get(Product, pid)
            avail = prod.stock_quantity if prod is not None else 0
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Sản phẩm '{item['product_name']}' không đủ tồn kho (còn {avail}, cần {qty}).",
            )


def _restock_order_items(db: DBSession, order: Order) -> None:
    """Idempotently rollback deducted stock when an order is cancelled or payment fails."""
    if not order.stock_deducted:
        return
    for item in order.items:
        if item.product_id is not None and item.quantity > 0:
            db.execute(
                update(Product)
                .where(Product.id == item.product_id)
                .values(stock_quantity=Product.stock_quantity + item.quantity)
            )
    order.stock_deducted = False


@router.post("/orders/{order_id}/cancel", response_model=OrderRead)
def cancel_my_order(
    order_id: UUID,
    payload: OrderCancelRequest,
    current_user: CurrentUser,
    db: DBSession,
) -> Order:
    """Allow the owner to cancel an order before it is handed to shipping (PENDING or PAID)."""
    order = db.scalar(
        select(Order)
        .where(Order.id == order_id, Order.user_id == current_user.id)
        .options(selectinload(Order.items))
    )
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy đơn hàng.")
    if order.status not in ("PENDING", "PAID"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Chỉ có thể hủy đơn khi chưa chuyển sang trạng thái vận chuyển.",
        )

    order.status = "CANCELLED"
    order.payment_status = "CANCELLED"
    order.cancel_reason = payload.reason.strip()
    order.cancelled_at = datetime.now(timezone.utc)
    _restock_order_items(db, order)
    db.commit()
    db.refresh(order)
    return order


@router.post("/orders/{order_id}/admin-cancel", response_model=OrderRead)
def admin_cancel_order(
    order_id: UUID,
    payload: OrderCancelRequest,
    _: AdminUser,
    db: DBSession,
) -> Order:
    """Admin cancels an order before shipping and rolls back deducted stock."""
    order = db.scalar(
        select(Order).where(Order.id == order_id).options(selectinload(Order.items))
    )
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy đơn hàng.")
    if order.status not in ("PENDING", "PAID"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Không thể hủy đơn đã giao vận hoặc đã hủy trước đó.",
        )

    order.status = "CANCELLED"
    order.payment_status = "CANCELLED"
    order.cancel_reason = payload.reason.strip()
    order.cancelled_at = datetime.now(timezone.utc)
    _restock_order_items(db, order)
    db.commit()
    db.refresh(order)
    return order


@router.get("/orders/by-invoice/{invoice_number}", response_model=OrderRead)
def get_order_by_invoice(invoice_number: str, db: DBSession) -> Order:
    """Look up an order by its SePay invoice_number / order_code (used on checkout return)."""
    order = db.scalar(
        select(Order)
        .where((Order.invoice_number == invoice_number) | (Order.order_code == invoice_number))
        .options(selectinload(Order.items))
    )
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy đơn hàng.")
    return order


@router.post("/orders/by-invoice/{invoice_number}/sync", response_model=OrderRead)
def sync_order_by_invoice(invoice_number: str, db: DBSession) -> Order:
    """Sync a PENDING order directly with SePay REST API (fallback when IPN cannot reach localhost)."""
    order = db.scalar(
        select(Order)
        .where((Order.invoice_number == invoice_number) | (Order.order_code == invoice_number))
        .options(selectinload(Order.items))
    )
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy đơn hàng.")
    if order.payment_status == "PAID":
        return order

    try:
        sepay_resp = fetch_sepay_order_status(order.invoice_number or order.order_code)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Không thể tra cứu đơn trên SePay: {exc}",
        ) from exc

    data = sepay_resp.get("data") if isinstance(sepay_resp.get("data"), dict) else sepay_resp
    order_obj = data.get("order") if isinstance(data.get("order"), dict) else data
    tx_list = order_obj.get("transactions") if isinstance(order_obj.get("transactions"), list) else []
    tx_obj = (tx_list[0] if tx_list and isinstance(tx_list[0], dict) else None) or (
        data.get("transaction") if isinstance(data.get("transaction"), dict) else {}
    )

    remote_status = str(order_obj.get("order_status") or order_obj.get("status") or "").upper()
    raw_amount = order_obj.get("order_amount")
    if raw_amount is not None:
        try:
            if Decimal(str(raw_amount)) != order.total_amount:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Số tiền trên SePay không khớp.")
        except HTTPException:
            raise
        except Exception:
            pass

    if remote_status in ("CAPTURED", "PAID", "COMPLETED"):
        tx_id = tx_obj.get("id") or tx_obj.get("transaction_id") or order_obj.get("order_id")
        order.payment_status = "PAID"
        order.status = "PAID"
        order.paid_at = datetime.now(timezone.utc)
        if tx_id is not None:
            order.sepay_transaction_id = str(tx_id)
        db.commit()
        db.refresh(order)

    return order


@router.get("/orders", response_model=OrderListResponse)
def get_all_orders(
    _: AdminUser,
    db: DBSession,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> OrderListResponse:
    """Admin-only order list used to prepare paid orders for delivery."""
    base_stmt = select(Order)
    total = db.scalar(select(func.count()).select_from(base_stmt.subquery())) or 0
    items = list(
        db.scalars(
            base_stmt.options(selectinload(Order.items))
            .order_by(Order.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
    )
    return OrderListResponse(items=items, total=total, limit=limit, offset=offset)


@router.post("/orders/{order_id}/mark-shipping", response_model=OrderRead)
def mark_order_shipping(order_id: UUID, _: AdminUser, db: DBSession) -> Order:
    """Admin confirms that a paid order has been handed to the carrier."""
    order = db.scalar(
        select(Order).where(Order.id == order_id).options(selectinload(Order.items))
    )
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy đơn hàng.")
    if order.status != "PAID":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Chỉ có thể chuyển vận đơn đang ở trạng thái đã thanh toán.",
        )

    order.status = "SHIPPING"
    db.commit()
    db.refresh(order)
    return order


def _parse_month(value: str) -> tuple[int, int]:
    match = re.fullmatch(r"(20\d{2})-(0[1-9]|1[0-2])", value)
    if not match:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Tháng phải có dạng YYYY-MM.")
    return int(match.group(1)), int(match.group(2))


def _month_bounds(value: str) -> tuple[datetime, datetime]:
    year, month = _parse_month(value)
    start = datetime(year, month, 1, tzinfo=timezone.utc)
    end = datetime(year + 1, 1, 1, tzinfo=timezone.utc) if month == 12 else datetime(year, month + 1, 1, tzinfo=timezone.utc)
    return start, end


def _sales_summary(db: DBSession, start: datetime, end: datetime) -> SalesPeriodSummary:
    count, revenue = db.execute(
        select(func.count(Order.id), func.coalesce(func.sum(Order.total_amount), 0))
        .where(
            Order.status.in_(_REVENUE_ORDER_STATUSES),
            Order.paid_at >= start,
            Order.paid_at < end,
        )
    ).one()
    return SalesPeriodSummary(order_count=int(count or 0), revenue=Decimal(revenue or 0))


@router.get("/admin/statistics", response_model=AdminSalesStatisticsRead)
def get_admin_sales_statistics(
    _: AdminUser,
    db: DBSession,
    start_month: str | None = Query(default=None),
    end_month: str | None = Query(default=None),
    top_limit: int = Query(default=5, ge=1, le=20),
) -> AdminSalesStatisticsRead:
    """Return a selected month or inclusive month-range sales report."""
    now = datetime.now(timezone.utc)
    default_month = f"{now.year:04d}-{now.month:02d}"
    report_start_month = start_month or default_month
    report_end_month = end_month or report_start_month
    period_start, _ = _month_bounds(report_start_month)
    _, period_end = _month_bounds(report_end_month)
    if period_start > period_end:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Tháng bắt đầu phải trước hoặc bằng tháng kết thúc.")

    cancelled_orders = db.scalar(
        select(func.count(Order.id)).where(
            Order.status == "CANCELLED",
            Order.cancelled_at >= period_start,
            Order.cancelled_at < period_end,
        )
    ) or 0
    normalized_cancel_reason = func.coalesce(
        func.nullif(func.trim(Order.cancel_reason), ""),
        "Không có ghi chú",
    ).label("reason")
    cancellation_reason_rows = db.execute(
        select(normalized_cancel_reason, func.count(Order.id).label("order_count"))
        .where(
            Order.status == "CANCELLED",
            Order.cancelled_at >= period_start,
            Order.cancelled_at < period_end,
        )
        .group_by(normalized_cancel_reason)
        .order_by(func.count(Order.id).desc(), normalized_cancel_reason.asc())
    ).all()

    quantity_sold = func.sum(OrderItem.quantity).label("quantity_sold")
    item_revenue = func.sum(OrderItem.line_total).label("revenue")
    top_rows = db.execute(
        select(
            OrderItem.product_id,
            OrderItem.product_name,
            OrderItem.product_image_url,
            quantity_sold,
            item_revenue,
        )
        .join(Order, Order.id == OrderItem.order_id)
        .where(
            Order.status.in_(_REVENUE_ORDER_STATUSES),
            Order.paid_at >= period_start,
            Order.paid_at < period_end,
        )
        .group_by(OrderItem.product_id, OrderItem.product_name, OrderItem.product_image_url)
        .order_by(quantity_sold.desc(), item_revenue.desc(), OrderItem.product_name.asc())
        .limit(top_limit)
    ).all()
    cancelled_details = list(
        db.scalars(
            select(Order)
            .where(
                Order.status == "CANCELLED",
                Order.cancelled_at >= period_start,
                Order.cancelled_at < period_end,
            )
            .options(selectinload(Order.items))
            .order_by(Order.cancelled_at.desc())
        )
    )

    return AdminSalesStatisticsRead(
        start_month=report_start_month,
        end_month=report_end_month,
        period_summary=_sales_summary(db, period_start, period_end),
        cancelled_orders=int(cancelled_orders),
        cancellation_reason_distribution=[
            CancellationReasonStatisticRead(
                reason=row.reason,
                order_count=int(row.order_count),
                percentage=round((int(row.order_count) * 100 / int(cancelled_orders)), 1) if cancelled_orders else 0.0,
            )
            for row in cancellation_reason_rows
        ],
        top_products=[
            TopSellingProductRead(
                product_id=row.product_id,
                product_name=row.product_name,
                product_image_url=row.product_image_url,
                quantity_sold=int(row.quantity_sold or 0),
                revenue=Decimal(row.revenue or 0),
            )
            for row in top_rows
        ],
        cancelled_order_details=cancelled_details,
    )


# ---------------------------------------------------------------------------
# SePay Payment Gateway Endpoints (Sandbox / Production)
# ---------------------------------------------------------------------------


def _build_pending_order_from_payload(
    payload: PaymentSessionCreate,
    db: DBSession,
    current_user: User | None,
) -> Order:
    product_ids = [item.product_id for item in payload.items]
    products = list(
        db.scalars(
            select(Product)
            .options(selectinload(Product.images))
            .where(Product.id.in_(product_ids))
        )
    )
    product_map = {p.id: p for p in products}

    resolved_items: list[dict[str, Any]] = []
    subtotal = Decimal("0.00")

    for req_item in payload.items:
        prod = product_map.get(req_item.product_id)
        if prod is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Sản phẩm không tồn tại: {req_item.product_id}",
            )
        unit_price = prod.price if prod.price is not None else Decimal("0.00")
        line_total = unit_price * req_item.quantity
        subtotal += line_total
        primary_img = next((img for img in prod.images if img.is_primary), prod.images[0] if prod.images else None)
        resolved_items.append(
            {
                "product_id": prod.id,
                "product_name": prod.name,
                "product_image_url": primary_img.image_url if primary_img else None,
                "unit_price": unit_price,
                "quantity": req_item.quantity,
                "line_total": line_total,
            }
        )

    voucher_code = (payload.voucher_code or "").strip().upper() or None
    discount = Decimal("0.00")
    if voucher_code == "SOUL20":
        discount = (subtotal * Decimal("0.20")).quantize(Decimal("1"))
    else:
        voucher_code = None

    total_amount = max(Decimal("0.00"), subtotal - discount)
    order_code = f"ES{datetime.now(timezone.utc).strftime('%y%m%d')}{uuid.uuid4().hex[:6].upper()}"

    order = Order(
        order_code=order_code,
        user_id=current_user.id if current_user else None,
        is_guest=current_user is None,
        buyer_name=payload.buyer_name.strip(),
        buyer_phone=payload.buyer_phone.strip(),
        buyer_email=payload.buyer_email.strip() if payload.buyer_email else (current_user.email if current_user else None),
        shipping_address=payload.shipping_address.strip(),
        note=payload.note.strip() if payload.note else None,
        subtotal_amount=subtotal,
        discount_amount=discount,
        voucher_code=voucher_code,
        total_amount=total_amount,
        payment_method="SEPAY",
        payment_session_id=f"SEPAY_{uuid.uuid4().hex[:16].upper()}",
        payment_status="PENDING",
        invoice_number=order_code,
        status="PENDING",
        paid_at=None,
    )
    for item in resolved_items:
        order.items.append(
            OrderItem(
                product_id=item["product_id"],
                product_name=item["product_name"],
                product_image_url=item["product_image_url"],
                unit_price=item["unit_price"],
                quantity=item["quantity"],
                line_total=item["line_total"],
            )
        )
    db.add(order)
    _deduct_stock_for_items(db, resolved_items)
    order.stock_deducted = True
    if current_user is not None:
        current_user.saved_buyer_name = payload.buyer_name.strip()
        current_user.saved_phone = payload.buyer_phone.strip()
        current_user.saved_address = payload.shipping_address.strip()
    db.commit()
    db.refresh(order)
    return order


@router.post("/sepay/orders", response_model=OrderRead, status_code=status.HTTP_201_CREATED)
def create_sepay_pending_order(
    payload: PaymentSessionCreate,
    db: DBSession,
    current_user: OptionalCurrentUser,
) -> Order:
    """Tạo đơn hàng trạng thái PENDING trong PostgreSQL để thanh toán qua SePay."""
    return _build_pending_order_from_payload(payload, db, current_user)


@router.post("/checkout/{order_id}", response_model=SePayCheckoutResponse)
def sepay_checkout(
    order_id: UUID,
    db: DBSession,
    payment_method: str = Query(default="BANK_TRANSFER", description="BANK_TRANSFER | CARD | NAPAS_BANK_TRANSFER"),
    response_format: str = Query(default="json", alias="format", description="json | html"),
) -> SePayCheckoutResponse | HTMLResponse:
    """Tạo dữ liệu form đã ký HMAC-SHA256 để chuyển hướng/submit sang SePay."""
    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy đơn hàng.")
    if order.payment_status == "PAID":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Đơn hàng đã được thanh toán.")
    if order.status == "CANCELLED":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Đơn hàng đã bị hủy.")

    if not order.invoice_number:
        order.invoice_number = order.order_code
    order.payment_method = "SEPAY"
    db.commit()
    db.refresh(order)

    try:
        action_url = get_checkout_url()
        fields = build_checkout_fields(order, payment_method=payment_method)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    if response_format.lower() == "html":
        hidden_inputs = "\n".join(
            f'<input type="hidden" name="{html.escape(k)}" value="{html.escape(v)}" />'
            for k, v in fields.items()
        )
        auto_form = (
            "<!doctype html><html><body>"
            f'<form id="sepay-checkout-form" action="{html.escape(action_url)}" method="POST">'
            f"{hidden_inputs}"
            '<noscript><button type="submit">Thanh toán qua SePay</button></noscript>'
            "</form>"
            "<script>document.getElementById('sepay-checkout-form').submit();</script>"
            "</body></html>"
        )
        return HTMLResponse(content=auto_form, status_code=status.HTTP_200_OK)

    return SePayCheckoutResponse(
        action_url=action_url,
        fields=fields,
        order_id=order.id,
        invoice_number=order.invoice_number,
    )


@ipn_router.post("/ipn")
async def sepay_ipn_webhook(request: Request, db: DBSession) -> JSONResponse:
    """Nhận IPN webhook từ SePay, xác thực và cập nhật trạng thái thanh toán đơn hàng."""
    raw_body = await request.body()
    if not verify_ipn_request(request.headers, raw_body):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid SePay IPN credentials or signature.",
        )

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid JSON payload.",
        ) from exc

    notification_type = str(payload.get("notification_type") or "").upper()
    order_data = payload.get("order") or {}
    tx_data = payload.get("transaction") or {}
    invoice_number = order_data.get("order_invoice_number")

    if not invoice_number:
        return JSONResponse({"success": True, "ignored": "missing_invoice_number"}, status_code=status.HTTP_200_OK)

    order = db.scalar(
        select(Order)
        .where((Order.invoice_number == invoice_number) | (Order.order_code == invoice_number))
        .options(selectinload(Order.items))
    )
    if order is None:
        return JSONResponse({"success": True, "ignored": "order_not_found"}, status_code=status.HTTP_200_OK)

    if notification_type == "ORDER_PAID":
        if order.payment_status == "PAID":
            return JSONResponse({"success": True, "message": "already_paid"}, status_code=status.HTTP_200_OK)

        order_status = str(order_data.get("order_status") or "").upper()
        tx_status = str(tx_data.get("transaction_status") or "").upper()
        raw_amount = order_data.get("order_amount")

        try:
            paid_amount = Decimal(str(raw_amount))
        except Exception:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid order_amount in IPN.")

        if paid_amount != order.total_amount:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Amount mismatch: expected {order.total_amount}, got {paid_amount}.",
            )

        if order_status == "CAPTURED" and tx_status == "APPROVED":
            tx_id = tx_data.get("id") or tx_data.get("transaction_id")
            order.payment_status = "PAID"
            order.status = "PAID"
            order.paid_at = datetime.now(timezone.utc)
            if tx_id is not None:
                order.sepay_transaction_id = str(tx_id)
            db.commit()

    elif notification_type == "TRANSACTION_VOID" and order.payment_status == "PENDING":
        order.payment_status = "FAILED"
        order.status = "CANCELLED"
        order.cancelled_at = datetime.now(timezone.utc)
        order.cancel_reason = "Giao dịch SePay bị hủy hoặc thất bại"
        _restock_order_items(db, order)
        db.commit()

    return JSONResponse({"success": True}, status_code=status.HTTP_200_OK)


@router.post("/orders/by-invoice/{invoice_number}/cancel-pending", response_model=OrderRead)
def cancel_pending_by_invoice(invoice_number: str, db: DBSession) -> Order:
    """Cancel a still-PENDING order when user cancels on SePay gateway and returns to site."""
    order = db.scalar(
        select(Order)
        .where((Order.invoice_number == invoice_number) | (Order.order_code == invoice_number))
        .options(selectinload(Order.items))
    )
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Không tìm thấy đơn hàng.")
    if order.payment_status == "PAID" or order.status != "PENDING":
        return order

    order.status = "CANCELLED"
    order.payment_status = "CANCELLED"
    order.cancelled_at = datetime.now(timezone.utc)
    order.cancel_reason = "Khách hủy trên cổng thanh toán SePay"
    _restock_order_items(db, order)
    db.commit()
    db.refresh(order)
    return order
