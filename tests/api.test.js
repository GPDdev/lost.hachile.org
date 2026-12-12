import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker/index.js';
import { lifetime, shanghaiDate, dayMs, matches } from '../docs/shared.js';

const origin = 'https://lost.hachile.org';
const owner = 'a'.repeat(64);
const sender = 'b'.repeat(64);
const stranger = 'c'.repeat(64);
const post = {
  id: crypto.randomUUID(), kind: 'lost', title: 'Blue bag', category: 'bags', campus: 'siping',
  day: shanghaiDate(), place: 'Library', description: '帆布包'
};
const path = '/posts/' + post.id;
const clue = { id: crypto.randomUUID(), note: 'I found a bag', contact: 'example@example.org' };

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(new URL('../worker/migrations/0001_lost.sql', import.meta.url), 'utf8'));
  const env = {
    SITE_ORIGIN: origin,
    DB: {
      prepare(sql) {
        const query = db.prepare(sql);
        return { bind(...values) {
          const args = values.map(v => v instanceof ArrayBuffer ? Buffer.from(v) : v);
          return {
            first: () => query.get(...args),
            all: () => ({ results: query.all(...args) }),
            run: () => ({ meta: query.run(...args) })
          };
        } };
      },
      batch: stmts => stmts.map(stmt => stmt.all())
    }
  };
  async function call(route, key, method = 'GET', body, source = origin) {
    const headers = { 'Content-Type': 'application/json', Origin: source };
    if (key) headers.Authorization = 'Bearer ' + key;
    return worker.fetch(new Request('https://lost-api.hachile.org/api' + route,
      { headers, method, body: JSON.stringify(body) }), env);
  }
  const list = async key => (await call(key ? '/mine' : '/posts', key)).json();
  return { db, call, list, env };
}

test('public posts omit credentials and private replies, including those from other senders', async t => {
  const { call, list, db } = setup(t);
  assert.equal((await call('/posts', owner, 'POST', post)).status, 200);
  assert.equal((await call('/posts', owner, 'POST', post)).status, 200);
  assert.equal((await call(path + '/clues', sender, 'POST', clue)).status, 200);
  assert.equal((await call(path + '/clues', sender, 'POST', { ...clue, id: crypto.randomUUID() })).status, 409);
  const board = await list();
  assert.equal(board.posts.length, 1);
  assert.equal(board.posts[0].title, post.title);
  assert.ok(!JSON.stringify(board).includes(clue.contact));
  assert.ok(!('owner' in board.posts[0]));
  assert.notEqual(db.prepare('SELECT owner FROM posts').get().owner, owner);
  assert.equal((await list(owner)).inbox[0].contact, clue.contact);
  assert.equal((await list(sender)).sent[0].note, clue.note);
  assert.deepEqual(await list(stranger), { posts: [], sent: [], inbox: [] });
  assert.equal((await call('/clues/' + clue.id, owner, 'DELETE')).status, 404);
  assert.equal((await call('/clues/' + clue.id, sender, 'DELETE')).status, 200);
  assert.equal((await list(owner)).inbox.length, 0);
});

test('editing, photo visibility, closing and deletion are scoped to the publisher', async t => {
  const { call, list } = setup(t);
  const data = { ...post, photo: '/9j/2Q==' };
  assert.equal((await call('/posts', owner, 'POST', data)).status, 200);
  assert.equal((await call(path + '/photo')).headers.get('Content-Type'), 'image/jpeg');
  assert.equal((await call(path, sender, 'DELETE')).status, 404);
  assert.equal((await call(path, stranger, 'PATCH', post)).status, 404);
  assert.equal((await call(path, owner, 'PATCH', { ...post, title: 'Blue tote', keepPhoto: true })).status, 200);
  assert.equal((await list()).posts[0].hasPhoto, 1);
  assert.equal((await list()).posts[0].title, 'Blue tote');
  assert.equal((await call(path + '/clues', sender, 'POST', clue)).status, 200);
  assert.equal((await call(path, owner, 'PATCH', { close: true })).status, 200);
  assert.equal((await call(path + '/clues', stranger, 'POST', clue)).status, 404);
  assert.equal((await call(path + '/photo')).status, 404);
  assert.equal((await list(sender)).sent.length, 0);
  assert.equal((await list()).posts.length, 0);
  assert.ok((await list(owner)).posts[0].closed);
  assert.equal((await call(path, owner, 'DELETE')).status, 200);
  assert.equal((await list(owner)).posts.length, 0);
});

test('expiry immediately hides records and scheduled cleanup cascades to replies', async t => {
  const { call, list, db, env } = setup(t);
  await call('/posts', owner, 'POST', post);
  await call(path + '/clues', sender, 'POST', clue);
  db.prepare('UPDATE posts SET created=?').run(Date.now() - lifetime);
  assert.equal((await list()).posts.length, 0);
  assert.equal((await list(sender)).sent.length, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM clues').get().n, 1);
  await worker.scheduled({ scheduledTime: Date.now() }, env);
  for (const table of ['posts', 'clues']) assert.equal(db.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
});

test('origin, token, privacy, time and rate restrictions', async t => {
  const { call, env } = setup(t);
  assert.equal((await call('/posts', null, 'OPTIONS')).headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal((await call('/posts', owner, 'POST', post, 'https://example.org')).status, 403);
  assert.equal((await call('/mine')).status, 401);
  for (const bad of [{ campus: 'invalid' }, { category: 'card', photo: '/9j/2Q==' },
    { title: '０１２３４５６' }, { description: 'test@example.org' }, { day: shanghaiDate(Date.now() + dayMs) }]) {
    assert.equal((await call('/posts', owner, 'POST', { ...post, ...bad })).status, 400);
  }
  env.WRITES = { limit: async () => ({ success: false }) };
  assert.equal((await call('/posts', owner, 'POST', post)).status, 429);
});

test('match notices of the opposite kind within the campus, category and date window', () => {
  const found = { ...post, kind: 'found', id: crypto.randomUUID() };
  const wrongCampus = { ...found, campus: 'jiading' };
  const tooOld = { ...found, day: shanghaiDate(Date.now() - 2 * dayMs) };
  const tooLate = { ...found, day: shanghaiDate(Date.now() + 15 * dayMs) };
  assert.deepEqual(matches(post, [post, found, wrongCampus, tooOld, tooLate, { ...found, closed: 1 }]), [found]);
  assert.deepEqual(matches(found, [post]), [post]);
});
