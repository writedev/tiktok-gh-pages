// Lucarne : tout se passe dans le navigateur. Aucun serveur, aucun service tiers.
// 1. On lit l'identifiant de la vidéo dans le lien collé.
// 2. Sinon (lien court vm.tiktok.com…), on demande à l'oEmbed public de TikTok (CORS ouvert) de le retrouver.
// 3. On affiche le lecteur intégré officiel tiktok.com/player/v1/<id>, sans connexion.
// 4. La date de publication se lit dans l'identifiant : ses 32 premiers bits sont un horodatage Unix.

const $ = (s) => document.querySelector(s);
const form = $('#paste'), input = $('#url'), status = $('#paste-status');
const idle = $('#idle'), wrap = $('#player-wrap'), frame = $('#player');
const facts = $('#facts'), sheet = $('#sheet');
const list = $('#history'), empty = $('#history-empty'), clearBtn = $('#clear');
const KEY = 'lucarne:history', MAX = 6;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

const fmtDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

// ---------- lire un lien ----------
function parse(raw) {
  const text = raw.trim();
  if (/^\d{15,21}$/.test(text)) return { id: text, user: null };
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text); } catch { return null; }
  if (!url.hostname.includes('.')) return null;
  if (!/(^|\.)tiktok\.com$/i.test(url.hostname)) return { foreign: true };
  const p = url.pathname;
  const id = p.match(/\/(?:video|photo|v|embed(?:\/v2)?|player\/v1)\/(\d{15,21})/)?.[1]
          || url.searchParams.get('item_id') || url.searchParams.get('share_item_id');
  const user = p.match(/\/@([\w.-]+)/)?.[1] || null;
  if (id && /^\d{15,21}$/.test(id)) return { id, user };
  return { short: true, url: url.href };
}

