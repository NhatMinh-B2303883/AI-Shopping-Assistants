import http.server
import os
import socketserver
import sys
import threading
import time

PORT = 3000
DIRECTORY = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend")


class RobustHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def do_GET(self):
        if self.path in ("/favicon.ico", "/favicon.png"):
            self.send_response(204)
            self.end_headers()
            return
        try:
            super().do_GET()
        except BaseException:
            pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        try:
            super().end_headers()
        except BaseException:
            pass

    def log_message(self, format, *args):
        try:
            sys.stderr.write(f"[Frontend] {self.address_string()} - {format % args}\n")
            sys.stderr.flush()
        except BaseException:
            pass

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except BaseException:
            pass


class ThreadedTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def handle_error(self, request, client_address):
        pass


def kill_existing_process_on_port(port):
    if sys.platform == "win32":
        import subprocess
        try:
            output = subprocess.check_output(
                f'netstat -ano | findstr LISTENING | findstr :{port}',
                shell=True, text=True, stderr=subprocess.DEVNULL
            )
            for line in output.strip().splitlines():
                parts = line.strip().split()
                if len(parts) >= 5 and parts[1].endswith(f":{port}"):
                    pid = parts[-1]
                    if pid != str(os.getpid()) and pid != "0":
                        subprocess.run(f"taskkill /F /PID {pid}", shell=True, capture_output=True)
        except BaseException:
            pass


def run_server():
    kill_existing_process_on_port(PORT)
    while True:
        try:
            with ThreadedTCPServer(("", PORT), RobustHTTPRequestHandler) as httpd:
                print(f"[Frontend Server] Chay tai http://localhost:{PORT}", flush=True)
                print(f"[Frontend Server] Thu muc: {DIRECTORY}", flush=True)
                print("[Frontend Server] Che do: Threaded + Robust + NO-CACHE", flush=True)
                httpd.serve_forever()
        except KeyboardInterrupt:
            break
        except BaseException as e:
            sys.stderr.write(f"[Server Warning] Restarting: {e}\n")
            time.sleep(0.5)


if __name__ == "__main__":
    run_server()
