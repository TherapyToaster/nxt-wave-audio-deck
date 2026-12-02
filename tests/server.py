import http.server,ssl
class H(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        b=open('/tmp/e2e/page.html','rb').read();self.send_response(200);self.send_header('content-type','text/html');self.end_headers();self.wfile.write(b)
    def log_message(self,*a):pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',8443),H)
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);c.load_cert_chain('/tmp/e2e/c.pem','/tmp/e2e/k.pem');s.socket=c.wrap_socket(s.socket,server_side=True);s.serve_forever()
