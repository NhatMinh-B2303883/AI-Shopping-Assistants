"""Wait for PostgreSQL database to be fully reachable and accepting connections."""
from __future__ import annotations

import os
import socket
import sys
import time


def wait_for_database(max_attempts: int = 30, delay_seconds: float = 2.0) -> bool:
    """Check TCP connectivity to database host and port before starting migrations."""
    db_url = os.environ.get("DATABASE_URL", "")
    host = "db"
    port = 5432

    # Extract host and port if DATABASE_URL is formatted as postgresql+psycopg://user:pass@host:port/dbname
    if "@" in db_url:
        after_at = db_url.split("@")[-1].split("/")[0]
        if ":" in after_at:
            host_part, port_part = after_at.split(":")
            host = host_part.strip()
            try:
                port = int(port_part.strip())
            except ValueError:
                port = 5432
        else:
            host = after_at.strip()

    print(f"[wait_for_db] Dang kiem tra ket noi toi co so du lieu {host}:{port}...")

    for attempt in range(1, max_attempts + 1):
        try:
            with socket.create_connection((host, port), timeout=3.0):
                print(f"[wait_for_db] Ket noi thanh cong toi {host}:{port} (lan thu {attempt})! San sang khoi chay.")
                return True
        except (socket.gaierror, socket.timeout, ConnectionRefusedError, OSError) as exc:
            print(f"[wait_for_db] [{attempt}/{max_attempts}] DB chua san sang ({exc}). Thu lai sau {delay_seconds}s...")
            time.sleep(delay_seconds)

    print(f"[wait_for_db] ERROR: Khong the ket noi toi {host}:{port} sau {max_attempts * delay_seconds}s.", file=sys.stderr)
    return False


if __name__ == "__main__":
    if not wait_for_database():
        sys.exit(1)
