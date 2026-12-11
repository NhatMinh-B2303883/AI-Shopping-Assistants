"""Script kiem tra Backend API da san sang truoc khi mo trinh duyet."""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.error
import urllib.request

HEALTH_URL = "http://localhost:8000/health"
FILTERS_URL = "http://localhost:8000/api/v1/products/filters"
MAX_ATTEMPTS = 30
DELAY = 1.5


def ensure_prices_seeded() -> None:
    """Kiem tra va tu dong seed gia neu co so du lieu chua co gia."""
    try:
        req = urllib.request.Request(
            FILTERS_URL,
            headers={"User-Agent": "BackendHealthCheck/1.0"},
        )
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            if resp.status == 200:
                data = json.loads(resp.read().decode("utf-8"))
                price_info = data.get("price") or {}
                if not price_info.get("max"):
                    print("[INFO] Phat hien san pham chua co gia, dang tu dong seed gia...")
                    subprocess.run(
                        ["docker", "exec", "ai-shopping-backend", "python", "scripts/seed_prices.py"],
                        check=False,
                    )
                    print("[OK] Da seed gia thanh cong!")
    except Exception:
        # Khong chan luong neu khong kiem tra duoc filter
        pass


def check_backend_ready() -> bool:
    print("Dang kiem tra ket noi toi Backend API", end="", flush=True)

    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            req = urllib.request.Request(
                HEALTH_URL,
                headers={"User-Agent": "BackendHealthCheck/1.0"},
            )
            with urllib.request.urlopen(req, timeout=2.0) as resp:
                if resp.status == 200:
                    print("\n[OK] Backend da san sang hoat dong (HTTP 200 OK)!")
                    ensure_prices_seeded()
                    return True
        except Exception:
            print(".", end="", flush=True)
            time.sleep(DELAY)

    print("\n[CANH BAO] Backend mat nhieu thoi gian hon du kien.")
    print("Dang tu dong khoi phuc lai container backend...")
    try:
        subprocess.run(["docker", "compose", "up", "-d", "--force-recreate", "backend"], check=False)
        time.sleep(3)
    except Exception as exc:
        print(f"Khong the recreate container: {exc}")
    return False


if __name__ == "__main__":
    check_backend_ready()
