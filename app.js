// Pronos du Jour — affichage (lit data/picks.json, data/history.json, data/meta.json)
const STATUS = { won: 'Gagné', lost: 'Perdu', pending: 'En cours', void: 'Annulé' };
const TYPE_NAMES = { safe: '🛡️ Paris safe', grosse: '💥 Grosses cotes', combo: '🔗 Combinés', all: '📊 Tous les paris' };
const LEVELS = { safe: '🛡️ Combiné safe', moyen: '⚖️ Combiné moyen', risque: '🔥 Combiné risqué', ultra: '🎰 Combiné ultra (cote ~100)' };
const OLD_LEVEL = { sur: 'safe', jour: 'moyen', audace: 'risque' };
const MARKET_FAMILY = { '1': 'Victoire', '2': 'Victoire', '1X': 'Double chance', 'X2': 'Double chance', 'X': 'Match nul', 'O15': '+1,5 but', 'O25': '+2,5 buts', 'U35': '-3,5 buts', 'BTTS': 'Les deux marquent' };
const $ = (s) => document.querySelector(s);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (o) => Number(o).toFixed(2).replace('.', ',');
const eur = (x, sign = false) => (sign && x > 0 ? '+' : '') + Number(x || 0).toFixed(2).replace('.', ',') + ' €';
const hour = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const longDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
const daysAgo = (n) => { const d = new Date(todayISO() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const pct = (x) => (x == null || isNaN(x) ? '–' : Math.round(x * 100) + ' %');
const started = (p) => new Date(p.kickoff) <= new Date();
const SITE_URL = location.href.split('#')[0].split('?')[0];

let PICKS = null, HIST = { picks: [], combos: [] }, META = {};

// ---------- Choix des compétitions (🏆 Europe ou 🌍 autres) ----------
const EUROPE = new Set(['FL1', 'PL', 'PD', 'SA', 'BL1', 'CL', 'EL', 'UECL']);
const NIGHT = new Set(['NBA', 'NHL']);
const UNI_LABEL = { europe: '🏆 Europe', nuit: '🌙 Paris de la nuit', autres: '🌍 Autres' };
let UNI = 'europe';
try { UNI = localStorage.getItem('uni') || 'europe'; } catch {}
const uniOf = (p) => {
  if (p.universe) return p.universe;
  const c = p.competition || (p.legs && p.legs[0] && p.legs[0].competition);
  return EUROPE.has(c) ? 'europe' : NIGHT.has(c) ? 'nuit' : 'autres';
};
if (!UNI_LABEL[UNI] || UNI === 'autres') UNI = 'europe';
const inUni = (p) => uniOf(p) === UNI;
const T = { safe: () => PICKS.safe.filter(inUni), grosse: () => PICKS.grosse.filter(inUni), combos: () => PICKS.combos.filter(inUni), others: () => PICKS.others.filter(inUni) };

async function load(file) {
  try {
    const r = await fetch(`data/${file}?v=${Date.now()}`);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

// --------- Remise en forme des données (compatibilité avec les anciennes versions) ---------
function levelOf(c) {
  if (c.level) return c.level;
  const slug = String(c.id || '').split('-').pop();
  return OLD_LEVEL[slug] || slug || 'moyen';
}
function normalize(picks, hist) {
  if (picks) {
    if (!Array.isArray(picks.grosse)) picks.grosse = picks.grosse ? [picks.grosse] : [];
    picks.combos = (picks.combos || (picks.combo ? [picks.combo] : [])).map((c) => ({ ...c, level: levelOf(c) }));
    picks.others = picks.others || [];
    picks.safe = picks.safe || [];
  }
  hist = hist || {};
  hist.picks = (hist.picks || []).map((p) => ({ type: 'safe', ...p }));
  hist.combos = (hist.combos || []).map((c) => ({ ...c, type: 'combo', level: levelOf(c) }));
  return [picks, hist];
}
// Les pronos d'hier restent affichés jusqu'à midi (matchs de la nuit, résultats du soir)
const parisHour = () => Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Paris' }));
const picksReady = () => PICKS && (PICKS.version || 0) >= 3 &&
  (PICKS.date === todayISO() || (PICKS.date === daysAgo(1) && parisHour() < 12));

// ----------------------------- Calcul des stats -----------------------------
function itemsOf(type) {
  if (type === 'combo') return HIST.combos.filter(inUni);
  if (type === 'all') return [...HIST.picks, ...HIST.combos].filter(inUni);
  return HIST.picks.filter((p) => p.type === type && inUni(p));
}
function since(period) { return period === '7' ? daysAgo(6) : period === '30' ? daysAgo(29) : '0000'; }
function summarize(list) {
  const s = list.filter((p) => p.status === 'won' || p.status === 'lost');
  const won = s.filter((p) => p.status === 'won').length;
  const profit = s.reduce((t, p) => t + (p.status === 'won' ? p.odd - 1 : -1), 0);
  return { total: s.length, won, rate: s.length ? won / s.length : null, profit, roi: s.length ? profit / s.length : null, settled: s };
}
function statsFor(type, period = 'all') {
  return summarize(itemsOf(type).filter((p) => p.date >= since(period)));
}

// ----------------------------- Petits éléments -----------------------------
const crest = (url) => (url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : '');
const valueBadge = (p) => (p.value != null && p.value >= 0.05 ? `<span class="value" title="Nos chances estimées sont supérieures à ce que dit la cote">💎 Value +${Math.round(p.value * 100)} %</span>` : '');

function oddHTML(p, withSource = true) {
  const moved = p.oddOpen && Math.abs(p.odd - p.oddOpen) >= 0.01;
  const dir = moved ? (p.odd > p.oddOpen ? 'up' : 'down') : '';
  return `<span class="odd-box" title="${moved ? `Cote du matin : ${fmt(p.oddOpen)}` : ''}">
    <span class="odd">${moved ? `<s>${fmt(p.oddOpen)}</s><i class="${dir}">${dir === 'up' ? '▲' : '▼'}</i>` : ''}${p.oddApprox ? '<small>≈</small>' : ''}${fmt(p.odd)}</span>
    ${withSource && p.oddSource ? `<span class="src">${esc(p.oddSource)}</span>` : ''}
  </span>`;
}

// 💶 Bandeau "si tu avais misé 1 € sur chaque prono"
function gainHTML(type, todayItems, what) {
  const st = statsFor(type);
  const lines = [];
  if (st.total) {
    lines.push(`<span>💶 1 € sur chaque ${what} depuis le début : <b class="${st.profit >= 0 ? 'pos' : 'neg'}">${eur(st.profit, true)}</b> <span class="muted">· ${pct(st.rate)} gagnés (${st.won}/${st.total})</span></span>`);
  } else {
    lines.push(`<span>💶 1 € sur chaque ${what} : le compteur démarre avec les premiers résultats.</span>`);
  }
  const live = (todayItems || []).filter((p) => p && p.status !== 'void');
  if (live.length) {
    const back = live.reduce((s, p) => s + p.odd, 0);
    lines.push(`<span class="muted">Aujourd'hui : ${eur(live.length)} misés → ${eur(back)} récupérés si tout passe (${eur(back - live.length, true)})</span>`);
  }
  return lines.join('');
}

function head(p) {
  return `<div class="pick-head">
      <span class="league">${esc(p.competitionName)}</span>
      ${p.status && p.status !== 'pending' ? `<span class="badge ${p.status}">${STATUS[p.status]}</span>` : `<span class="time">${p.sport ? '🌙 ' : ''}${hour(p.kickoff)}</span>`}
    </div>`;
}

function pickCard(p, i, hot = false) {
  const finished = p.status === 'won' || p.status === 'lost';
  const bars = [1, 2, 3, 4, 5].map((n) => `<i class="${n <= p.confidence ? 'on' : ''}"></i>`).join('');
  return `
  <article class="pick ${p.status} ${hot ? 'hot' : ''}" style="animation-delay:${i * 70}ms">
    ${head(p)}
    <div class="teams">
      <div class="team ${PICK_SIDE[p.market] === 'home' ? 'picked' : ''}">${crest(p.home.crest)}<span>${esc(p.home.name)}</span></div>
      ${finished && p.score ? `<span class="score">${esc(p.score)}</span>` : '<span class="vs">VS</span>'}
      <div class="team away ${PICK_SIDE[p.market] === 'away' ? 'picked' : ''}"><span>${esc(p.away.name)}</span>${crest(p.away.crest)}</div>
    </div>
    <div class="bet"><span class="pick-label">${esc(p.label)}${valueBadge(p)}</span>${oddHTML(p)}</div>
    ${hot
      ? `<div class="conf"><span>Chances estimées</span><span class="prob">${pct(p.prob)}</span></div>`
      : `<div class="conf"><span>Confiance</span><span class="bars">${bars}</span><span class="prob">${pct(p.prob)} estimé</span></div>`}
    <div class="analysis">${(p.analysis || []).map((l) => `<p>${esc(l)}</p>`).join('')}</div>
  </article>`;
}

// Équipe choisie par le pari (pour la mettre en évidence)
const PICK_SIDE = { '1': 'home', 'H': 'home', '1X': 'home', '2': 'away', 'A': 'away', 'X2': 'away' };
function matchHTML(p) {
  const side = PICK_SIDE[p.market];
  const t = (who) => (side === who ? `<b class="picked">${esc(p[who].name)}</b>` : esc(p[who].name));
  return `${t('home')} – ${t('away')}`;
}

// ----------------------------- Partage d'un combiné -----------------------------
function comboText(title, legs, odd, stake) {
  const lines = [`⚽ ${title} — cote ${fmt(odd)}`];
  for (const l of legs) lines.push(`✅ ${l.label} @${fmt(l.odd)}  (${l.home.name} – ${l.away.name})`);
  if (stake) lines.push(`Mise ${eur(stake)} → gain possible ${eur(stake * odd)}`);
  lines.push(`👉 ${SITE_URL}`, '18+ · Jouer comporte des risques');
  return lines.join('\n');
}
async function copyText(text, btn) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); } catch {} t.remove();
  }
  if (btn) { const old = btn.textContent; btn.textContent = '✔ Copié !'; setTimeout(() => { btn.textContent = old; }, 1500); }
}
const waLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;

