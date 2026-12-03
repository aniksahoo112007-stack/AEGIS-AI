import { IncomingMessage, ServerResponse } from 'node:http';
import { Duplex } from 'node:stream';
import type { Socket } from 'node:net';
import type { Express } from 'express';

// Exercise real Express/Node HTTP handlers without opening any network socket.
// This does not verify TCP transport or browser CORS enforcement.
export function injectHttp(app: Express, path: string, init: RequestInit = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const deadline = setTimeout(() => { socket.destroy(); reject(new Error(`In-process HTTP handler did not finish (status ${res.statusCode}, chunks ${chunks.length})`)); }, 2000);
    const socket = new Duplex({ read() {}, write(chunk: Buffer, _encoding, done) { chunks.push(Buffer.from(chunk)); done(); } });
    Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
    const req = new IncomingMessage(socket as unknown as Socket);
    req.method = init.method ?? 'GET'; req.url = path; req.httpVersion = '1.1'; req.httpVersionMajor = 1; req.httpVersionMinor = 1; req.complete = true;
    const headers = new Headers(init.headers); headers.set('host', '127.0.0.1');
    const body = typeof init.body === 'string' ? Buffer.from(init.body) : undefined;
    if (body) headers.set('content-length', String(body.byteLength));
    req.headers = Object.fromEntries(headers.entries());
    const res = new ServerResponse(req);
    res.assignSocket(socket as unknown as Socket);
    socket.on('error', reject); req.on('error', reject); res.on('error', reject);
    res.on('finish', () => {
      clearTimeout(deadline);
      const raw = Buffer.concat(chunks).toString('utf8'); const boundary = raw.indexOf('\r\n\r\n');
      if (boundary < 0) { reject(new Error('No HTTP response generated')); return; }
      const head = raw.slice(0, boundary).split('\r\n');
      const status = Number(head.shift()?.split(' ')[1]);
      const responseHeaders = new Headers();
      for (const line of head) { const colon = line.indexOf(':'); if (colon > 0) responseHeaders.append(line.slice(0, colon), line.slice(colon + 1).trim()); }
      resolve(new Response([204, 304].includes(status) ? null : raw.slice(boundary + 4), { status, headers: responseHeaders }));
      socket.destroy();
    });
    app(req, res);
    if (body) req.push(body);
    req.push(null);
  });
}
