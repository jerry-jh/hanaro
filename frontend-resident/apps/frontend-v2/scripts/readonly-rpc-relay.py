"""Local read-only rate limiter for the documented GIWA public RPC; no value cache."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json, time, threading, requests
lock=threading.Lock()
session=requests.Session()
allowed={'web3_clientVersion','eth_chainId','eth_blockNumber','eth_getBlockByNumber','eth_getBlockByHash','eth_getCode','eth_call','eth_getLogs','eth_getTransactionReceipt','eth_getTransactionByHash','eth_getBalance','net_version'}
class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            data=json.loads(self.rfile.read(int(self.headers.get('Content-Length','0'))))
            if not isinstance(data,dict) or data.get('method') not in allowed:
                self.send_error(403);return
            with lock:
                response=None
                for attempt in range(5):
                    time.sleep(.35 if attempt==0 else 2**attempt)
                    response=session.post('https://sepolia-rpc.giwa.io',json=data,timeout=30)
                    if response.status_code!=429:break
                body=response.content
            self.send_response(response.status_code);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
        except Exception:
            body=json.dumps({'jsonrpc':'2.0','id':None,'error':{'code':-32005,'message':'Public RPC unavailable'}}).encode()
            self.send_response(503);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(body)
    def log_message(self,*args):pass
print('Read-only RPC relay: http://127.0.0.1:8546',flush=True)
ThreadingHTTPServer(('127.0.0.1',8546),Handler).serve_forever()