function comboCard(c, i) {
  const st = summarize(HIST.combos.filter((x) => x.level === c.level && inUni(x)));
  const text = comboText(c.name || 'Combiné', c.legs, c.odd);
  return `
  <article class="pick ${c.status}" style="animation-delay:${i * 70}ms">
    <div class="pick-head">
      <span class="combo-name">${esc(LEVELS[c.level] || c.name)}${st.total ? `<span class="lvl-rate">${pct(st.rate)} réussite (${st.won}/${st.total})</span>` : ''}</span>
      ${c.status !== 'pending' ? `<span class="badge ${c.status}">${STATUS[c.status]}</span>` : `<span class="time">dès ${hour(c.kickoff)}</span>`}
    </div>
    <div class="combo-legs">
      ${c.legs.map((l) => `
        <div class="leg ${l.status}">
          <span class="m pick-first">${esc(l.label)}</span>
          <span class="o">${l.status !== 'pending' ? `<span class="dot ${l.status}"></span>` : ''}${oddHTML(l, false)}</span>
          <span class="l"><span class="comp">${esc(l.competitionName || '')}</span>${matchHTML(l)} · ${l.score ? esc(l.score) : hour(l.kickoff)}</span>
        </div>`).join('')}
    </div>
    <div class="bet"><span class="pick-label">Cote totale</span>${oddHTML(c, false)}</div>
    <div class="conf"><span>1 € misé → <b>${eur(c.odd)}</b></span><span class="prob">${c.prob < 0.05 ? `1 chance sur ${Math.round(1 / c.prob)}` : `${pct(c.prob)} de chances`}</span></div>
    ${c.level === 'ultra' ? '<p class="warn">🎰 Ticket « loto » : il perdra presque toujours. Mise uniquement ce que tu considères comme déjà perdu.</p>' : ''}
    <div class="share-row">
      <button data-copy="${esc(text)}">📋 Copier</button>
      <a class="wa" href="${waLink(text)}" target="_blank" rel="noopener">WhatsApp</a>
    </div>
    ${c.status === 'pending' && !c.legs.some(started) ? `<button class="use-btn" data-use="${esc(c.id)}">Modifier ce combiné ↓</button>` : ''}
  </article>`;
}

