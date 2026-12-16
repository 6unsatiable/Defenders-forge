'use strict';
// HTTP plumbing for server.js: security headers, a JSON reply helper, request body reading, errors with a status code,
// static file serving (ETag, 304, gzip) and optional request logging. No dependencies.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

/** An error that carries the HTTP status to answer with. */
class HttpError extends Error {
  /** @param {number} status @param {string} message @param {object} [extra] extra fields for the JSON body */
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

// Pages and scripts are all our own files (no inline script, no inline event handlers, no remote content), so scripts are
// restricted to 'self'. The pages and ui.css use inline <style> blocks and style="" attributes, so styles keep 'unsafe-inline'
// (styles cannot run code; moving them out is a larger change than this header is worth). Images may be data: / blob: URLs
// (item icons, rendered previews). See docs/architecture-server.md.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Headers added to every response. */
const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
});

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.woff2': 'font/woff2',
};
const COMPRESSIBLE = /^(text\/|application\/json|image\/svg)/;

/** Reads a JSON request body (max 5 MB). Empty body is {}. Rejects with HttpError 413 / 400. */
function readJson(req, limit = 5e6) {
  return new Promise((resolve, reject) => {
    let s = '', size = 0, done = false;
    req.setEncoding('utf8');
    req.on('data', c => {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; req.pause(); reject(new HttpError(413, 'Request too large')); return; }
      s += c;
    });
    req.on('end', () => {
      if (done) return;
      try { resolve(JSON.parse(s || '{}')); } catch { reject(new HttpError(400, 'Request body is not valid JSON')); }
    });
    req.on('error', e => { if (!done) { done = true; reject(e); } });
  });
}

/**
 * Static file server for one flat folder (web/). Files are read on demand and cached by mtime + size, so editing a
 * file while the tool runs shows up on the next request. Answers ETag / If-None-Match with 304, and gzip for text types.
 * @param {string} dir
 * @returns {{ find(name: string): object|null, serve(req: object, res: object, entry: object, status?: number): void }}
 */
function staticFiles(dir) {
  const cache = new Map();
  function find(name) {
    if (!name || (/[\\/\0:]/.test(name) && !/^lang\/[A-Za-z]{2,3}(-[A-Za-z]{2,4})?\.json$/.test(name))) return null; // no folders, no NUL, no ':' (Windows alternate data streams: file.js::$DATA)
    const file = path.join(dir, name);
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    if (!st.isFile()) return null;
    let e = cache.get(name);
    if (!e || e.mtimeMs !== st.mtimeMs || e.size !== st.size) {
      const body = fs.readFileSync(file);
      const type = TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
      e = { name, mtimeMs: st.mtimeMs, size: st.size, body, type, gz: null, etag: '"' + crypto.createHash('sha1').update(body).digest('base64url').slice(0, 20) + '"' };
      cache.set(name, e);
    }
    return e;
  }
  function serve(req, res, e, status = 200) {
    const headers = { 'Content-Type': e.type, 'Cache-Control': 'no-cache', ETag: e.etag, Vary: 'Accept-Encoding' };
    if (status === 200 && req.headers['if-none-match'] === e.etag) { res.writeHead(304, headers); return res.end(); }
    let body = e.body;
    if (COMPRESSIBLE.test(e.type) && e.size > 1024 && acceptsGzip(req.headers['accept-encoding'])) {
      e.gz ||= zlib.gzipSync(e.body, { level: 6 });
      body = e.gz; headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  return { find, serve };
}

/** True when an Accept-Encoding header allows gzip ("gzip;q=0" means no). @param {string} [h] */
function acceptsGzip(h) {
  const m = /(?:^|[\s,])(?:x-)?gzip\s*(?:;\s*q\s*=\s*([0-9.]+))?\s*(?:,|$)/i.exec(h || '');
  return !!m && !(m[1] !== undefined && !(parseFloat(m[1]) > 0));
}

/** Request log line writer; a no-op unless enabled. @param {boolean} on */
function requestLogger(on) {
  if (!on) return () => {};
  return (req, res, started) => res.on('finish', () => console.log(`${new Date().toISOString()} ${req.method} ${req.url.slice(0, 200)} ${res.statusCode} ${Date.now() - started}ms`));
}

module.exports = { acceptsGzip, HttpError, SECURITY_HEADERS, CSP, TYPES, readJson, staticFiles, requestLogger };
