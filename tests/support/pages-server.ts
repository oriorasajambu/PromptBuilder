/** Serves the demo the way GitHub Pages does: below the repository name, with 404.html for unknown addresses. */
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

const ROOT = path.resolve('dist/demo');
const BASE = '/PromptBuilder/';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain',
};

createServer((request, response) => {
  void (async () => {
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    let status = 404;
    let file = path.join(ROOT, '404.html');
    if (pathname.startsWith(BASE)) {
      const wanted = path.join(ROOT, decodeURIComponent(pathname.slice(BASE.length)) || 'index.html');
      const found = wanted.startsWith(ROOT) && (await stat(wanted).catch(() => null))?.isFile();
      if (found) [status, file] = [200, wanted];
    }
    response.writeHead(status, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    response.end(await readFile(file));
  })();
}).listen(4181, '127.0.0.1');