async function oembed(url) {
  const r = await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(url), { referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error('oembed ' + r.status);
  return r.json();
}

function dateFromId(id) {
  try {
    const s = Number(BigInt(id) >> 32n);
    if (s < 1.4e9 || s > Date.now() / 1000 + 86400) return null;   // hors de l'ère TikTok : pas une date
    return new Date(s * 1000);
  } catch { return null; }
}

const pageUrl = (id) => `${location.origin}${location.pathname}?v=${id}`;
const tiktokUrl = (id, user) => `https://www.tiktok.com/@${user || '_'}/video/${id}`;
const playerSrc = (id) => `https://www.tiktok.com/player/v1/${id}?music_info=1&description=1&rel=0&autoplay=1`;

// ---------- états ----------
function say(msg, tone) {
  status.textContent = '';
  status.dataset.tone = tone || '';
  if (msg) requestAnimationFrame(() => { status.textContent = msg; });   // relance le fondu à chaque message
  input.setAttribute('aria-invalid', tone === 'error' ? 'true' : 'false');
}
function busy(on) { form.setAttribute('aria-busy', on ? 'true' : 'false'); form.querySelector('button').disabled = on; }

// rejoue une animation CSS : retire la classe, force un recalcul, la remet
function replay(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

function showPlayer(id) {
  if (wrap.dataset.id === id) return;
  wrap.dataset.id = id;
  wrap.classList.remove('is-ready');
  frame.onload = () => wrap.classList.add('is-ready');
  frame.src = playerSrc(id);
  document.documentElement.classList.add('has-video');
  if (!idle.hidden) {
    // l'aperçu sort (150ms), puis le lecteur entre au même endroit
    const swap = () => { idle.hidden = true; wrap.hidden = false; replay(wrap, 'is-in'); };
    if (reduce.matches) swap();
    else { idle.classList.add('is-out'); idle.addEventListener('animationend', swap, { once: true }); }
  } else {
    wrap.hidden = false; replay(wrap, 'is-in');
  }
}

function showSheet(v) {
  const author = $('#sheet-author');
  author.textContent = v.author ? '@' + v.author : 'Auteur inconnu';
  author.href = v.authorUrl || (v.author ? `https://www.tiktok.com/@${v.author}` : tiktokUrl(v.id));
  $('#sheet-title').textContent = v.title || '';
  const d = dateFromId(v.id);
  $('#sheet-date').textContent = d ? fmtDate.format(d) : '—';
  $('#sheet-id').textContent = v.id;
  $('#sheet-open').href = tiktokUrl(v.id, v.author);
  facts.hidden = true;
  sheet.hidden = false;
  replay(sheet, 'is-in');
}

async function load(raw, { push = true } = {}) {
  const got = parse(raw);
  if (!got) return say('Ce texte ne ressemble pas à un lien. Collez l\'adresse complète de la vidéo.', 'error');
  if (got.foreign) return say('Lucarne lit seulement les liens TikTok pour l\'instant.', 'error');

  busy(true);
  say(got.short ? 'Lien court : on demande à TikTok la vidéo qui se cache derrière…' : 'Chargement de la vidéo…');
  let id = got.id, user = got.user, info = {};
  try {
    info = await oembed(got.short ? got.url : tiktokUrl(id, user));
    id = id || info.embed_product_id;
  } catch { /* la fiche reste partielle ; le lecteur marche sans */ }
  busy(false);

  if (!id) {
    return say('TikTok n\'a pas voulu ouvrir ce lien court ici. Ouvrez-le une fois dans votre navigateur, puis collez l\'adresse longue (tiktok.com/@…/video/…).', 'error');
  }
  const authorFromUrl = info.author_url?.match(/@([\w.-]+)/)?.[1];
  const v = {
    id, title: info.title || '', author: authorFromUrl || info.author_unique_id || user || '',
    authorUrl: info.author_url || '', thumb: info.thumbnail_url || '', at: Date.now(),
  };
  say('');
  input.value = tiktokUrl(id, v.author || null);
  showPlayer(id);
  showSheet(v);
  remember(v);
  if (push) history.pushState({ id }, '', '?v=' + id);
}

// ---------- historique local ----------
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const write = (items) => { try { localStorage.setItem(KEY, JSON.stringify(items.slice(0, MAX))); } catch {} };

function remember(v) {
  const all = read();
  const prev = all.find((x) => x.id === v.id);
  const items = all.filter((x) => x.id !== v.id);
  items.unshift({ ...prev, ...v });
  write(items);
  render(v.id);
}

function card(v) {
  const li = document.createElement('li');
  li.dataset.id = v.id;
  const d = dateFromId(v.id);
  const who = v.author ? '@' + v.author : 'Vidéo ' + v.id.slice(-4);
  li.innerHTML = `
    <a class="hist__card card" href="?v=${v.id}">
      <span class="hist__thumb">${v.thumb
        ? `<img class="frame__img" src="${encodeURI(v.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
        : `<span class="hist__mono" aria-hidden="true"></span>`}</span>
      <span class="hist__who"></span>
      <span class="hist__when">${d ? 'Publiée le ' + fmtShort.format(d) : ''}</span>
    </a>
    <button class="hist__del" type="button"><svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8"/></svg></button>`;
  li.querySelector('.hist__who').textContent = who;
  const mono = li.querySelector('.hist__mono');
  if (mono) mono.textContent = (v.author || '#').charAt(0).toUpperCase();
  li.querySelector('.hist__del').setAttribute('aria-label', 'Retirer ' + who + ' de l\'historique');
  li.querySelector('img')?.addEventListener('error', (e) => {
    e.target.replaceWith(Object.assign(document.createElement('span'), { className: 'hist__mono', textContent: (v.author || '#').charAt(0).toUpperCase() }));
  });
  return li;
}

// historique vide : six emplacements à la taille des vraies cartes, pour montrer où les vidéos iront
function ghosts() {
  return Array.from({ length: MAX }, (_, i) => {
    const li = document.createElement('li');
    li.className = 'hist__ghost';
    li.innerHTML = `<span class="hist__card"><span class="hist__thumb"><svg viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Emplacement vide"><rect width="300" height="400" fill="var(--bg)"/><rect x="24" y="300" width="140" height="10" rx="5" fill="var(--surface)"/><rect x="24" y="322" width="96" height="10" rx="5" fill="var(--surface)"/><circle cx="150" cy="170" r="34" fill="var(--surface)"/><path d="M140 152v36l28-18z" fill="var(--muted)"/></svg></span><span class="hist__who">Emplacement ${i + 1}</span><span class="hist__when">Libre</span></span>`;
    return li;
  });
}

function render(newId) {
  const items = read();
  const keep = new Map([...list.children].map((li) => [li.dataset.id, li]));
  const next = items.map((v) => {
    const li = keep.get(v.id) || card(v);
    if (v.id === newId && !keep.has(v.id) && !reduce.matches) li.classList.add('is-new');
    return li;
  });
  list.replaceChildren(...(next.length ? next : ghosts()));
  empty.hidden = items.length > 0;
  clearBtn.hidden = items.length === 0;
}

list.addEventListener('click', (e) => {
  const del = e.target.closest('.hist__del');
  if (del) {
    const li = del.closest('li');
    write(read().filter((x) => x.id !== li.dataset.id));
    const done = () => render();
    if (reduce.matches) done();
    else { li.classList.add('is-leaving'); li.addEventListener('animationend', done, { once: true }); }
    return;
  }
  const a = e.target.closest('a.hist__card');
  if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    e.preventDefault();
    const id = a.closest('li').dataset.id;
    const v = read().find((x) => x.id === id);
    load(v?.author ? tiktokUrl(id, v.author) : id);
    scrollTo({ top: 0, behavior: reduce.matches ? 'auto' : 'smooth' });
  }
});

clearBtn.addEventListener('click', () => { write([]); render(); });

// ---------- actions ----------
form.addEventListener('submit', (e) => { e.preventDefault(); load(input.value); });

input.addEventListener('paste', () => {
  // un lien collé se lit tout de suite, sans clic de plus
  setTimeout(() => { if (parse(input.value)?.id || parse(input.value)?.short) load(input.value); }, 0);
});

const copy = $('#copy');
let copyTimer;
copy.addEventListener('click', async () => {
  const id = wrap.dataset.id;
  if (!id) return;
  try { await navigator.clipboard.writeText(pageUrl(id)); } catch { return say('La copie a été refusée par le navigateur.', 'error'); }
  copy.classList.add('is-done');
  copy.querySelector('.copy__label').textContent = 'Lien copié';
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copy.classList.remove('is-done');
    copy.querySelector('.copy__label').textContent = 'Copier le lien de cette page';
  }, 1800);
});

document.querySelectorAll('[data-focus-input]').forEach((a) => a.addEventListener('click', () => {
  setTimeout(() => input.focus({ preventScroll: true }), 0);
}));

addEventListener('popstate', () => {
  const id = new URLSearchParams(location.search).get('v');
  if (id) load(id, { push: false });
});

// ---------- démarrage ----------
render();
const start = new URLSearchParams(location.search).get('v');
if (start) {
  const v = read().find((x) => x.id === start);
  load(v?.author ? tiktokUrl(start, v.author) : start, { push: false });
}
