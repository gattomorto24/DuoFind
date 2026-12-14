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

    # Le prove dal vivo possono salvare un risultato in tests/live/out/
    # (per esempio il catalogo di Vinted): solo nomi semplici, solo lì.
    def do_POST(self):
        name = os.path.basename(self.path.split('?')[0])
        if not self.path.startswith('/save/') or not name or not all(c.isalnum() or c in '-_.' for c in name):
            self.send_response(400)
            self.end_headers()
            return
        size = int(self.headers.get('Content-Length') or 0)
        data = self.rfile.read(size)
        out = os.path.join(ROOT, 'tests', 'live', 'out')
        os.makedirs(out, exist_ok=True)
        with open(os.path.join(out, name), 'wb') as f:
            f.write(data)
        self.send_response(204)
        self.end_headers()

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
