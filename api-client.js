// Talks to the server. Errors carry `code` (from the server) or code 'offline'.
window.API = (function () {
  async function call(method, path, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body instanceof Blob) { opts.body = body; opts.headers['Content-Type'] = 'image/jpeg'; }
    else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
    let res;
    try {
      res = await fetch(`/api/${path}`, opts);
    } catch {
      throw Object.assign(new Error('No internet connection.'), { code: 'offline' });
    }
    if (res.ok) return (res.headers.get('Content-Type') || '').startsWith('image/') ? res.blob() : res.json();
    const info = await res.json().catch(() => ({}));
    throw Object.assign(new Error(info.message || 'The server could not be reached. Try again.'), { code: info.error || 'server', current: info.current });
  }
  return { get: p => call('GET', p), put: (p, b) => call('PUT', p, b), post: (p, b = {}) => call('POST', p, b), del: p => call('DELETE', p) };
})();
