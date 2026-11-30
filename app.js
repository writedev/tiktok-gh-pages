// Lucarne : lire le fichier vidéo d'un TikTok directement, dans une balise <video>.
// La logique suit METHODE.md (projet tiktok-extrator), § 3 :
//
// 1. Une page statique ne peut ni lire le HTML de tiktok.com (pas de CORS) ni porter le cookie
//    tt_chain_token qu'exigent les adresses du CDN « web » (403 sans lui). On délègue donc l'extraction
//    à l'API publique tikwm.com, qui répond avec Access-Control-Allow-Origin: * et renvoie des adresses
//    du CDN « mobile » (*.tiktokcdn-us.com), signées dans le chemin, lisibles sans cookie (§ 3.2, 4.4).
// 2. Choix du flux (§ 3.3) : hdplay est en H.265, play et wmplay en H.264. On prend hdplay seulement si
//    canPlayType() annonce le H.265, sinon play.
// 3. Garde-fou : à loadedmetadata, videoWidth === 0 veut dire « le son est décodé, pas l'image » (§ 4.2).
//    On bascule alors sur le flux H.264 suivant. Une lecture qui avance ne suffit pas comme preuve.
// 4. Dernier recours, si l'API ne répond pas ou qu'aucun flux ne se lit : le lecteur intégré officiel
//    tiktok.com/player/v1/<id>, qui ne demande pas de connexion.

const $ = (s) => document.querySelector(s);
const form = $('#paste'), input = $('#url'), status = $('#paste-status');
const idle = $('#idle'), wrap = $('#player-wrap'), video = $('#video'), frame = $('#player');
const facts = $('#facts'), sheet = $('#sheet'), streams = $('#streams');
const list = $('#history'), empty = $('#history-empty'), clearBtn = $('#clear');
const KEY = 'lucarne:history', MAX = 6;
const API = 'https://www.tikwm.com/api/';
const HEVC = 'video/mp4; codecs="hvc1.1.6.L93.B0"';
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(max-width: 639px)');
const clip = $('#clip'), fileLink = $('#sheet-file'), streamsWrap = $('#streams-wrap');

const fmtDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const fmtShort = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fmtCount = new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 });

// ---------- lire un lien ----------
// Renvoie { id, user } (lien long ou identifiant seul), { short, url } (vm.tiktok.com…), { foreign } ou null.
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

