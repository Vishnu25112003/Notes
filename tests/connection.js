// Sits between an app and the test server, so a test can cut the connection like a real one
import { createServer, request } from 'node:http';

export async function startConnection(serverPort) {
  // mode: 'up' | 'down' | 'no answer' (the server gets it, but the answer is lost) | 'old server' (no /sync yet)
  const link = { mode: 'up', seen: [] };
  const proxy = createServer((req, res) => {
    if (link.mode === 'down') return req.socket.destroy();
    if (link.mode === 'old server' && req.url.startsWith('/api/sync')) { res.writeHead(404); return res.end('{}'); }
    link.seen.push(`${req.method} ${req.url}`);
    const lost = link.mode === 'no answer';
    const onward = request({ port: serverPort, host: 'localhost', method: req.method, path: req.url, headers: req.headers }, answer => {
      if (lost) { answer.resume(); answer.on('end', () => req.socket.destroy()); return; }
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
    });
    onward.on('error', () => req.socket.destroy());
    req.pipe(onward);
  });
  await new Promise(r => proxy.listen(0, r));
  link.port = proxy.address().port;
  link.stop = () => { proxy.close(); proxy.closeAllConnections(); };
  return link;
}
