/**
 * 预览构建产物的最小静态服务器。
 *   node tools/serve.ts <目录> [端口] [--host] [--open]
 *   --host 局域网内的手机也能访问；--open 启动后打开浏览器
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.pdf': 'application/pdf' };

export function serve(dir: string, port: number, host = '127.0.0.1'): Promise<http.Server> {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    let rel: string;
    try { rel = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    let file = path.join(root, rel);
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, host, () => ok(server)); });
}

if (import.meta.main) {
  const args = process.argv.slice(2), lan = args.includes('--host');
  const [dir, port = '4180'] = args.filter((a) => !a.startsWith('--'));
  if (!dir || !fs.existsSync(dir)) { console.error('目录不存在，请先运行 npm run build'); process.exit(1); }
  await serve(dir, Number(port), lan ? '0.0.0.0' : '127.0.0.1').catch((e: NodeJS.ErrnoException) => { console.error(e.code === 'EADDRINUSE' ? `端口 ${port} 已被占用。可能已经启动过，直接打开 http://localhost:${port}/ 即可` : e.message); process.exit(1); });
  console.log(`http://localhost:${port}/   按 Ctrl+C 停止`);
  if (args.includes('--open')) { const [cmd, ...rest] = process.platform === 'win32' ? ['cmd', '/c', 'start', ''] : [process.platform === 'darwin' ? 'open' : 'xdg-open']; spawn(cmd!, [...rest, `http://localhost:${port}/`], { stdio: 'ignore', detached: true }).unref(); }
  if (lan) for (const a of Object.values(os.networkInterfaces()).flat()) if (a?.family === 'IPv4' && !a.internal) console.log(`http://${a.address}:${port}/  （局域网 HTTP 下浏览器不允许离线缓存与定位，正式使用请部署到 HTTPS）`);
}
