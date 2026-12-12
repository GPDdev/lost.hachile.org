import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { locales } from '../docs/shared.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const base = Object.keys(JSON.parse(read('translations/zh.json'))).sort();
const paths = ['', 'fz/', 'en/', 'ja/', 'ko/', 'de/', 'fr/', 'it/'];
for (const [id, [lang, label]] of Object.entries(locales)) {
  test(label + ' has a complete standalone page and local navigation only', () => {
    const page = read('docs/' + (id === 'zh' ? '' : id + '/') + 'index.html');
    const strings = JSON.parse(read('translations/' + id + '.json'));
    assert.deepEqual(Object.keys(strings).sort(), base);
    assert.match(page, /id="unigun"/);
    assert.match(page, /href="#saved"/);
    assert.match(page, /data-view="saved"/);
    assert.match(strings.syncedHint, /UniGun/);
    assert.match(read('docs/' + (id === 'zh' ? '' : id + '/') + 'terms.html'), /UniGun/);
    assert.ok(page.includes('<html lang="' + lang + '">'));
    assert.ok(!page.includes('{{'));
    const embedded = page.match(/<script type="application\/json" id="translations">(.*?)<\/script>/)[1];
    assert.deepEqual(JSON.parse(embedded), strings);
    const links = [...page.matchAll(/<a lang="[^"]+" href="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(links, paths.map(path => '/' + path));
    for (const a of page.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      assert.equal(new URL(a[1], 'https://lost.hachile.org').hostname, 'lost.hachile.org');
    }
    for (const file of page.matchAll(/(?:src|href)="(\/(?:assets\/[^"?]+|app\.js|style\.css))(?:\?[^"]*)?"/g)) {
      assert.ok(read('docs' + file[1]).length);
    }
  });
}