const emptyBig = (icon, title, text) => `<div class="empty"><div class="big">${icon}</div><h3>${title}</h3><p class="muted">${text}</p></div>`;

// ----------------------------- Onglet Pronos -----------------------------
const nMatches = () => (PICKS.counts ? PICKS.counts[UNI] || 0 : UNI === 'europe' ? PICKS.analysedMatches : 0);
function renderToday() {
  const ok = picksReady();
  $('#gain-safe').innerHTML = gainHTML('safe', ok ? T.safe() : [], 'pari safe');
  $('#gain-grosse').innerHTML = gainHTML('grosse', ok ? T.grosse() : [], 'grosse cote');
  $('#grosse').innerHTML = '';

  if (!PICKS || !PICKS.date) {
    $('#safe').innerHTML = emptyBig('⏳', 'Pas encore de pronos', 'La prochaine mise à jour automatique arrive bientôt.');
    return;
  }
  if (!ok) {
    $('#safe').innerHTML = emptyBig('🕗', 'Pronos en préparation', 'Les pronos du jour arrivent chaque matin. Reviens un peu plus tard !');
    return;
  }
  const safe = T.safe(), grosse = T.grosse();
  $('#safe').innerHTML = safe.length
    ? safe.map((p, i) => pickCard(p, i)).join('')
    : emptyBig('🛑', 'Aucun pari safe aujourd\'hui', `${nMatches() ? `${nMatches()} match(s) analysé(s), aucun ne passe nos critères.` : (UNI === 'nuit' ? 'Pas de match NBA ou NHL cette nuit.' : 'Pas de match aujourd\'hui dans ces compétitions.')} Parfois, le meilleur pari, c'est de ne pas parier.`);
  $('#grosse').innerHTML = grosse.length
    ? grosse.map((p, i) => pickCard(p, i, true)).join('') + '<p class="warn">⚠️ Paris risqués : ils seront perdus plus souvent qu\'ils ne seront gagnés. Petites mises seulement.</p>'
    : '<div class="small-empty">Pas de grosse cote crédible aujourd\'hui.</div>';

  const bits = [`${nMatches()} match(s) analysé(s)`];
  bits.push(PICKS.oddsUpdatedAt ? `cotes mises à jour à ${hour(PICKS.oddsUpdatedAt)}` : `mis à jour à ${hour(PICKS.updatedAt)}`);
  $('#picks-meta').textContent = bits.join(' · ') + ' · ▲▼ = la cote a bougé depuis le matin · 💎 = cote intéressante';
}

