// First-party client. Source: GPDdev/unigun.hachile.org/scripts/unigun.js
// No session tokens are exposed to the client or passed through the return URL.
const ports = { team:18792, opp:18793, club:18794, lost:18795, room:18796, tjfood:18797, relay:18798, tjsim:18799 };
const copy = {
  zh:['使用 UniGun 登录','退出本站','导入本机收藏','正在同步','同步失败，请重试','无法保存，请检查浏览器存储权限'],
  fz:['使用 UniGun 登入','登出本站','匯入本機收藏','同步中','無法同步，請重試','無法儲存，請檢查瀏覽器權限'],
  en:['Sign in with UniGun','Sign out here','Import local favorites','Syncing','Sync failed. Try again.','Could not save. Check storage permissions.'],
  ja:['UniGun でログイン','ログアウト','端末のお気に入りを追加','同期中','同期できません。再試行してください。','保存できません。ブラウザの設定を確認してください。'],
  ko:['UniGun 로그인','로그아웃','기기 즐겨찾기 가져오기','동기화 중','동기화 실패. 다시 시도하세요.','저장할 수 없습니다. 브라우저 권한을 확인하세요.'],
  fr:['Connexion UniGun','Se déconnecter','Importer les favoris locaux','Synchronisation','Échec de synchronisation. Réessayez.','Vérifiez les autorisations de stockage.'],
  de:['Mit UniGun anmelden','Abmelden','Lokale Favoriten übernehmen','Synchronisierung','Synchronisierung fehlgeschlagen. Erneut versuchen.','Bitte Speicherzugriff prüfen.'],
  it:['Accedi con UniGun','Esci dal sito','Importa i preferiti locali','Sincronizzazione','Sincronizzazione non riuscita. Riprova.','Verifica i permessi di archiviazione.']
};

const backKey = 'ug:back:v1';
const landing = new URL(location.href);
if (landing.searchParams.get('unigun') === 'connected') {
  landing.searchParams.delete('unigun');
  history.replaceState(history.state, '', landing);
  try {
    const last = JSON.parse(sessionStorage.getItem(backKey));
    sessionStorage.removeItem(backKey);
    if (last && Date.now() - last.time < 15 * 60000) {
      const dest = new URL(last.address);
      if (dest.origin === location.origin && !dest.username && !dest.password && dest.href !== landing.href) {
        location.replace(dest.href);
      }
    }
  } catch { /* The root is the safe default if storage is disabled. */ }
}

export function mountUniGun({site, root, lang, read = () => [], write, valid = () => true, onChange}) {
  if (!Object.hasOwn(ports, site)) throw new Error('Unknown UniGun client');
  const local = location.origin === 'http://localhost:' + ports[site];
  const enabled = local || location.origin === 'https://' + site + '.hachile.org';
  const portal = local ? 'http://localhost:18787' : 'https://unigun.hachile.org';
  const api = local ? portal : 'https://unigun-api.hachile.org';
  let user = null;
  let pending = false;
  let generation = 0;
  let error = 0;
  let loading = enabled;
  root.classList.add('ug-account');
  root.setAttribute('aria-live', 'polite');

  const filtered = list => new Set(Array.from(list || [], String).filter(valid));
  function readGuest() {
    try { return filtered(read()); } catch { return new Set(); }
  }
  let guest = readGuest();
  let items = guest;
  function publish() { onChange(new Set(items), user); }
  async function request(path, data = {}) {
    const response = await fetch(api + '/api/' + path, {
      method:'POST', credentials:'include', cache:'no-store',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(data), signal:AbortSignal.timeout(12000)
    });
    if (!response.ok) throw Object.assign(new Error('UniGun ' + response.status), {status:response.status});
    return response.json();
  }

  function draw() {
    if (!enabled) return;
    const language = typeof lang === 'function' ? lang() : lang;
    const labels = copy[language] || copy[language === 'zh-TW' ? 'fz' : language?.split('-')[0]] || copy.zh;
    root.replaceChildren();
    function add(tag, key, text) {
      const node = document.createElement(tag);
      node.className = 'ug-' + key;
      node.textContent = text;
      root.append(node);
      return node;
    }
    function button(key, label, action) {
      const node = add('button', key, label);
      node.type = 'button';
      node.disabled = pending;
      node.onclick = action;
    }
    if (loading) { add('span','status',labels[3]); return; }
    if (!user) {
      button('login',labels[0],() => {
        try { sessionStorage.setItem(backKey,JSON.stringify({time:Date.now(),address:location.href})); } catch { /* optional */ }
        location.assign(portal + '/?connect=' + site);
      });
    } else {
      const a = add('a','user',user.name);
      a.href = portal + '/#account';
      a.title = 'UniGun Portal';
      const missing = [...guest].filter(id => !items.has(id));
      if (missing.length) button('import',labels[2],() => change(missing,true));
      button('disconnect',labels[1],() => change(null));
    }
    if (error) add('span','status',labels[error]);
  }

  async function refresh() {
    if (pending || !enabled) return;
    const seq = ++generation;
    let session;
    try { session = await request('session'); }
    catch { session = null; }
    if (seq !== generation) return;
    loading = false;
    error = session ? 0 : 4;
    const nextUser = session?.user || null;
    const next = nextUser ? filtered(session.items) : guest;
    const changed = user?.id !== nextUser?.id || user?.name !== nextUser?.name ||
      items.size !== next.size || [...next].some(key => !items.has(key));
    user = nextUser;
    items = next;
    draw();
    if (changed) publish();
  }
  async function change(ids,saved) {
    if (!user || pending) return false;
    pending = true;
    generation++;
    error = 0;
    draw();
    try {
      if (ids === null) {
        await request('disconnect',{site,user:user.id});
        user = null;
        items = guest;
      } else {
        for (let i=0; i<ids.length; i+=100) {
          const batch = ids.slice(i,i+100);
          await request('favorites',{site,user:user.id,items:batch,saved});
          for (const id of batch) saved ? items.add(id) : items.delete(id);
        }
      }
    } catch {
      pending = false;
      await refresh();
      error = 4;
      draw();
      return false;
    }
    pending = false;
    draw();
    publish();
    return true;
  }
  async function toggle(key) {
    key = String(key);
    if (loading) await ready;
    if (pending || !valid(key)) return false;
    if (user) return change([key],!items.has(key));
    const next = new Set(guest);
    next.has(key) ? next.delete(key) : next.add(key);
    try {
      if (!write || write([...next]) === false) throw new Error('Storage');
    } catch {
      error = 5;
      draw();
      return false;
    }
    guest = items = next;
    error = 0;
    draw();
    publish();
    return true;
  }

  function resume() {
    guest = readGuest();
    if (!user && (guest.size !== items.size || [...guest].some(key => !items.has(key)))) {
      items = guest;
      publish();
    }
    refresh();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
  window.addEventListener('pageshow', e => { if (e.persisted) resume(); });
  window.addEventListener('storage', () => {
    const next = readGuest();
    if (next.size !== guest.size || [...next].some(key => !guest.has(key))) resume();
  });
  draw();
  publish();
  const ready = refresh();
  return {toggle, ready, refresh, draw, request, get user() { return user; }};
}
