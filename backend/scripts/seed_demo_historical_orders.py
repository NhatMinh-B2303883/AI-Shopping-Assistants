"""Create deterministic, low-risk historical orders for Admin dashboard demos.

The script is deliberately safe by default: it performs a dry run unless
``--apply`` is supplied. It only INSERTS rows identified by the ``DEMO-``
prefix; it never updates or deletes a real user, product, or order. Before
each insert it checks both unique order identifiers and skips existing demo
rows, making repeated runs idempotent.

Example (run inside the backend container):
    python scripts/seed_demo_historical_orders.py
    python scripts/seed_demo_historical_orders.py --apply
    python scripts/seed_demo_historical_orders.py --apply --months 9 --orders-per-month 14

By default it creates six *completed past months*, with a mix of PAID,
SHIPPING and CANCELLED orders. Cancelled orders have varied customer reasons.
"""
from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.db.session import SessionLocal
from app.models.order import Order, OrderItem
from app.models.product import Product
from app.models.user import User, UserRole


DEMO_PREFIX = "DEMO-ES-"
PAYMENT_PREFIX = "DEMO-PAY-"
CANCEL_REASONS = (
    "Tìm thấy mặt hàng phù hợp hơn",
    "Tìm thấy nơi bán có giá tốt hơn",
    "Lo rằng vận chuyển sẽ không kịp",
    "Muốn thay đổi địa chỉ hoặc thông tin nhận hàng",
    "Thay đổi nhu cầu mua sắm",
)
GUEST_BUYERS = (
    ("Nguyễn Minh Anh", "0901234567", "minh.anh.demo@example.com", "Quận Ninh Kiều, Cần Thơ"),
    ("Trần Gia Hân", "0912345678", "gia.han.demo@example.com", "Quận Bình Thạnh, TP. Hồ Chí Minh"),
    ("Lê Quốc Bảo", "0987654321", "quoc.bao.demo@example.com", "Quận Hải Châu, Đà Nẵng"),
)


def first_day_of_month(value: datetime) -> datetime:
    return datetime(value.year, value.month, 1, tzinfo=timezone.utc)


