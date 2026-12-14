# Serve la cartella di DuoFind su http://127.0.0.1:8766 con i permessi che
# servono a una pagina https (Vinted) per leggere i file: CORS e
# «Private Network Access». Solo per le prove dal vivo di tests/live/.
#
#   python tools/live-server.py
import http.server
import os
import socketserver

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8766


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Private-Network', 'true')
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def log_message(self, fmt, *args):
        pass


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == '__main__':
    print(f'DuoFind prove dal vivo: http://127.0.0.1:{PORT}/', flush=True)
    Server(('127.0.0.1', PORT), Handler).serve_forever()
