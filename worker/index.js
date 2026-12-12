import { campuses, categories, dayMs, lifetime, shanghaiDate, hasPrivateInfo } from '../docs/shared.js';

const fields = 'id, kind, title, category, campus, place, day, description, created, closed, photo IS NOT NULL AS hasPhoto';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function check(ok, status = 400, code = 'invalid') {
  if (!ok) throw new ApiError(status, code);
}

function clean(input, max, min = 1) {
  check(typeof input === 'string');
  const value = input.normalize('NFC').replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  check(value.length >= min && value.length <= max);
  return value;
}

function postData(data) {
  check(['lost', 'found'].includes(data.kind) && categories.includes(data.category) && campuses.includes(data.campus));
  const day = data.day;
  check(typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= shanghaiDate()
    && day >= shanghaiDate(Date.now() - 365 * dayMs) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0, 10) === day, 400, 'invalidDay');
  const title = clean(data.title, 60);
  const place = clean(data.place, 60);
  const description = clean(data.description, 500, 0);
  check(![title, place, description].some(hasPrivateInfo), 400, 'privateInfo');
  return [title, data.category, data.campus, place, day, description];
}

function decodePhoto(data) {
  if (!data.photo) return null;
  check(data.category !== 'card' && typeof data.photo === 'string' && data.photo.length <= 300000, 400, 'photoError');
  let bytes;
  try { bytes = Uint8Array.from(atob(data.photo), char => char.charCodeAt(0)); }
  catch { throw new ApiError(400, 'photoError'); }
  check(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
    bytes.at(-2) === 255 && bytes.at(-1) === 217, 400, 'photoError');
  return bytes.buffer;
}

async function readBody(request) {
  check(request.headers.get('Content-Type')?.split(';')[0] === 'application/json', 415);
  check(Number(request.headers.get('Content-Length')) <= 310000, 413, 'photoError');
  const raw = await request.text();
  check(raw.length <= 310000, 413, 'photoError');
  let value;
  try { value = JSON.parse(raw); } catch { throw new ApiError(400, 'invalid'); }
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value;
}

async function identify(request) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '')?.[1];
  check(token, 401, 'badKey');
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

async function mine(db, who, cutoff) {
  const [posts, inbox, sent] = await db.batch([
    db.prepare('SELECT ' + fields + ' FROM posts WHERE owner = ? AND created > ? ORDER BY created DESC').bind(who, cutoff),
    db.prepare('SELECT c.id, c.post_id, c.note, c.contact, c.created FROM clues c JOIN posts p ON p.id = c.post_id WHERE p.owner = ? AND p.created > ? ORDER BY c.created DESC').bind(who, cutoff),
    db.prepare('SELECT c.id, c.post_id, c.note, c.contact, c.created FROM clues c JOIN posts p ON p.id = c.post_id WHERE c.sender = ? AND p.created > ? ORDER BY c.created DESC').bind(who, cutoff)
  ]);
  return { posts: posts.results, inbox: inbox.results, sent: sent.results };
}

