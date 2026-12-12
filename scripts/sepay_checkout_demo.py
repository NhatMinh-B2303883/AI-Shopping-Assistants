"""Generate an auto-submitting HTML form to test SePay Sandbox checkout (10,000 VND).

Usage:
    python scripts/sepay_checkout_demo.py
    python scripts/sepay_checkout_demo.py --amount 10000 --no-open
"""

from __future__ import annotations

import argparse
from decimal import Decimal
import html
import os
from pathlib import Path
import sys
import time
from types import SimpleNamespace
import uuid
import webbrowser

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _load_backend_env() -> None:
    env_file = BACKEND_DIR / ".env"
    if env_file.is_file():
        for raw_line in env_file.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            os.environ.setdefault(key.strip(), val.strip().strip('"').strip("'"))
    os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://postgres:postgres@localhost:5432/ai_shopping")
    os.environ.setdefault("JWT_SECRET_KEY", "demo-local-secret")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate SePay Sandbox auto-submit checkout HTML.")
    parser.add_argument("--amount", type=int, default=10000, help="Order amount in VND (default: 10000)")
    parser.add_argument("--output", type=Path, default=ROOT_DIR / "scripts" / "sepay_demo_checkout.html")
    parser.add_argument("--no-open", action="store_true", help="Do not open browser automatically")
    args = parser.parse_args()

    _load_backend_env()

    from app.service.sepay import build_checkout_fields, get_checkout_url

    invoice_number = f"INV-{int(time.time())}"
    demo_order = SimpleNamespace(
        id=uuid.uuid4(),
        order_code=invoice_number,
        invoice_number=invoice_number,
        total_amount=Decimal(str(args.amount)),
        user_id=None,
    )

    action_url = get_checkout_url()
    fields = build_checkout_fields(demo_order, payment_method="BANK_TRANSFER")

    hidden_inputs = "\n    ".join(
        f'<input type="hidden" name="{html.escape(k)}" value="{html.escape(v)}" />'
        for k, v in fields.items()
    )
    html_doc = f"""<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>SePay Sandbox Checkout Demo ({html.escape(invoice_number)})</title>
</head>
<body>
  <p>Đang chuyển hướng tới cổng thanh toán SePay Sandbox ({args.amount:,} VND)...</p>
  <form id="sepay-demo-form" action="{html.escape(action_url)}" method="POST">
    {hidden_inputs}
    <button type="submit">Thanh toán ngay qua SePay Sandbox</button>
  </form>
  <script>
    document.getElementById("sepay-demo-form").submit();
  </script>
</body>
</html>
"""
    args.output.write_text(html_doc, encoding="utf-8")
    print(f"Generated: {args.output}")
    print(f"Action URL: {action_url}")
    print(f"Invoice: {invoice_number} | Amount: {args.amount} VND | payment_method: {fields['payment_method']}")
    if not args.no_open:
        webbrowser.open(args.output.resolve().as_uri())


if __name__ == "__main__":
    main()