def add_months(value: datetime, months: int) -> datetime:
    index = value.year * 12 + value.month - 1 + months
    return datetime(index // 12, index % 12 + 1, 1, tzinfo=timezone.utc)


def parse_start_month(value: str) -> datetime:
    try:
        parsed = datetime.strptime(value, "%Y-%m")
    except ValueError as exc:
        raise argparse.ArgumentTypeError("--start-month phải có dạng YYYY-MM") from exc
    return datetime(parsed.year, parsed.month, 1, tzinfo=timezone.utc)


def image_url(product: Product) -> str | None:
    primary = next((item for item in product.images if item.is_primary), None)
    return (primary or (product.images[0] if product.images else None)).image_url if product.images else None


def date_in_month(month_start: datetime, sequence: int) -> datetime:
    next_month = add_months(month_start, 1)
    days = (next_month - month_start).days
    return month_start + timedelta(days=2 + (sequence * 3) % max(1, days - 3), hours=9 + sequence % 9, minutes=(sequence * 11) % 60)


def demo_status(sequence: int) -> str:
    # About 25% cancellations, enough for reason/report demos.
    if sequence % 4 == 0:
        return "CANCELLED"
    return "SHIPPING" if sequence % 3 == 0 else "PAID"


def seed_orders(*, apply: bool, months: int, orders_per_month: int, start_month: datetime | None) -> tuple[int, int]:
    if months < 1 or orders_per_month < 1:
        raise ValueError("months và orders-per-month phải lớn hơn 0.")

    now_month = first_day_of_month(datetime.now(timezone.utc))
    first_month = start_month or add_months(now_month, -months)
    if first_month >= now_month:
        raise ValueError("Chỉ tạo dữ liệu cho các tháng đã kết thúc, trước tháng hiện tại.")
    if add_months(first_month, months) > now_month:
        raise ValueError("Khoảng tháng không được vượt quá tháng hiện tại.")

    db = SessionLocal()
    created = skipped = 0
    try:
        products = list(db.scalars(select(Product).options(selectinload(Product.images)).order_by(Product.name)))
        if len(products) < 3:
            raise ValueError("Cần ít nhất 3 sản phẩm trước khi tạo đơn demo.")
        # Six representative products recur across the dataset. This produces
        # a believable, readable Top Products report instead of 72 tied rows.
        featured_products = [products[(len(products) * index) // 6] for index in range(6)]
        users = list(db.scalars(select(User).where(User.role == UserRole.USER).order_by(User.created_at)))

        for month_offset in range(months):
            month = add_months(first_month, month_offset)
            month_key = month.strftime("%Y%m")
            for order_index in range(1, orders_per_month + 1):
                sequence = month_offset * orders_per_month + order_index
                order_code = f"{DEMO_PREFIX}{month_key}-{order_index:03d}"
                payment_session_id = f"{PAYMENT_PREFIX}{month_key}-{order_index:03d}"
                exists = db.scalar(
                    select(Order.id).where(
                        (Order.order_code == order_code) | (Order.payment_session_id == payment_session_id)
                    )
                )
                if exists:
                    skipped += 1
                    continue

                paid_at = date_in_month(month, sequence)
                status = demo_status(sequence)
                primary = featured_products[0] if sequence % 2 == 0 else featured_products[sequence % len(featured_products)]
                secondary = featured_products[(sequence + 2) % len(featured_products)]
                if secondary.id == primary.id:
                    secondary = featured_products[(sequence + 3) % len(featured_products)]
                selected_products = [primary, secondary]
                if sequence % 5 == 0:
                    extra_index = (sequence * 11 + 9) % len(products)
                    while products[extra_index].id in {item.id for item in selected_products}:
                        extra_index = (extra_index + 1) % len(products)
                    selected_products.append(products[extra_index])

                user = users[sequence % len(users)] if users and sequence % 3 else None
                if user:
                    buyer_name = user.saved_buyer_name or user.name
                    buyer_phone = user.saved_phone or "0900000000"
                    buyer_email = user.email
                    address = user.saved_address or "Quận Ninh Kiều, Cần Thơ"
                else:
                    buyer_name, buyer_phone, buyer_email, address = GUEST_BUYERS[sequence % len(GUEST_BUYERS)]

                order = Order(
                    order_code=order_code,
                    payment_session_id=payment_session_id,
                    user_id=user.id if user else None,
                    is_guest=user is None,
                    buyer_name=buyer_name,
                    buyer_phone=buyer_phone,
                    buyer_email=buyer_email,
                    shipping_address=address,
                    note="Đơn hàng mẫu phục vụ demo báo cáo.",
                    subtotal_amount=Decimal("0"),
                    discount_amount=Decimal("0"),
                    voucher_code="SOUL20" if sequence % 6 == 0 else None,
                    total_amount=Decimal("0"),
                    payment_method="QR_MOCK",
                    status=status,
                    paid_at=paid_at,
                    cancelled_at=paid_at + timedelta(hours=2) if status == "CANCELLED" else None,
                    cancel_reason=CANCEL_REASONS[sequence % len(CANCEL_REASONS)] if status == "CANCELLED" else None,
                    created_at=paid_at - timedelta(minutes=12),
                )
                subtotal = Decimal("0")
                for item_index, product in enumerate(selected_products):
                    quantity = 1 + ((sequence + item_index) % 2)
                    unit_price = product.price or Decimal("100000")
                    line_total = unit_price * quantity
                    subtotal += line_total
                    order.items.append(OrderItem(
                        product_id=product.id,
                        product_name=product.name,
                        product_image_url=image_url(product),
                        unit_price=unit_price,
                        quantity=quantity,
                        line_total=line_total,
                        created_at=order.created_at,
                    ))

                discount = (subtotal * Decimal("0.20")).quantize(Decimal("1")) if order.voucher_code else Decimal("0")
                order.subtotal_amount = subtotal
                order.discount_amount = discount
                order.total_amount = subtotal - discount
                db.add(order)
                created += 1

        if apply:
            db.commit()
            print(f"Created {created} demo orders; skipped {skipped} existing demo orders.")
        else:
            db.rollback()
            print(f"DRY RUN: would create {created} demo orders; would skip {skipped} existing demo orders.")
        return created, skipped
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed idempotent, historical demo orders for Admin reports.")
    parser.add_argument("--apply", action="store_true", help="Ghi đơn demo vào database (mặc định chỉ dry-run).")
    parser.add_argument("--months", type=int, default=6, help="Số tháng đã kết thúc cần tạo, mặc định 6.")
    parser.add_argument("--orders-per-month", type=int, default=12, help="Số đơn mỗi tháng, mặc định 12.")
    parser.add_argument("--start-month", type=parse_start_month, help="Tháng bắt đầu YYYY-MM; mặc định lùi theo --months.")
    args = parser.parse_args()
    seed_orders(
        apply=args.apply,
        months=args.months,
        orders_per_month=args.orders_per_month,
        start_month=args.start_month,
    )


if __name__ == "__main__":
    main()
