import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { categories, campuses, locales } from '../docs/shared.js';

const template = readFileSync('scripts/page.html', 'utf8');
const keys = Object.keys(JSON.parse(readFileSync('translations/zh.json', 'utf8')));
const path = key => key === 'zh' ? '/' : '/' + key + '/';
const entries = Object.entries(locales);
const links = entries.map(([key, [lang]]) =>
  `<link rel="alternate" hreflang="${lang}" href="https://lost.hachile.org${path(key)}">`).join('\n  ');
const options = (names, t) => names.map(name => `<option value="${name}">${t[name]}</option>`).join('');
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

for (const [key, [lang, name]] of entries) {
  const source = JSON.parse(readFileSync('translations/' + key + '.json', 'utf8'));
  const t = {};
  for (const id of keys) {
    if (!source[id]) throw Error('Missing translation: ' + key + '/' + id);
    t[id] = escape(source[id]);
  }
  const languageLinks = entries.map(([code, [tag, label]]) => `<a lang="${tag}" href="${path(code)}"${code === key ? ' aria-current="true"' : ''}>${label}${code === key ? '<i data-icon="Check"></i>' : ''}</a>`).join('\n');
  const icons = ['allCat', ...categories].map(id => {
    const image = id === 'allCat' ? '<i data-icon="LayoutGrid"></i>' : `<img src="/assets/${id}.webp" alt="" width="54" height="54">`;
    return `<button data-category="${id}" aria-pressed="${id === 'allCat'}"><span>${image}</span>${t[id]}</button>`;
  }).join('\n');
  const guide = ['find', 'contact', 'safety', 'privacy'].map((id, i) => {
    const icon = ['Search','MessageSquare','ShieldCheck','KeyRound'][i];
    return `<article><i data-icon="${icon}"></i><div><h2>${t[id+'Title']}</h2><p>${t[id+'Text']}</p></div></article>`;
  }).join('\n');
  const params = {
    ...t, lang, noticeTitle: {"zh": "使用条款与隐私说明", "fz": "使用條款與隱私說明", "en": "Terms and privacy", "ja": "利用規約とプライバシー", "ko": "이용약관 및 개인정보 처리 안내", "de": "Nutzungsbedingungen und Datenschutz", "fr": "Conditions et confidentialité", "it": "Condizioni e privacy"}[key], name, links, languageLinks, icons, guideContent: guide, path: path(key),
    campuses: options(campuses, t), categories: options(categories, t),
    translations: JSON.stringify(source).replaceAll('<', '\\u003c')
  };
  const html = template.replace(/\{\{(\w+)\}\}/g, (_, id) => {
    if (!(id in params)) throw Error('Unknown page variable: ' + id);
    return params[id];
  });
  const folder = 'docs' + path(key);
  mkdirSync(folder, { recursive: true });
  writeFileSync(folder + 'index.html', html);
}
console.log('Built ' + entries.length + ' language editions.');
