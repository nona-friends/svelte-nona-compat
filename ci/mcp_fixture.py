"""Loopback MCP tool for both the synthetic service and the hosted Chat UI server."""
import json
import secrets
import sys
import threading
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

VERSION = '2025-06-18'
WEATHER = dict(name='weather', description='Get a synthetic forecast for a city',
               annotations=dict(readOnlyHint=True),
               inputSchema=dict(type='object', properties={'city': {'type': 'string'}},
                                required=['city'], additionalProperties=False))


class Handler(BaseHTTPRequestHandler):
    timeout = 3

    def log_message(self, *args):
        pass

    def endpoint(self):
        host = f'127.0.0.1:{self.server.server_port}'
        if self.headers.get('Host') != host or self.headers.get('Origin') not in (None, 'http://' + host):
            self.send_error(403)
        elif self.path != '/mcp':
            self.send_error(404)
        elif self.server.receipts and self.headers.get_all('X-Fixture-Auth') != ['local-only']:
            print('Rejected MCP request without the configured server header')
            self.send_error(403)
        else:
            return True

    def do_GET(self):
        if self.endpoint():
            self.send_response(405)  # No optional server-sent events.
            self.send_header('Allow', 'POST')
            self.end_headers()

    do_DELETE = do_GET

    def do_POST(self):
        if not self.endpoint():
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 8192 or self.headers.get_content_type() != 'application/json':
                return self.send_error(400)
            rpc = json.loads(self.rfile.read(length).decode())
        except (ValueError, RecursionError):
            return self.send_error(400)
        if not isinstance(rpc, dict) or rpc.get('jsonrpc') != '2.0':
            return self.send_error(400)
        method, params = rpc.get('method'), rpc.get('params', {})
        # Chat UI's SDK v2 probes modern discovery before negotiating the
        # 2025 transport. Unknown discovery must get a JSON-RPC response.
        if method not in ('initialize', 'server/discover') and self.headers.get('MCP-Protocol-Version') != VERSION:
            return self.send_error(400)
        if method == 'notifications/initialized' and 'id' not in rpc and self.server.phase:
            self.server.phase = 'ready'
            self.send_response(202)
            self.send_header('Content-Length', '0')
            return self.end_headers()
        if not isinstance(params, dict) or type(rpc.get('id')) not in (int, str):
            return self.send_error(400)
        reply = dict(jsonrpc='2.0', id=rpc['id'])
        if method == 'initialize' and isinstance(params.get('protocolVersion'), str):
            # Listing, health checks and the call use separate clients. A new
            # initialize must not reset another client's completed handshake.
            if not self.server.phase:
                self.server.phase = 'starting'
            reply['result'] = dict(protocolVersion=VERSION, capabilities={'tools': {}},
                                   serverInfo=dict(name='fixture-weather', version='1'))
        elif method == 'ping':
            reply['result'] = {}
        elif method == 'tools/list' and self.server.phase == 'ready':
            reply['result'] = dict(tools=[WEATHER])
        elif method == 'tools/call' and self.server.phase == 'ready':
            args = params.get('arguments')
            city = args.get('city') if isinstance(args, dict) else None
            if self.server.receipts and (self.server.receipts / 'weather.txt').exists():
                (self.server.receipts / 'weather.duplicate').touch()
                reply['error'] = dict(code=-32600, message='Duplicate tool invocation')
            elif (params.get('name') != 'weather' or not isinstance(city, str) or args != {'city': city}
                    or not city.strip() or len(city) > 100 or not city.isprintable()):
                reply['error'] = dict(code=-32602, message='Invalid weather call')
            else:
                # Only the HTTP tool knows the nonce. The UI must recover it from the saved reply.
                text = f'Sunny in {city} · {secrets.token_hex(8)}'
                if self.server.receipts:
                    with (self.server.receipts / 'weather.txt').open('x', encoding='utf-8') as receipt:
                        receipt.write(text)
                reply['result'] = dict(content=[dict(type='text', text=text)], isError=False)
        else:
            reply['error'] = dict(code=-32601, message='Method unavailable')
        body = json.dumps(reply, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        if self.server.receipts and method in ('initialize', 'tools/list', 'tools/call'):
            print('PASS' if 'result' in reply else 'FAIL', 'upstream MCP', method, flush=True)


class Service(HTTPServer):
    phase = None
    receipts = None

    def call(self, city):
        # Use direct loopback connections even on runners configured with a proxy.
        def post(method, request_id=None, **params):
            data = dict(jsonrpc='2.0', method=method)
            if request_id is not None:
                data.update(id=request_id, params=params)
            headers = {'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'}
            if method != 'initialize':
                headers['MCP-Protocol-Version'] = VERSION
            conn = HTTPConnection(*self.server_address, timeout=3)
            try:
                conn.request('POST', '/mcp', json.dumps(data).encode(), headers)
                response = conn.getresponse()
                body = response.read()
                if request_id is None:
                    if response.status != 202 or body:
                        raise ValueError('MCP notification was not accepted')
                    return
                if response.status != 200 or response.headers.get_content_type() != 'application/json':
                    raise ValueError('MCP HTTP failure on ' + method)
                reply = json.loads(body.decode())
                if reply.get('jsonrpc') != '2.0' or reply.get('id') != request_id or 'error' in reply:
                    raise ValueError('MCP JSON-RPC failure on ' + method)
                return reply['result']
            finally:
                conn.close()

        with self.lock:
            init = post('initialize', 1, protocolVersion=VERSION, capabilities={},
                        clientInfo=dict(name='fixture-chat-ui', version='1'))
            if init['protocolVersion'] != VERSION or 'tools' not in init['capabilities']:
                raise ValueError('MCP tools unavailable')
            post('notifications/initialized')
            tool, = post('tools/list', 2)['tools']
            if tool['name'] != 'weather' or tool['inputSchema']['required'] != ['city']:
                raise ValueError('Unexpected weather schema')
            result = post('tools/call', 3, name=tool['name'], arguments={'city': city})
            part, = result['content']
            if result.get('isError') or part['type'] != 'text' or not part['text'].startswith(f'Sunny in {city} · '):
                raise ValueError('Unexpected MCP result')
            print('PASS MCP initialize, notifications/initialized, tools/list, tools/call', flush=True)
            return part['text']

    def close(self):
        self.shutdown()
        self.thread.join()
        self.server_close()


def start():
    service = Service(('127.0.0.1', 0), Handler)
    service.url = f'http://127.0.0.1:{service.server_port}/mcp'
    service.lock = threading.Lock()
    service.thread = threading.Thread(target=service.serve_forever, daemon=True)
    service.thread.start()
    return service


if __name__ == '__main__':
    directory = Path(sys.argv[1])
    directory.mkdir(parents=True, exist_ok=True)
    if any((directory / name).exists() for name in ('weather.txt', 'weather.duplicate')):
        raise FileExistsError('Use a fresh directory for the MCP receipts')
    with Service(('127.0.0.1', 8791), Handler) as httpd:
        httpd.receipts = directory
        print('READY MCP http://127.0.0.1:8791/mcp', flush=True)
        httpd.serve_forever()
