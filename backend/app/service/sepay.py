"""SePay Payment Gateway integration service (Sandbox & Production).

Uses `sepay-pg` SDK for environment URLs and REST queries, while enforcing
SePay's documented field-filtering and HMAC-SHA256 Base64 signing rules
(skipping empty, 0, or "0" values in signed_fields) and supporting both
X-Secret-Key and X-SePay-Signature IPN verification.
"""

from __future__ import annotations

import base64
from collections.abc import Mapping
import hashlib
import hmac
from typing import Any

import requests
from sepay_pg import SePayClient

from app.core.config import settings
from app.models.order import Order

# Exact field order documented by SePay Payment Gateway (and sepay-pg SDK)
SIGNED_FIELDS_ORDER: tuple[str, ...] = (
    "merchant",
    "operation",
    "payment_method",
    "order_amount",
    "currency",
    "order_invoice_number",
    "order_description",
    "customer_id",
    "success_url",
    "error_url",
    "cancel_url",
)


def _is_empty_signed_value(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, (int, float)) and value == 0:
        return True
    s = str(value).strip()
    return s == "" or s == "0"


def get_sepay_client() -> SePayClient:
    merchant_id = (settings.sepay_merchant_id or "").strip()
    secret_key = (settings.sepay_secret_key or "").strip()
    if not merchant_id or not secret_key:
        raise ValueError("SEPAY_MERCHANT_ID and SEPAY_SECRET_KEY must be configured in .env")
    return SePayClient(
        merchant_id=merchant_id,
        secret_key=secret_key,
        env=(settings.sepay_env or "sandbox").strip().lower(),
    )


def get_checkout_url() -> str:
    return get_sepay_client().checkout_url


def sign_checkout_fields(fields: Mapping[str, Any], secret_key: str) -> str:
    """Create Base64(HMAC-SHA256(raw_string, secret_key)) over non-empty fields."""
    signed_pairs: list[str] = []
    for key in SIGNED_FIELDS_ORDER:
        val = fields.get(key)
        if not _is_empty_signed_value(val):
            signed_pairs.append(f"{key}={val}")

    raw_string = ",".join(signed_pairs)
    digest = hmac.new(
        secret_key.encode("utf-8"),
        raw_string.encode("utf-8"),
        hashlib.sha256,
    ).digest()
    return base64.b64encode(digest).decode("utf-8")


def build_checkout_fields(
    order: Order,
    payment_method: str = "BANK_TRANSFER",
) -> dict[str, str]:
    """Build and sign checkout form fields for submitting POST to SePay."""
    client = get_sepay_client()
    invoice_number = order.invoice_number or order.order_code
    amount_int = int(order.total_amount)
    if amount_int <= 0:
        raise ValueError("Order total_amount must be greater than 0 for SePay checkout")

    base_url = (settings.public_base_url or "http://localhost:3000").rstrip("/")
    resolved_payment_method = (payment_method or "BANK_TRANSFER").strip() or "BANK_TRANSFER"
    raw_fields: dict[str, Any] = {
        "merchant": client.merchant_id,
        "operation": "PURCHASE",
        "payment_method": resolved_payment_method,
        "order_amount": str(amount_int),
        "currency": "VND",
        "order_invoice_number": invoice_number,
        "order_description": f"Thanh toan don hang {invoice_number}",
        "customer_id": str(order.user_id) if order.user_id is not None else "",
        "success_url": f"{base_url}/?sepay=success&invoice={invoice_number}",
        "error_url": f"{base_url}/?sepay=error&invoice={invoice_number}",
        "cancel_url": f"{base_url}/?sepay=cancel&invoice={invoice_number}",
    }

    # Omit empty / 0 / "0" fields per SePay signing specification
    fields: dict[str, str] = {
        k: str(v) for k, v in raw_fields.items() if not _is_empty_signed_value(v)
    }
    fields["signature"] = sign_checkout_fields(fields, client.secret_key)
    return fields


def verify_ipn_request(headers: Mapping[str, str], raw_payload: bytes) -> bool:
    """Verify SePay IPN request authenticity.

    Supports both SePay IPN authentication mechanisms:
    1. `X-Secret-Key` header (SECRET_KEY mode in SePay IPN configuration).
    2. `X-SePay-Signature` header (HMAC-SHA256 hex digest of raw body).
    """
    normalized_headers = {k.lower(): v for k, v in headers.items()}
    ipn_secret = (settings.sepay_ipn_secret_key or settings.sepay_secret_key or "").strip()
    if not ipn_secret:
        return False

    provided_secret = (normalized_headers.get("x-secret-key") or "").strip()
    if provided_secret:
        return hmac.compare_digest(provided_secret, ipn_secret)

    sig_header = (normalized_headers.get("x-sepay-signature") or "").strip()
    if sig_header:
        candidate = sig_header[7:] if sig_header.lower().startswith("sha256=") else sig_header
        expected_hex = hmac.new(
            ipn_secret.encode("utf-8"),
            raw_payload,
            hashlib.sha256,
        ).hexdigest()
        return hmac.compare_digest(expected_hex, candidate)

    return False


def fetch_sepay_order_status(invoice_number: str) -> dict[str, Any]:
    """Query SePay REST API for an order by order_invoice_number (Basic Auth).

    Note: sepay-pg==1.0.0 calls `/v1/orders/{id}`, whereas SePay's documented
    endpoint is `GET /v1/order/detail/{order_invoice_number}`.
    """
    client = get_sepay_client()
    url = f"{client.api_url}/v1/order/detail/{invoice_number}"
    response = requests.get(url, auth=(client.merchant_id, client.secret_key), timeout=15)
    response.raise_for_status()
    return response.json()