// ----------------------------- Onglet Combiné -----------------------------
let OPTIONS = [];
const selected = new Map();

function renderCombos() {
  const ok = picksReady();
  $('#gain-combo').innerHTML = gainHTML('combo', ok ? T.combos() : [], 'combiné proposé');
  if (!ok) {
    $('#combos').innerHTML = '<div class="small-empty">Les combinés du jour arrivent avec les pronos du matin.</div>';
    $('#builder').innerHTML = '';
    return;
  }
  const order = { safe: 0, moyen: 1, risque: 2, ultra: 3 };
  const combos = T.combos().sort((a, b) => (order[a.level] ?? 9) - (order[b.level] ?? 9));
  $('#combos').innerHTML = combos.length
    ? combos.map(comboCard).join('')
    : '<div class="small-empty">Pas assez de pronos fiables pour proposer un combiné aujourd\'hui.</div>';

  OPTIONS = [];
  const seen = new Set();
  const add = (p, group) => { if (p && !seen.has(p.id)) { seen.add(p.id); OPTIONS.push({ ...p, group }); } };
  selected.clear();
  T.safe().forEach((p) => add(p, 'Paris safe'));
  T.grosse().forEach((p) => add(p, 'Grosses cotes'));
  T.combos().flatMap((c) => c.legs).forEach((p) => add(p, 'Autres pronos du jour'));
  T.others().forEach((p) => add(p, 'Autres pronos du jour'));
  renderBuilder();

  document.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => {
    const c = PICKS.combos.find((x) => x.id === b.dataset.use);
    selected.clear();
    c.legs.forEach((l) => { const o = OPTIONS.find((x) => x.id === l.id); if (o) selected.set(o.id, o); });
    renderBuilder();
    $('#builder').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

function renderBuilder() {
  if (!OPTIONS.length) { $('#builder').innerHTML = '<div class="small-empty">Aucune sélection disponible aujourd\'hui.</div>'; updateSlip(); return; }
  const groups = ['Paris safe', 'Grosses cotes', 'Autres pronos du jour'];
  const takenMatches = new Set([...selected.values()].map((s) => s.matchId));
  $('#builder').innerHTML = groups.map((g) => {
    const list = OPTIONS.filter((o) => o.group === g);
    if (!list.length) return '';
    return `<div class="b-group">${g}</div>` + list.map((o) => {
      const on = selected.has(o.id);
      const off = !on && (started(o) || (o.status && o.status !== 'pending'));
      const sameMatch = !on && takenMatches.has(o.matchId);
      return `<div class="opt ${on ? 'on' : ''} ${off ? 'off' : ''}" data-id="${esc(o.id)}">
        <span class="box">${on ? '✓' : ''}</span>
        <span class="m pick-first">${esc(o.label)}</span>
        <span class="o"><b>${o.oddApprox ? '≈' : ''}${fmt(o.odd)}</b><span class="src">${esc(o.oddSource || '')}</span></span>
        <span class="l"><span class="comp">${esc(o.competitionName || '')}</span>${matchHTML(o)} · ${off ? (o.status && o.status !== 'pending' ? STATUS[o.status] : 'commencé') : hour(o.kickoff)} · ${pct(o.prob)}${valueBadge(o)}${sameMatch ? ' · remplace ton choix sur ce match' : ''}</span>
      </div>`;
    }).join('');
  }).join('');

  document.querySelectorAll('.opt').forEach((el) => el.addEventListener('click', () => {
    if (el.classList.contains('off')) return;
    const o = OPTIONS.find((x) => x.id === el.dataset.id);
    if (selected.has(o.id)) selected.delete(o.id);
    else {
      for (const [id, s] of selected) if (s.matchId === o.matchId) selected.delete(id);
      selected.set(o.id, o);
    }
    renderBuilder();
  }));
  updateSlip();
}

function stakeValue() { return Math.max(0, parseFloat(String($('#slip-stake').value).replace(',', '.')) || 0); }

function updateSlip() {
  const legs = [...selected.values()];
  const show = legs.length > 0 && !$('#combo-tab').classList.contains('hidden');
  $('#slip').classList.toggle('hidden', !show);
  document.body.classList.toggle('has-slip', show);
  if (!legs.length) return;
  const odd = legs.reduce((s, l) => s * l.odd, 1);
  const prob = legs.reduce((s, l) => s * (l.prob || 0), 1);
  const stake = stakeValue();
  $('#slip-count').textContent = `${legs.length} sélection${legs.length > 1 ? 's' : ''} · ${pct(prob)} de chances estimées`;
  $('#slip-odd').textContent = fmt(odd);
  $('#slip-gain').textContent = eur(stake * odd);
  $('#slip-wa').href = waLink(comboText('Mon combiné', legs, odd, stake));
  const notWina = legs.filter((l) => l.oddSource !== 'Winamax').length;
  $('#slip-note').textContent = (legs.length === 1 ? 'Ajoute au moins une 2e sélection pour faire un combiné. ' : '') +
    (notWina ? `${notWina} cote(s) ne viennent pas de Winamax. ` : '') +
    'Vérifie la cote finale sur Winamax avant de valider.';
}

// ----------------------------- Pages de stats -----------------------------
function curveSVG(settled) {
  const byDay = {};
  for (const p of settled) byDay[p.date] = (byDay[p.date] || 0) + (p.status === 'won' ? p.odd - 1 : -1);
  const days = Object.keys(byDay).sort();
  if (days.length < 2) return '<p class="muted small">La courbe apparaîtra après 2 jours de résultats.</p>';
  let cum = 0;
  const pts = [0, ...days.map((d) => (cum += byDay[d]))];
  const W = 600, H = 150, pad = 8;
  const min = Math.min(0, ...pts), max = Math.max(0, ...pts);
  const span = max - min || 1;
  const x = (i) => pad + (i * (W - 2 * pad)) / (pts.length - 1);
  const y = (v) => H - pad - ((v - min) * (H - 2 * pad)) / span;
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const color = cum >= 0 ? 'var(--win)' : 'var(--loss)';
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
      <line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)" stroke-dasharray="4 4"/>
      <path d="${area}" fill="${color}" opacity=".12"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg>
    <div class="axis"><span>${shortDate(days[0])}</span><span>${eur(cum, true)}</span><span>${shortDate(days[days.length - 1])}</span></div>`;
}

function breakdownHTML(title, settled, keyFn) {
  const groups = {};
  for (const p of settled) { const k = keyFn(p); if (k) (groups[k] = groups[k] || []).push(p); }
  const rows = Object.entries(groups).map(([k, list]) => ({ k, ...summarize(list) })).sort((a, b) => b.total - a.total);
  if (!rows.length) return '';
  return `<div class="breakdown"><h3>${title}</h3>${rows.map((r) => {
    const cls = r.rate >= 0.65 ? '' : r.rate >= 0.45 ? 'mid' : 'low';
    return `<div class="bar-row"><span>${esc(r.k)}</span><span><b>${pct(r.rate)}</b> <span class="n">${r.won}/${r.total} · ${eur(r.profit, true)}</span></span>
      <div class="bar"><i class="${cls}" style="width:${Math.round((r.rate || 0) * 100)}%"></i></div></div>`;
  }).join('')}</div>`;
}

// 🎯 Fiabilité : % annoncé par le site comparé au % réellement gagné
function calibrationHTML(list) {
  if (list.length < 5) return '';
  const buckets = [[0, 0.45, 'moins de 45 %'], [0.45, 0.6, '45 à 60 %'], [0.6, 0.7, '60 à 70 %'], [0.7, 0.8, '70 à 80 %'], [0.8, 1.01, '80 % et plus']];
  const rows = buckets.map(([a, b, label]) => {
    const l = list.filter((p) => p.prob >= a && p.prob < b);
    if (!l.length) return '';
    const real = l.filter((p) => p.status === 'won').length / l.length;
    const ann = l.reduce((t, p) => t + p.prob, 0) / l.length;
    const diff = Math.round((real - ann) * 100);
    const verdict = Math.abs(diff) <= 5 ? '✅ fiable' : diff > 0 ? '👍 mieux que prévu' : '⚠️ trop optimiste';
    return `<div class="bar-row stack"><span><b>Annoncé ${label}</b> → réel <b>${pct(real)}</b> · ${verdict}</span><span class="n">moyenne annoncée ${pct(ann)} · ${l.length} paris</span>
      <div class="bar"><i class="${real >= ann - 0.05 ? '' : 'low'}" style="width:${Math.round(real * 100)}%"></i></div></div>`;
  }).join('');
  return `<div class="breakdown"><h3>🎯 Les % annoncés sont-ils fiables ?</h3>${rows}<p class="tip" style="margin:4px 0 0">Si le site annonce 75 %, il devrait gagner environ 3 paris sur 4. Il faut au moins une vingtaine de paris par ligne pour que ce soit parlant.</p></div>`;
}
// 🧠 Ajustements automatiques (calculés par le robot)
function adjustmentsHTML() {
  const list = (META.calibration || []);
  if (!list.length) return `<div class="breakdown"><h3>🧠 Le site apprend</h3><p class="muted small">Dès qu'un type de pari ou un championnat aura au moins 15 résultats, le site ajustera tout seul sa confiance là où il se trompe trop souvent.</p></div>`;
  return `<div class="breakdown"><h3>🧠 Ajustements automatiques</h3>${list.map((g) => `<div class="bar-row stack"><span><b>${esc(g.name)}</b> · ${g.factor < 1 ? '🔻 plus prudent' : '🔺 un peu plus confiant'}</span><span class="n">${pct(g.rate)} réel pour ${pct(g.expected)} annoncé · ${g.n} paris</span></div>`).join('')}</div>`;
}

// 📅 Jour par jour : bilan de chaque journée, clic pour voir les paris
function dayByDayHTML(settled) {
  const byDay = {};
  for (const p of settled) (byDay[p.date] = byDay[p.date] || []).push(p);
  const days = Object.keys(byDay).sort().reverse();
  if (!days.length) return '';
  return `<div class="breakdown"><h3>📅 Jour par jour</h3>${days.map((d) => {
    const s = summarize(byDay[d]);
    return `<details class="dd"><summary><span class="d">${longDate(d)}</span><span class="r">${s.won}/${s.total} · ${pct(s.rate)}</span><span class="g ${s.profit >= 0 ? 'pos' : 'neg'}">${eur(s.profit, true)}</span></summary>
      <div class="rows">${byDay[d].map(historyRow).join('')}</div></details>`;
  }).join('')}</div>`;
}

function statsView(type, period) {
  const st = statsFor(type, period);
  const periods = [['7', '7 jours'], ['30', '30 jours'], ['all', 'Depuis le début']];
  let html = `<div class="periods">${periods.map(([k, l]) => `<button data-period="${k}" data-type="${type}" class="${k === period ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  if (!st.total) return html + emptyBig('📊', 'Pas encore de résultats', 'Les stats apparaîtront dès que des matchs de cette catégorie seront terminés.');
  html += `<div class="kpis">
      <div class="kpi"><b>${pct(st.rate)}</b><span>Paris gagnés (${st.won}/${st.total})</span></div>
      <div class="kpi"><b class="${st.profit >= 0 ? 'pos' : 'neg'}">${eur(st.profit, true)}</b><span>Gain avec 1 € par pari</span></div>
      <div class="kpi"><b>${eur(st.total)}</b><span>Total misé</span></div>
      <div class="kpi"><b class="${st.roi >= 0 ? 'pos' : 'neg'}">${st.roi >= 0 ? '+' : ''}${Math.round(st.roi * 100)} %</b><span>Rentabilité (ROI)</span></div>
    </div>
    <div class="chart"><h3>📈 Courbe des gains (1 € par pari)</h3>${curveSVG(st.settled)}</div>`;
  if (type !== 'all') html += dayByDayHTML(st.settled);
  if (type === 'all') {
    html += breakdownHTML('Par catégorie', st.settled, (p) => (p.type === 'combo' ? 'Combinés' : p.type === 'grosse' ? 'Grosses cotes' : 'Paris safe'));
  }
  if (type === 'combo') {
    html += breakdownHTML('Par niveau', st.settled, (p) => LEVELS[p.level] || 'Autre');
  } else {
    const singles = st.settled.filter((p) => p.type !== 'combo');
    html += breakdownHTML('Par type de pari', singles, (p) => MARKET_FAMILY[p.market]);
    html += breakdownHTML('Par championnat', singles, (p) => p.competitionName);
    if (singles.some((p) => p.value != null)) {
      html += breakdownHTML('Value ou pas', singles, (p) => (p.value != null && p.value >= 0.05 ? '💎 Paris value' : 'Autres paris'));
    }
  }
  html += calibrationHTML(st.settled.filter((p) => p.type !== 'combo' && p.prob));
  if (type === 'all') html += adjustmentsHTML();
  html += '<p class="tip">Vert = au moins 65 % de réussite · orange = entre 45 et 65 % · rouge = moins de 45 %. Attends au moins 20 paris avant de tirer des conclusions.</p>';
  return html;
}

function openStats(type, period = 'all') {
  $('#sheet-title').textContent = `${TYPE_NAMES[type]} · ${UNI === 'nuit' ? 'Nuit' : 'Europe'}`;
  $('#sheet-body').innerHTML = statsView(type, period);
  $('#sheet').classList.remove('hidden');
  document.body.classList.add('no-scroll');
}
function closeStats() { $('#sheet').classList.add('hidden'); document.body.classList.remove('no-scroll'); }

// ----------------------------- Onglet Historique -----------------------------
function renderTopStats() {
  const all = statsFor('all');
  if (all.total) { $('#st-rate').textContent = pct(all.rate); $('#st-total').textContent = `${all.won}/${all.total}`; }
  if (all.total) { const pr = $('#st-profit'); pr.textContent = eur(all.profit, true); pr.className = all.profit >= 0 ? 'pos' : 'neg'; }
}

function renderOverview(period = 'all') {
  const tiles = ['safe', 'grosse', 'combo'].map((t) => {
    const x = statsFor(t);
    const tag = { safe: 'SAFE', grosse: 'GROSSES COTES', combo: 'COMBINÉS' }[t];
    return `<div data-stats="${t}"><span class="tag ${t}">${tag}</span><b>${x.total ? pct(x.rate) : '–'}</b>${x.total ? `${x.won}/${x.total} gagnés<br>${eur(x.profit, true)}` : 'pas encore joué'}<br><span style="color:var(--accent)">voir ›</span></div>`;
  }).join('');
  $('#overview').innerHTML = `<div class="type-stats">${tiles}</div>${statsView('all', period)}`;
}

let historyDays = [];
function renderHistory() {
  const today = todayISO();
  const keep = (p) => p.status !== 'pending' || p.date <= today;
  const items = [...HIST.picks, ...HIST.combos].filter((p) => keep(p) && inUni(p));
  const byDay = {};
  for (const p of items) (byDay[p.date] = byDay[p.date] || []).push(p);
  historyDays = Object.keys(byDay).sort().reverse().map((d) => [d, byDay[d]]);
  const sel = $('#day-select');
  if (!historyDays.length) {
    sel.parentElement.classList.add('hidden');
    $('#history-list').innerHTML = emptyBig('📋', 'Historique vide', 'Les pronos apparaîtront ici une fois les matchs joués.');
    return;
  }
  sel.parentElement.classList.remove('hidden');
  sel.innerHTML = historyDays.map(([d, list]) => {
    const s = summarize(list);
    return `<option value="${d}">${longDate(d)}${s.total ? ` — ${s.won}/${s.total} · ${pct(s.rate)} · ${eur(s.profit, true)}` : ' — en cours'}</option>`;
  }).join('');
  showDay(historyDays[0][0]);
}

function showDay(d) {
  const order = { safe: 0, grosse: 1, combo: 2 };
  const entry = historyDays.find(([x]) => x === d);
  if (!entry) return;
  const items = [...entry[1]].sort((a, b) => order[a.type] - order[b.type]);
  const s = summarize(items);
  $('#day-select').value = d;
  $('#history-list').innerHTML = `<div class="day">
      <div class="day-title"><span>${longDate(d)}</span><span>${s.total ? `${s.won}/${s.total} · ${pct(s.rate)} · <b class="${s.profit >= 0 ? 'pos' : 'neg'}">${eur(s.profit, true)}</b>` : 'en cours'}</span></div>
      ${items.map(historyRow).join('')}
    </div>`;
  $('#more').classList.add('hidden');
}
$('#day-select').addEventListener('change', (e) => showDay(e.target.value));

function historyRow(p) {
  const res = p.status === 'won' ? `<span class="muted small">${eur(p.odd - 1, true)}</span>` : p.status === 'lost' ? '<span class="muted small">-1,00 €</span>' : '';
  if (p.type === 'combo') {
    return `<div class="row">
      <div class="match"><span class="tag combo">COMBINÉ</span>${esc(LEVELS[p.level] || p.name || 'Combiné')}</div>
      <div class="right"><span class="badge ${p.status}">${STATUS[p.status]}</span><b>${fmt(p.odd)}</b>${res}</div>
      <div class="sub">${p.legs.map((l) => `${esc(l.home.name)} : ${esc(l.label)}`).join(' · ')}</div>
    </div>`;
  }
  return `<div class="row">
    <div class="match"><span class="tag ${p.type}">${p.type === 'grosse' ? 'GROSSE' : 'SAFE'}</span>${matchHTML(p)}</div>
    <div class="right"><span class="badge ${p.status}">${STATUS[p.status]}</span><b>${fmt(p.odd)}</b>${res}</div>
    <div class="sub">${esc(p.label)}${p.score ? ` · ${esc(p.score)}` : ''}${valueBadge(p)}</div>
  </div>`;
}

// ----------------------------- Événements -----------------------------
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== t.dataset.tab));
  updateSlip();
  window.scrollTo({ top: 0 });
}));
$('#slip-stake').addEventListener('input', updateSlip);
$('#slip-clear').addEventListener('click', () => { selected.clear(); renderBuilder(); });
$('#slip-copy').addEventListener('click', (e) => {
  const legs = [...selected.values()];
  copyText(comboText('Mon combiné', legs, legs.reduce((s, l) => s * l.odd, 1), stakeValue()), e.currentTarget);
});
$('#sheet-close').addEventListener('click', closeStats);
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeStats(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeStats(); });
document.addEventListener('click', (e) => {
  const st = e.target.closest('[data-stats]');
  if (st) { openStats(st.dataset.stats); return; }
  const per = e.target.closest('[data-period]');
  if (per) {
    if (per.closest('#sheet')) $('#sheet-body').innerHTML = statsView(per.dataset.type, per.dataset.period);
    else renderOverview(per.dataset.period);
    return;
  }
  const cp = e.target.closest('[data-copy]');
  if (cp) copyText(cp.dataset.copy, cp);
});

