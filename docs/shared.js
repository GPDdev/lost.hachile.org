export const locales = {
  zh: ['zh-CN', '简体中文'],
  fz: ['zh-Hant', '繁體中文'],
  en: ['en', 'English'],
  ja: ['ja', '日本語'],
  ko: ['ko', '한국어'],
  de: ['de', 'Deutsch'],
  fr: ['fr', 'Français'],
  it: ['it', 'Italiano']
};

export const categories = ['card', 'digital', 'keys', 'clothes', 'bags', 'daily', 'books', 'umbrella', 'other'];
export const campuses = ['siping', 'jiading', 'zhangwu', 'huxi', 'hubei', 'otherCampus'];
export const dayMs = 86_400_000;
export const lifetime = 30 * dayMs;

export function shanghaiDate(time = Date.now()) {
  return new Date(time + 8 * 3600_000).toISOString().slice(0, 10);
}

export function normalized(text) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function hasPrivateInfo(text) {
  return /\d{7,}|[\w.+-]+@[\w.-]+\.\w+/.test(normalized(text).replace(/[\s()-]/g, ''));
}

// A date is approximate: a loss may be noticed the day after an item was found.
export function matches(post, posts) {
  if (post.closed) return [];
  const tokens = value => normalized(value).match(/[\p{L}\p{N}]{2,}/gu) || [];
  const keywords = tokens(post.title + ' ' + post.place);
  return posts.filter(other => {
    if (post.kind === other.kind || other.closed || post.category !== other.category || post.campus !== other.campus) return false;
    const days = (Date.parse(other.day) - Date.parse(post.day)) / dayMs * (post.kind === 'lost' ? 1 : -1);
    return days >= -1 && days <= 14;
  }).map(other => {
    const text = normalized(other.title + ' ' + other.place + ' ' + other.description);
    const overlap = keywords.filter(word => text.includes(word)).length;
    return { other, score: overlap * 5 - Math.abs(Date.parse(other.day) - Date.parse(post.day)) / dayMs };
  }).sort((a, b) => b.score - a.score).map(entry => entry.other);
}