async function createPost(db, who, data) {
  check(uuid.test(data.id));
  const result = await db.prepare('INSERT INTO posts (id, owner, kind, title, category, campus, place, day, description, photo, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(data.id, who, data.kind, ...postData(data), decodePhoto(data), Date.now()).run();
  if (!result.meta.changes) {
    const previous = await db.prepare('SELECT id FROM posts WHERE id = ? AND owner = ?').bind(data.id, who).first();
    check(previous, 409, 'unavailable');
  }
  return { id: data.id };
}

async function updatePost(db, who, id, data, cutoff) {
  let result;
  if (data.close === true) {
    result = await db.prepare('UPDATE posts SET closed = COALESCE(closed, ?), photo = NULL WHERE id = ? AND owner = ?')
      .bind(Date.now(), id, who).run();
  } else {
    const keep = data.keepPhoto === true && data.category !== 'card';
    result = await db.prepare('UPDATE posts SET title = ?, category = ?, campus = ?, place = ?, day = ?, description = ?, photo = CASE WHEN ? THEN photo ELSE ? END WHERE id = ? AND owner = ? AND kind = ? AND closed IS NULL AND created > ?')
      .bind(...postData(data), keep ? 1 : 0, decodePhoto(data), id, who, data.kind, cutoff).run();
  }
  check(result.meta.changes, 404, 'unavailable');
  return { id };
}

async function sendClue(db, who, postId, data, cutoff) {
  check(uuid.test(data.id));
  // Check availability and insert in one statement, even if the publisher closes the post concurrently.
  const result = await db.prepare('INSERT INTO clues (id, post_id, sender, note, contact, created) SELECT ?, id, ?, ?, ?, ? FROM posts WHERE id = ? AND owner <> ? AND closed IS NULL AND created > ? ON CONFLICT DO NOTHING')
    .bind(data.id, who, clean(data.note, 400), clean(data.contact, 100, 3), Date.now(), postId, who, cutoff).run();
  if (!result.meta.changes) {
    const existing = await db.prepare('SELECT id FROM clues WHERE post_id = ? AND sender = ?').bind(postId, who).first();
    check(existing, 404, 'unavailable');
    check(existing.id === data.id, 409, 'alreadySent');
  }
  return { id: data.id };
}

async function route(request, env, headers) {
  const { pathname } = new URL(request.url);
  const db = env.DB;
  const cutoff = Date.now() - lifetime;
  const method = request.method;
  if (method === 'GET' && pathname === '/api/posts') {
    const rows = await db.prepare('SELECT ' + fields + ' FROM posts WHERE closed IS NULL AND created > ? ORDER BY created DESC, id').bind(cutoff).all();
    return { posts: rows.results };
  }
  const photo = pathname.match(/^\/api\/posts\/([a-f0-9-]{36})\/photo$/);
  if (photo && method === 'GET') {
    const row = await db.prepare('SELECT photo FROM posts WHERE id = ? AND closed IS NULL AND created > ?')
      .bind(photo[1], cutoff).first();
    check(row?.photo, 404, 'unavailable');
    return new Response(new Uint8Array(row.photo), { headers: { ...headers, 'Content-Type': 'image/jpeg' } });
  }
  const who = await identify(request);
  if (method === 'GET' && pathname === '/api/mine') return mine(db, who, cutoff);
  if (env.WRITES) {
    const rate = await env.WRITES.limit({ key: request.headers.get('CF-Connecting-IP') || 'local' });
    check(rate.success, 429, 'slowDown');
  }
  const target = pathname.match(/^\/api\/(posts|clues)\/([a-f0-9-]{36})$/);
  if (method === 'DELETE' && target) {
    const sql = target[1] === 'posts' ? 'DELETE FROM posts WHERE id = ? AND owner = ?' : 'DELETE FROM clues WHERE id = ? AND sender = ?';
    const result = await db.prepare(sql).bind(target[2], who).run();
    check(result.meta.changes, 404, 'unavailable');
    return { id: target[2] };
  }
  if (method === 'POST' && pathname === '/api/posts') return createPost(db, who, await readBody(request));
  if (method === 'PATCH' && target?.[1] === 'posts') return updatePost(db, who, target[2], await readBody(request), cutoff);
  const clue = pathname.match(/^\/api\/posts\/([a-f0-9-]{36})\/clues$/);
  if (method === 'POST' && clue) return sendClue(db, who, clue[1], await readBody(request), cutoff);
  throw new ApiError(404, 'unavailable');
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = env.SITE_ORIGIN === 'same-origin' ? new URL(request.url).origin : env.SITE_ORIGIN;
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Vary': 'Origin' };
    if (origin && origin === allowed) {
      headers['Access-Control-Allow-Origin'] = origin;
    } else if (origin || request.method !== 'GET') {
      return Response.json({ error: 'unavailable' }, { status: 403, headers });
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        ...headers, 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400'
      } });
    }
    try {
      const result = await route(request, env, headers);
      return result instanceof Response ? result : Response.json(result, { headers });
    } catch (error) {
      if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.status, headers });
      console.error('Lost API', request.method, new URL(request.url).pathname, error.name);
      return Response.json({ error: 'network' }, { status: 500, headers });
    }
  },
  async scheduled(event, env) {
    await env.DB.prepare('DELETE FROM posts WHERE created <= ?').bind(event.scheduledTime - lifetime).run();
  }
};
