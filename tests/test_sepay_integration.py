"""Unit tests for SePay Payment Gateway signing and IPN verification."""

from __future__ import annotations

import base64
from decimal import Decimal
import hashlib
import hmac
import os
import sys
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import uuid

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@localhost:5432/ai_shopping")
os.environ.setdefault("JWT_SECRET_KEY", "test-jwt-secret")

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sepay_pg import SePayClient

from app.service import sepay as sepay_service


class SePayIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.merchant_id = "SP-TEST-MERCHANT"
        self.secret_key = "spsk_sandbox_test_secret_123"
        self.fake_settings = SimpleNamespace(
            sepay_env="sandbox",
            sepay_merchant_id=self.merchant_id,
            sepay_secret_key=self.secret_key,
            sepay_ipn_secret_key="",
            public_base_url="http://localhost:3000",
        )

    def test_sign_checkout_fields_skips_empty_and_zero_and_matches_sdk(self) -> None:
        fields = {
            "merchant": self.merchant_id,
            "operation": "PURCHASE",
            "payment_method": "BANK_TRANSFER",
            "order_amount": "150000",
            "currency": "VND",
            "order_invoice_number": "ES261212ABCDEF",
            "order_description": "Thanh toan don hang ES261212ABCDEF",
            "customer_id": "",
            "success_url": "http://localhost:3000/?sepay=success",
            "error_url": "0",
            "cancel_url": None,
        }
        sig = sepay_service.sign_checkout_fields(fields, self.secret_key)

        expected_raw = (
            f"merchant={self.merchant_id},"
            "operation=PURCHASE,"
            "payment_method=BANK_TRANSFER,"
            "order_amount=150000,"
            "currency=VND,"
            "order_invoice_number=ES261212ABCDEF,"
            "order_description=Thanh toan don hang ES261212ABCDEF,"
            "success_url=http://localhost:3000/?sepay=success"
        )
        expected_sig = base64.b64encode(
            hmac.new(self.secret_key.encode(), expected_raw.encode(), hashlib.sha256).digest()
        ).decode()
        self.assertEqual(sig, expected_sig)

        # When all fields are non-empty, must match official sepay_pg SDK sign_fields()
        full_fields = {
            "merchant": self.merchant_id,
            "operation": "PURCHASE",
            "payment_method": "BANK_TRANSFER",
            "order_amount": "150000",
            "currency": "VND",
            "order_invoice_number": "ES261212ABCDEF",
            "order_description": "Thanh toan don hang ES261212ABCDEF",
            "customer_id": "cust-1",
            "success_url": "http://localhost:3000/s",
            "error_url": "http://localhost:3000/e",
            "cancel_url": "http://localhost:3000/c",
        }
        sdk = SePayClient(self.merchant_id, self.secret_key, env="sandbox")
        self.assertEqual(
            sepay_service.sign_checkout_fields(full_fields, self.secret_key),
            sdk.sign_fields(full_fields),
        )

    def test_build_checkout_fields_for_order(self) -> None:
        order = SimpleNamespace(
            id=uuid.uuid4(),
            order_code="ES261212TEST01",
            invoice_number="ES261212TEST01",
            total_amount=Decimal("250000.00"),
            user_id=None,
        )
        with patch.object(sepay_service, "settings", self.fake_settings):
            fields = sepay_service.build_checkout_fields(order)
            action_url = sepay_service.get_checkout_url()

        self.assertEqual(action_url, "https://pay-sandbox.sepay.vn/v1/checkout/init")
        self.assertEqual(fields["merchant"], self.merchant_id)
        self.assertEqual(fields["order_amount"], "250000")
        self.assertEqual(fields["currency"], "VND")
        self.assertEqual(fields["operation"], "PURCHASE")
        self.assertEqual(fields["order_invoice_number"], "ES261212TEST01")
        self.assertNotIn("customer_id", fields)
        self.assertIn("signature", fields)

    def test_signature_matches_sepay_client_for_standard_10_fields(self) -> None:
        order = SimpleNamespace(
            id=uuid.uuid4(),
            order_code="INV-1700000000",
            invoice_number="INV-1700000000",
            total_amount=Decimal("10000.00"),
            user_id=None,
        )
        with patch.object(sepay_service, "settings", self.fake_settings):
            fields = sepay_service.build_checkout_fields(order)

        expected_keys = {
            "merchant",
            "operation",
            "payment_method",
            "order_amount",
            "currency",
            "order_invoice_number",
            "order_description",
            "success_url",
            "error_url",
            "cancel_url",
            "signature",
        }
        self.assertEqual(set(fields.keys()), expected_keys)
        self.assertEqual(fields["payment_method"], "BANK_TRANSFER")

        sdk = SePayClient(self.merchant_id, self.secret_key, env="sandbox")
        fields_without_sig = {k: v for k, v in fields.items() if k != "signature"}
        self.assertEqual(fields["signature"], sdk.sign_fields(fields_without_sig))

    def test_verify_ipn_request_supports_secret_key_and_hmac_signature(self) -> None:
        raw_body = b'{"notification_type":"ORDER_PAID","order":{"order_invoice_number":"ES1"}}'
        sig_hex = hmac.new(self.secret_key.encode(), raw_body, hashlib.sha256).hexdigest()

        with patch.object(sepay_service, "settings", self.fake_settings):
            self.assertTrue(
                sepay_service.verify_ipn_request({"X-Secret-Key": self.secret_key}, raw_body)
            )
            self.assertTrue(
                sepay_service.verify_ipn_request({"X-SePay-Signature": sig_hex}, raw_body)
            )
            self.assertTrue(
                sepay_service.verify_ipn_request({"X-SePay-Signature": f"sha256={sig_hex}"}, raw_body)
            )
            self.assertFalse(
                sepay_service.verify_ipn_request({"X-Secret-Key": "wrong"}, raw_body)
            )
            self.assertFalse(sepay_service.verify_ipn_request({}, raw_body))


if __name__ == "__main__":
    unittest.main()