// Le premier lien TikTok (ou identifiant) trouvé dans un texte : ce que TikTok met dans le presse-papiers ou
// partage n'est pas toujours le lien seul (« Regarde cette vidéo… https://vm.tiktok.com/… »).
function findLink(text) {
  if (!text) return null;
  const t = text.trim();
  if (/^\d{15,21}$/.test(t)) return t;
  return t.match(/https?:\/\/[^\s"'<>]*tiktok\.com[^\s"'<>]*/i)?.[0] || (parse(t)?.id || parse(t)?.short ? t : null);
}

// La date de publication se lit aussi dans l'identifiant : ses 32 premiers bits sont un horodatage Unix.
function dateFromId(id) {
  try {
    const s = Number(BigInt(id) >> 32n);
    if (s < 1.4e9 || s > Date.now() / 1000 + 86400) return null;
    return new Date(s * 1000);
  } catch { return null; }
}

// Adresses du CDN mobile : https://<hôte>/<32 hex>/<8 hex>/video/tos/…
// Le segment de 8 caractères ressemble à une date d'expiration (hypothèse, METHODE § 4.4).
function expiryOf(url) {
  const hex = url?.match(/^https?:\/\/[^/]+\/[0-9a-f]{32}\/([0-9a-f]{8})\//i)?.[1];
  if (!hex) return null;
  const s = parseInt(hex, 16);
  return s > Date.now() / 1000 - 86400 * 30 ? new Date(s * 1000) : null;
}

const pageUrl = (id) => `${location.origin}${location.pathname}?v=${id}`;
const tiktokUrl = (id, user) => `https://www.tiktok.com/@${user || '_'}/video/${id}`;
const embedSrc = (id) => `https://www.tiktok.com/player/v1/${id}?music_info=1&description=1&rel=0&autoplay=1`;
const abs = (u) => (!u ? '' : /^https?:\/\//i.test(u) ? u : 'https://www.tikwm.com' + (u.startsWith('/') ? '' : '/') + u);
const mb = (n) => (n > 0 ? (n / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo' : '');

// ---------- extraction (§ 3.2) ----------
class ApiError extends Error {}

async function extract(query) {
  let r;
  try { r = await fetch(`${API}?hd=1&url=${encodeURIComponent(query)}`, { referrerPolicy: 'no-referrer' }); }
  catch { throw new ApiError('Le service d\'extraction ne répond pas.'); }
  if (!r.ok) throw new ApiError(`Le service d'extraction a répondu ${r.status}.`);
  const json = await r.json().catch(() => null);
  if (!json || json.code !== 0 || !json.data) {
    const msg = String(json?.msg || '');
    if (/limit/i.test(msg)) throw new ApiError('Trop de demandes d\'un coup. Réessayez dans une seconde.');
    throw new ApiError('Vidéo introuvable : privée, supprimée ou bloquée.');
  }
  const d = json.data;
  if (Array.isArray(d.images) && d.images.length) throw new ApiError('Ce lien est un diaporama photo, pas une vidéo.');
  return d;
}

// Les flux renvoyés, dans l'ordre où on les essaiera. Doublons retirés (wmplay vaut souvent play).
function streamsOf(d) {
  const play = abs(d.play), hd = abs(d.hdplay), wm = abs(d.wmplay);
  const all = [
    play && { key: 'play', url: play, codec: 'H.264', label: 'Sans filigrane', size: d.size },
    hd && { key: 'hd', url: hd, codec: 'H.265', label: 'Haute définition', size: d.hd_size },
    wm && { key: 'wm', url: wm, codec: 'H.264', label: 'Avec filigrane', size: d.wm_size },
  ].filter(Boolean);
  const seen = new Set();
  return all.filter((s) => !seen.has(s.url) && seen.add(s.url));
}

// § 3.3 : le H.265 en tête seulement si le navigateur dit savoir le lire ; sinon le meilleur H.264 d'abord.
function order(list) {
  const hevcOk = video.canPlayType(HEVC) !== '';
  const rank = (s) => (s.codec === 'H.265' ? (hevcOk ? 0 : 2) : s.key === 'play' ? 1 : 3);
  return [...list].sort((a, b) => rank(a) - rank(b));
}

// ---------- états ----------
function say(msg, tone) {
  status.textContent = '';
  status.dataset.tone = tone || '';
  if (msg) requestAnimationFrame(() => { status.textContent = msg; });   // relance le fondu à chaque message
  input.setAttribute('aria-invalid', tone === 'error' ? 'true' : 'false');
}
function busy(on) { form.setAttribute('aria-busy', on ? 'true' : 'false'); form.querySelector('button').disabled = on; }
function replay(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

function reveal() {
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

// ---------- le lecteur ----------
// queue : flux restant à essayer pour la vidéo en cours. Chaque échec passe au suivant, puis à l'intégré.
const playback = { id: null, queue: [], current: null };

function resetPlayer() {
  wrap.classList.remove('is-ready', 'is-embed');
  video.removeAttribute('src'); video.load();
  frame.removeAttribute('src');
}

function playStream(s) {
  playback.current = s;
  wrap.classList.remove('is-ready', 'is-embed');
  video.src = s.url;
  markActive();
  video.play().catch(() => { video.muted = true; video.play().catch(() => {}); });   // lecture auto refusée avec le son
}

function nextStream(reason) {
  const s = playback.queue.shift();
  if (s) {
    if (reason) say(`${reason} Passage au flux ${s.codec}.`);
    return playStream(s);
  }
  fallbackEmbed(reason);
}

function fallbackEmbed(reason) {
  playback.current = null;
  video.removeAttribute('src'); video.load();
  markActive();
  if (!playback.id) return say(reason || 'Aucun flux lisible pour cette vidéo.', 'error');
  wrap.classList.remove('is-ready');
  wrap.classList.add('is-embed');
  frame.onload = () => wrap.classList.add('is-ready');
  frame.src = embedSrc(playback.id);
  say((reason ? reason + ' ' : '') + 'Lecture dans le lecteur intégré de TikTok à la place.', 'error');
}

// Garde-fou § 3.3 : métadonnées chargées mais aucune image → le codec vidéo n'est pas décodé.
video.addEventListener('loadedmetadata', () => {
  if (video.videoWidth === 0 && playback.current) {
    nextStream(`Ce navigateur lit le son du flux ${playback.current.codec} mais pas l'image.`);
  }
});
video.addEventListener('loadeddata', () => { if (video.videoWidth > 0) wrap.classList.add('is-ready'); });
video.addEventListener('error', () => {
  if (!playback.current) return;          // src retiré volontairement
  nextStream('Ce flux ne se lit pas (lien expiré ou format non pris en charge).');
});

// ---------- la fiche ----------
function showSheet(v) {
  const author = $('#sheet-author');
  author.textContent = v.author ? '@' + v.author : 'Auteur inconnu';
  author.href = v.author ? `https://www.tiktok.com/@${v.author}` : tiktokUrl(v.id);
  $('#sheet-title').textContent = v.title || '';
  const d = v.created ? new Date(v.created * 1000) : dateFromId(v.id);
  $('#sheet-date').textContent = d ? fmtDate.format(d) : '—';
  $('#sheet-views').textContent = Number.isFinite(v.views) ? fmtCount.format(v.views) : '—';
  $('#sheet-likes').textContent = Number.isFinite(v.likes) ? fmtCount.format(v.likes) : '—';
  $('#sheet-open').href = tiktokUrl(v.id, v.author);
  facts.hidden = true;
  sheet.hidden = false;
  replay(sheet, 'is-in');
}

// Les adresses directes : ce que METHODE appelle « adresse seule ». Partageables jusqu'à leur expiration.
function showStreams(list) {
  streams.replaceChildren(...list.map((s) => {
    const li = document.createElement('li');
    li.className = 'stream';
    li.dataset.key = s.key;
    li.innerHTML = `
      <span class="stream__name"></span>
      <span class="stream__meta mono"></span>
      <span class="stream__acts">
        <button class="stream__btn" type="button" data-act="play">Lire</button>
        <button class="stream__btn" type="button" data-act="copy">Copier</button>
        <a class="stream__btn" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">Ouvrir</a>
      </span>`;
    li.querySelector('.stream__name').textContent = s.label;
    const exp = expiryOf(s.url);
    li.querySelector('.stream__meta').textContent =
      [s.codec, mb(s.size), exp && 'expire vers ' + fmtTime.format(exp)].filter(Boolean).join(' · ');
    li.querySelector('a').href = s.url;
    li._stream = s;
    return li;
  }));
  $('#streams-wrap').hidden = list.length === 0;
  markActive();
}

function markActive() {
  for (const li of streams.children) li.classList.toggle('is-active', li._stream === playback.current);
  // « Ouvrir le fichier vidéo » suit le flux en lecture ; rien à ouvrir quand c'est le lecteur intégré qui joue
  fileLink.hidden = !playback.current;
  if (playback.current) fileLink.href = playback.current.url;
}

streams.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const s = btn.closest('li')._stream;
  if (btn.dataset.act === 'play') {
    playback.queue = order(playback.all.filter((x) => x !== s));
    say('');
    return playStream(s);
  }
  try { await navigator.clipboard.writeText(s.url); } catch { return say('La copie a été refusée par le navigateur.', 'error'); }
  btn.textContent = 'Copié';
  setTimeout(() => { btn.textContent = 'Copier'; }, 1400);
});

// ---------- charger une vidéo ----------
let loadSeq = 0;

async function load(raw, { push = true, replace = false } = {}) {
  const got = parse(raw);
  if (!got) return say('Ce texte ne ressemble pas à un lien. Collez l\'adresse complète de la vidéo.', 'error');
  if (got.foreign) return say('Lucarne lit seulement les liens TikTok.', 'error');

  const seq = ++loadSeq;
  busy(true);
  say(got.short ? 'Lien court : on retrouve la vidéo qui se cache derrière…' : 'Recherche du fichier vidéo…');
  let d = null, err = null;
  try { d = await extract(got.short ? got.url : got.id); } catch (e) { err = e; }
  if (seq !== loadSeq) return;            // un autre lien a été collé entre-temps
  busy(false);

  const id = d?.id ? String(d.id) : got.id;
  if (!id) return say(err?.message || 'Vidéo introuvable.', 'error');
  if (err && /diaporama/.test(err.message)) return say(err.message, 'error');

  const prev = read().find((x) => x.id === id) || {};
  const v = {
    id,
    title: d?.title ?? prev.title ?? '',
    author: d?.author?.unique_id || got.user || prev.author || '',
    thumb: abs(d?.cover || d?.origin_cover) || prev.thumb || '',
    created: d?.create_time || prev.created || null,
    views: d?.play_count ?? prev.views, likes: d?.digg_count ?? prev.likes,
    at: Date.now(),
  };

  resetPlayer();
  playback.id = id;
  playback.all = d ? streamsOf(d) : [];
  playback.queue = order(playback.all);
  playback.current = null;
  showStreams(playback.all);
  streamsWrap.open = !phone.matches;      // sur téléphone, les fichiers directs restent repliés : la vidéo d'abord
  input.value = tiktokUrl(id, v.author || null);
  showSheet(v);
  reveal();
  if (phone.matches) scrollTo({ top: 0, behavior: 'auto' });   // mode lecture : la vidéo sous l'en-tête
  say('');
  if (playback.queue.length) nextStream();
  else fallbackEmbed(err?.message || 'Le service d\'extraction n\'a renvoyé aucun flux.');

  remember(v);
  if (push) history.pushState({ id }, '', '?v=' + id);
  else if (replace) history.replaceState({ id }, '', '?v=' + id);
}

// ---------- historique local ----------
// On garde l'identifiant, jamais l'adresse du CDN : elle expire. Rouvrir une vidéo relance l'extraction.
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const write = (items) => { try { localStorage.setItem(KEY, JSON.stringify(items.slice(0, MAX))); } catch {} };

function remember(v) {
  const items = read().filter((x) => x.id !== v.id);
  items.unshift(v);
  write(items);
  render(v.id);
}

function card(v) {
  const li = document.createElement('li');
  li.dataset.id = v.id;
  const d = v.created ? new Date(v.created * 1000) : dateFromId(v.id);
  const who = v.author ? '@' + v.author : 'Vidéo ' + v.id.slice(-4);
  li.innerHTML = `
    <a class="hist__card card" href="?v=${v.id}">
      <span class="hist__thumb">${v.thumb
        ? `<img class="frame__img" alt="" loading="lazy" referrerpolicy="no-referrer">`
        : `<span class="hist__mono" aria-hidden="true"></span>`}</span>
      <span class="hist__who"></span>
      <span class="hist__when">${d ? 'Publiée le ' + fmtShort.format(d) : ''}</span>
    </a>
    <button class="hist__del" type="button"><svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3 3l8 8M11 3l-8 8"/></svg></button>`;
  li.querySelector('.hist__who').textContent = who;
  const img = li.querySelector('img');
  if (img) img.src = v.thumb;
  const initial = (v.author || '#').charAt(0).toUpperCase();
  const mono = li.querySelector('.hist__mono');
  if (mono) mono.textContent = initial;
  li.querySelector('.hist__del').setAttribute('aria-label', 'Retirer ' + who + ' de l\'historique');
  // les vignettes sont signées elles aussi et finissent par expirer : on retombe sur l'initiale
  li.querySelector('img')?.addEventListener('error', (e) => {
    e.target.replaceWith(Object.assign(document.createElement('span'), { className: 'hist__mono', textContent: initial }));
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
    const li = (v.id !== newId && keep.get(v.id)) || card(v);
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
    load(a.closest('li').dataset.id);
    scrollTo({ top: 0, behavior: reduce.matches ? 'auto' : 'smooth' });
  }
});

clearBtn.addEventListener('click', () => { write([]); render(); });

// ---------- actions ----------
form.addEventListener('submit', (e) => { e.preventDefault(); load(findLink(input.value) || input.value); });

// Coller en un geste : sur écran tactile, coller dans un champ demande un appui long puis un menu.
// readText() ouvre au besoin la petite confirmation du système (iOS, Android), puis on lit tout de suite.
if (navigator.clipboard?.readText && matchMedia('(pointer: coarse)').matches) {
  clip.hidden = false;
  form.classList.add('has-clip');
}
clip.addEventListener('click', async () => {
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch {}
  const link = findLink(text);
  if (!link) {
    input.focus();
    return say(text ? 'Le presse-papiers ne contient pas de lien TikTok. Copiez le lien depuis Partager, puis réessayez.'
                    : 'Le navigateur n\'a pas donné accès au presse-papiers. Collez le lien dans le champ.', 'error');
  }
  input.value = link;
  load(link);
});

input.addEventListener('paste', () => {
  // un lien collé se lit tout de suite, sans clic de plus
  setTimeout(() => { const link = findLink(input.value); if (link) { input.value = link; load(link); } }, 0);
});

const copy = $('#copy');
let copyTimer;
copy.addEventListener('click', async () => {
  if (!playback.id) return;
  try { await navigator.clipboard.writeText(pageUrl(playback.id)); } catch { return say('La copie a été refusée par le navigateur.', 'error'); }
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
// ?v=<id> (lien de cette page), ?url=<lien> (tiktok_url_only.html), ?text=… / ?title=… (menu Partager d'Android,
// via le share_target du manifeste : TikTok partage une phrase qui contient le lien)
const q = new URLSearchParams(location.search);
const start = q.get('v') || findLink(q.get('url')) || findLink(q.get('text')) || findLink(q.get('title'));
if (start) load(start, { push: false, replace: !q.get('v') });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
