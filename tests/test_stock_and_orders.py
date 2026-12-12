"""Offline unit tests for atomic stock deduction, rollback, and order cancellation rules."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@localhost:5432/ai_shopping")
os.environ.setdefault("JWT_SECRET_KEY", "test-jwt-secret")

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from fastapi import HTTPException

from app.api.v1.endpoints.payments import (
    _deduct_stock_for_items,
    _restock_order_items,
    cancel_my_order,
)
from app.schemas.payment import OrderCancelRequest


class StockAndOrdersTests(unittest.TestCase):
    def test_deduct_stock_raises_409_when_insufficient(self) -> None:
        db = MagicMock()
        db.execute.return_value = SimpleNamespace(rowcount=0)
        pid = uuid.uuid4()
        db.get.return_value = SimpleNamespace(id=pid, stock_quantity=1)

        with self.assertRaises(HTTPException) as ctx:
            _deduct_stock_for_items(
                db,
                [{"product_id": pid, "product_name": "Ao Polo", "quantity": 3}],
            )
        self.assertEqual(ctx.exception.status_code, 409)

    def test_restock_order_items_is_idempotent(self) -> None:
        db = MagicMock()
        order = SimpleNamespace(
            stock_deducted=True,
            items=[
                SimpleNamespace(product_id=uuid.uuid4(), quantity=2),
                SimpleNamespace(product_id=uuid.uuid4(), quantity=1),
            ],
        )
        _restock_order_items(db, order)
        self.assertFalse(order.stock_deducted)
        self.assertEqual(db.execute.call_count, 2)

        # Calling a second time must be a no-op
        _restock_order_items(db, order)
        self.assertEqual(db.execute.call_count, 2)

    def test_cancel_my_order_allows_pending_and_paid_blocks_shipping(self) -> None:
        user = SimpleNamespace(id=uuid.uuid4())
        payload = OrderCancelRequest(reason="Khach muon doi san pham")

        for allowed_status in ("PENDING", "PAID"):
            db = MagicMock()
            order = SimpleNamespace(
                id=uuid.uuid4(),
                user_id=user.id,
                status=allowed_status,
                payment_status=allowed_status,
                stock_deducted=True,
                items=[SimpleNamespace(product_id=uuid.uuid4(), quantity=1)],
                cancel_reason=None,
                cancelled_at=None,
            )
            db.scalar.return_value = order
            res = cancel_my_order(order.id, payload, user, db)
            self.assertEqual(res.status, "CANCELLED")
            self.assertEqual(res.payment_status, "CANCELLED")
            self.assertFalse(res.stock_deducted)

        # SHIPPING must be blocked with 409
        db_ship = MagicMock()
        shipping_order = SimpleNamespace(
            id=uuid.uuid4(),
            user_id=user.id,
            status="SHIPPING",
            stock_deducted=True,
            items=[],
        )
        db_ship.scalar.return_value = shipping_order
        with self.assertRaises(HTTPException) as ctx:
            cancel_my_order(shipping_order.id, payload, user, db_ship)
        self.assertEqual(ctx.exception.status_code, 409)


if __name__ == "__main__":
    unittest.main()