function renderAll() {
  $('#uni-btn').innerHTML = `${UNI_LABEL[UNI]} <span>▾</span>`;
  $('.logo').textContent = UNI === 'nuit' ? '🏀' : '⚽';
  document.querySelectorAll('[data-uni]').forEach((b) => b.classList.toggle('on', b.dataset.uni === UNI));
  ['#st-rate', '#st-total', '#st-profit'].forEach((x) => { $(x).textContent = '–'; $(x).className = ''; });
  renderTopStats();
  renderToday();
  renderCombos();
  renderOverview();
  renderHistory();
}
$('#uni-btn').addEventListener('click', (e) => { e.stopPropagation(); $('#uni-menu').classList.toggle('hidden'); });
document.querySelectorAll('[data-uni]').forEach((b) => b.addEventListener('click', () => {
  UNI = b.dataset.uni;
  try { localStorage.setItem('uni', UNI); } catch {}
  $('#uni-menu').classList.add('hidden');
  renderAll();
  window.scrollTo({ top: 0 });
}));
document.addEventListener('click', (e) => { if (!e.target.closest('.uni-wrap')) $('#uni-menu').classList.add('hidden'); });

(async () => {
  $('#today-date').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  const [picks, hist, meta] = await Promise.all([load('picks.json'), load('history.json'), load('meta.json')]);
  META = meta || {};
  [PICKS, HIST] = normalize(picks, hist);
  renderAll();
  if (meta && meta.odds && meta.odds.remaining != null) $('#credits').textContent = `Crédits de cotes restants ce mois-ci : ${meta.odds.remaining} / 500`;
})();
