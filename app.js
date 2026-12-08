// Pronos du Jour — affichage (lit data/picks.json et data/history.json)
const STATUS = { won: 'Gagné', lost: 'Perdu', pending: 'En cours', void: 'Annulé' };
const TYPES = { safe: 'SAFE', grosse: 'GROSSE COTE', combo: 'COMBINÉS' };
const $ = (s) => document.querySelector(s);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (o) => Number(o).toFixed(2).replace('.', ',');
const eur = (x, sign = false) => (sign && x > 0 ? '+' : '') + Number(x || 0).toFixed(2).replace('.', ',') + ' €';
const hour = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const longDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
const pct = (x) => (x == null ? '–' : Math.round(x * 100) + ' %');
const started = (p) => new Date(p.kickoff) <= new Date();

async function load(file) {
  try {
    const r = await fetch(`data/${file}?v=${Date.now()}`);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

const crest = (url) => (url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : '');

// Cote avec flèche si elle a bougé depuis le matin
function oddHTML(p, withSource = true) {
  const moved = p.oddOpen && Math.abs(p.odd - p.oddOpen) >= 0.01;
  const dir = moved ? (p.odd > p.oddOpen ? 'up' : 'down') : '';
  return `<span class="odd-box" title="${moved ? `Cote du matin : ${fmt(p.oddOpen)}` : ''}">
    <span class="odd">${moved ? `<s>${fmt(p.oddOpen)}</s><i class="${dir}">${dir === 'up' ? '▲' : '▼'}</i>` : ''}${p.oddApprox ? '<small>≈</small>' : ''}${fmt(p.odd)}</span>
    ${withSource && p.oddSource ? `<span class="src">${esc(p.oddSource)}</span>` : ''}
  </span>`;
}

// 💶 Bandeau "si tu avais misé 1 € sur chaque prono"
function gainHTML(stats, todayItems, what) {
  const lines = [];
  if (stats && stats.total) {
    lines.push(`<span>💶 1 € sur chaque ${what} depuis le début : <b class="${stats.profit >= 0 ? 'pos' : 'neg'}">${eur(stats.profit, true)}</b> <span class="muted">(${stats.won}/${stats.total} gagnés, ${eur(stats.total)} misés)</span></span>`);
  } else {
    lines.push(`<span>💶 1 € sur chaque ${what} : pas encore de résultat, le compteur démarre avec les premiers matchs.</span>`);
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
      ${p.status && p.status !== 'pending' ? `<span class="badge ${p.status}">${STATUS[p.status]}</span>` : `<span class="time">${hour(p.kickoff)}</span>`}
    </div>`;
}

function pickCard(p, i, hot = false) {
  const finished = p.status === 'won' || p.status === 'lost';
  const bars = [1, 2, 3, 4, 5].map((n) => `<i class="${n <= p.confidence ? 'on' : ''}"></i>`).join('');
  return `
  <article class="pick ${p.status} ${hot ? 'hot' : ''}" style="animation-delay:${i * 70}ms">
    ${head(p)}
    <div class="teams">
      <div class="team">${crest(p.home.crest)}<span>${esc(p.home.name)}</span></div>
      ${finished && p.score ? `<span class="score">${esc(p.score)}</span>` : '<span class="vs">VS</span>'}
      <div class="team away"><span>${esc(p.away.name)}</span>${crest(p.away.crest)}</div>
    </div>
    <div class="bet"><span class="pick-label">${esc(p.label)}</span>${oddHTML(p)}</div>
    ${hot
      ? `<div class="conf"><span>Chances estimées</span><span class="prob">${pct(p.prob)}</span></div>`
      : `<div class="conf"><span>Confiance</span><span class="bars">${bars}</span><span class="prob">${pct(p.prob)} estimé</span></div>`}
    <div class="analysis">${(p.analysis || []).map((l) => `<p>${esc(l)}</p>`).join('')}</div>
    ${hot ? '<p class="warn">⚠️ Pari risqué : il sera perdu plus souvent qu\'il ne sera gagné. Petite mise seulement.</p>' : ''}
  </article>`;
}

function comboCard(c, i) {
  return `
  <article class="pick ${c.status}" style="animation-delay:${i * 70}ms">
    <div class="pick-head">
      <span class="combo-name">${c.icon || '🔗'} ${esc(c.name || 'Combiné')}</span>
      ${c.status !== 'pending' ? `<span class="badge ${c.status}">${STATUS[c.status]}</span>` : `<span class="time">dès ${hour(c.kickoff)}</span>`}
    </div>
    <div class="combo-legs">
      ${c.legs.map((l) => `
        <div class="leg ${l.status}">
          <span class="m">${esc(l.home.name)} – ${esc(l.away.name)}</span>
          <span class="o">${l.status !== 'pending' ? `<span class="dot ${l.status}"></span>` : ''}${oddHTML(l, false)}</span>
          <span class="l">${esc(l.label)} · ${l.score ? esc(l.score) : hour(l.kickoff)}</span>
        </div>`).join('')}
    </div>
    <div class="bet"><span class="pick-label">Cote totale</span>${oddHTML(c, false)}</div>
    <div class="conf"><span>1 € misé → <b>${eur(c.odd)}</b></span><span class="prob">${pct(c.prob)} de chances</span></div>
    ${c.status === 'pending' && !c.legs.some(started) ? `<button class="use-btn" data-use="${esc(c.id)}">Modifier ce combiné ↓</button>` : ''}
  </article>`;
}

const emptyBig = (icon, title, text) => `<div class="empty"><div class="big">${icon}</div><h3>${title}</h3><p class="muted">${text}</p></div>`;

// ----------------------------- Onglet Pronos -----------------------------
function renderToday(data, stats) {
  const ok = data && data.version === 3 && data.date === todayISO();
  $('#gain-safe').innerHTML = gainHTML(stats && stats.safe, ok ? data.safe : [], 'pari safe');
  $('#gain-grosse').innerHTML = gainHTML(stats && stats.grosse, ok && data.grosse ? [data.grosse] : [], 'grosse cote');
  $('#grosse').innerHTML = '';

  if (!data || !data.date || data.version !== 3) {
    $('#safe').innerHTML = emptyBig('⏳', 'Pas encore de pronos', 'La prochaine mise à jour automatique arrive bientôt.');
    return;
  }
  if (!ok) {
    $('#safe').innerHTML = emptyBig('🕗', 'Pronos en préparation', 'Les pronos du jour arrivent chaque matin. Reviens un peu plus tard !');
    return;
  }

  $('#safe').innerHTML = data.safe.length
    ? data.safe.map((p, i) => pickCard(p, i)).join('')
    : emptyBig('🛑', 'Aucun pari safe aujourd\'hui', `${data.analysedMatches ? `${data.analysedMatches} match(s) analysé(s), aucun ne passe nos critères.` : 'Pas de match dans les grands championnats aujourd\'hui.'} Parfois, le meilleur pari, c'est de ne pas parier.`);

  $('#grosse').innerHTML = data.grosse
    ? pickCard(data.grosse, 0, true)
    : '<div class="small-empty">Pas de grosse cote crédible aujourd\'hui.</div>';

  const bits = [`${data.analysedMatches} match(s) analysé(s)`];
  bits.push(data.oddsUpdatedAt ? `cotes mises à jour à ${hour(data.oddsUpdatedAt)}` : `mis à jour à ${hour(data.updatedAt)}`);
  $('#picks-meta').textContent = bits.join(' · ') + ' · ▲▼ = la cote a bougé depuis le matin';
}

// ----------------------------- Onglet Combiné -----------------------------
let OPTIONS = [];           // toutes les sélections disponibles
const selected = new Map(); // id → sélection

function renderCombos(data, stats) {
  const ok = data && data.version === 3 && data.date === todayISO();
  $('#gain-combo').innerHTML = gainHTML(stats && stats.combo, ok ? data.combos : [], 'combiné proposé');
  if (!ok) {
    $('#combos').innerHTML = '<div class="small-empty">Les combinés du jour arrivent avec les pronos du matin.</div>';
    $('#builder').innerHTML = '';
    return;
  }
  $('#combos').innerHTML = data.combos.length
    ? data.combos.map(comboCard).join('')
    : '<div class="small-empty">Pas assez de pronos fiables pour proposer un combiné aujourd\'hui.</div>';

  // Liste des sélections du créateur (sans doublon)
  const seen = new Set();
  const add = (p, group) => { if (p && !seen.has(p.id)) { seen.add(p.id); OPTIONS.push({ ...p, group }); } };
  data.safe.forEach((p) => add(p, 'Paris safe'));
  add(data.grosse, 'Grosse cote');
  data.combos.flatMap((c) => c.legs).forEach((p) => add(p, 'Autres pronos du jour'));
  (data.others || []).forEach((p) => add(p, 'Autres pronos du jour'));
  renderBuilder();

  document.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => {
    const c = data.combos.find((x) => x.id === b.dataset.use);
    selected.clear();
    c.legs.forEach((l) => { const o = OPTIONS.find((x) => x.id === l.id); if (o) selected.set(o.id, o); });
    renderBuilder();
    $('#builder').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

function renderBuilder() {
  if (!OPTIONS.length) { $('#builder').innerHTML = '<div class="small-empty">Aucune sélection disponible aujourd\'hui.</div>'; updateSlip(); return; }
  const groups = ['Paris safe', 'Grosse cote', 'Autres pronos du jour'];
  const takenMatches = new Set([...selected.values()].map((s) => s.matchId));
  $('#builder').innerHTML = groups.map((g) => {
    const list = OPTIONS.filter((o) => o.group === g);
    if (!list.length) return '';
    return `<div class="b-group">${g}</div>` + list.map((o) => {
      const on = selected.has(o.id);
      const off = !on && (started(o) || o.status !== 'pending');
      const sameMatch = !on && takenMatches.has(o.matchId);
      return `<div class="opt ${on ? 'on' : ''} ${off ? 'off' : ''}" data-id="${esc(o.id)}">
        <span class="box">${on ? '✓' : ''}</span>
        <span class="m">${esc(o.home.name)} – ${esc(o.away.name)}</span>
        <span class="o"><b>${o.oddApprox ? '≈' : ''}${fmt(o.odd)}</b><span class="src">${esc(o.oddSource || '')}</span></span>
        <span class="l">${esc(o.label)} · ${off ? (o.status !== 'pending' ? STATUS[o.status] : 'commencé') : hour(o.kickoff)}${sameMatch ? ' · remplace ton choix sur ce match' : ''}</span>
      </div>`;
    }).join('');
  }).join('');

  document.querySelectorAll('.opt').forEach((el) => el.addEventListener('click', () => {
    if (el.classList.contains('off')) return;
    const o = OPTIONS.find((x) => x.id === el.dataset.id);
    if (selected.has(o.id)) selected.delete(o.id);
    else {
      for (const [id, s] of selected) if (s.matchId === o.matchId) selected.delete(id); // 1 seul pari par match
      selected.set(o.id, o);
    }
    renderBuilder();
  }));
  updateSlip();
}

function updateSlip() {
  const legs = [...selected.values()];
  const show = legs.length > 0 && !$('#combo-tab').classList.contains('hidden');
  $('#slip').classList.toggle('hidden', !show);
  document.body.classList.toggle('has-slip', show);
  if (!legs.length) return;
  const odd = legs.reduce((s, l) => s * l.odd, 1);
  const prob = legs.reduce((s, l) => s * (l.prob || 0), 1);
  const stake = Math.max(0, parseFloat(String($('#slip-stake').value).replace(',', '.')) || 0);
  $('#slip-count').textContent = `${legs.length} sélection${legs.length > 1 ? 's' : ''} · ${pct(prob)} de chances estimées`;
  $('#slip-odd').textContent = fmt(odd);
  $('#slip-gain').textContent = eur(stake * odd);
  const notWina = legs.filter((l) => l.oddSource !== 'Winamax').length;
  $('#slip-note').textContent = (legs.length === 1 ? 'Ajoute au moins une 2e sélection pour faire un combiné. ' : '') +
    (notWina ? `${notWina} cote(s) ne viennent pas de Winamax. ` : '') +
    'Vérifie la cote finale sur Winamax avant de valider (boosts et arrondis possibles).';
}

$('#slip-stake').addEventListener('input', updateSlip);
$('#slip-clear').addEventListener('click', () => { selected.clear(); renderBuilder(); });

// ----------------------------- Onglet Historique -----------------------------
function renderStats(stats) {
  if (!stats || !stats.safe) return;
  const s = stats.safe;
  if (s.total) { $('#st-rate').textContent = pct(s.rate); $('#st-total').textContent = `${s.won}/${s.total}`; }
  const total = stats.all ? stats.all.profit : s.profit;
  if (s.total || (stats.grosse && stats.grosse.total) || (stats.combo && stats.combo.total)) {
    const pr = $('#st-profit');
    pr.textContent = eur(total, true);
    pr.className = total >= 0 ? 'pos' : 'neg';
  }
  $('#type-stats').innerHTML = ['safe', 'grosse', 'combo'].map((t) => {
    const x = stats[t] || {};
    return `<div><span class="tag ${t}">${TYPES[t]}</span><b>${x.total ? pct(x.rate) : '–'}</b>${x.total ? `${x.won}/${x.total} gagnés<br>1 €/pari : ${eur(x.profit, true)}` : 'pas encore joué'}</div>`;
  }).join('');
}

let historyDays = [], shownDays = 0;
function renderHistory(hist) {
  const today = todayISO();
  const keep = (p) => p.status !== 'pending' || p.date < today;
  const items = [...(hist?.picks || []).map((p) => ({ type: 'safe', ...p })), ...(hist?.combos || [])].filter(keep);
  const byDay = {};
  for (const p of items) (byDay[p.date] = byDay[p.date] || []).push(p);
  historyDays = Object.keys(byDay).sort().reverse().map((d) => [d, byDay[d]]);
  if (!historyDays.length) {
    $('#history-list').innerHTML = emptyBig('📊', 'Historique vide', 'Les pronos apparaîtront ici une fois les matchs joués.');
    return;
  }
  showMore();
}

function historyRow(p) {
  const res = p.status === 'won' ? `<span class="muted small">${eur(p.odd - 1, true)}</span>` : p.status === 'lost' ? '<span class="muted small">-1,00 €</span>' : '';
  if (p.type === 'combo') {
    return `<div class="row">
      <div class="match"><span class="tag combo">COMBINÉ</span>${esc(p.name || `${p.legs.length} sélections`)}</div>
      <div class="right"><span class="badge ${p.status}">${STATUS[p.status]}</span><b>${fmt(p.odd)}</b>${res}</div>
      <div class="sub">${p.legs.map((l) => `${esc(l.home.name)} : ${esc(l.label)}`).join(' · ')}</div>
    </div>`;
  }
  return `<div class="row">
    <div class="match"><span class="tag ${p.type}">${p.type === 'grosse' ? 'GROSSE' : 'SAFE'}</span>${esc(p.home.name)} – ${esc(p.away.name)}</div>
    <div class="right"><span class="badge ${p.status}">${STATUS[p.status]}</span><b>${fmt(p.odd)}</b>${res}</div>
    <div class="sub">${esc(p.label)}${p.score ? ` · ${esc(p.score)}` : ''}</div>
  </div>`;
}

function showMore() {
  const order = { safe: 0, grosse: 1, combo: 2 };
  const next = historyDays.slice(shownDays, shownDays + 10);
  shownDays += next.length;
  $('#history-list').insertAdjacentHTML('beforeend', next.map(([d, items]) => {
    const w = items.filter((p) => p.status === 'won').length;
    const s = items.filter((p) => p.status === 'won' || p.status === 'lost').length;
    items.sort((a, b) => order[a.type] - order[b.type]);
    return `<div class="day">
      <div class="day-title"><span>${longDate(d)}</span><span>${s ? `${w}/${s} · ${Math.round((w / s) * 100)} %` : ''}</span></div>
      ${items.map(historyRow).join('')}
    </div>`;
  }).join(''));
  $('#more').classList.toggle('hidden', shownDays >= historyDays.length);
}

// ----------------------------- Démarrage -----------------------------
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
  document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('hidden', p.id !== t.dataset.tab));
  updateSlip();
  window.scrollTo({ top: 0 });
}));
$('#more').addEventListener('click', showMore);

(async () => {
  $('#today-date').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  const [picks, hist] = await Promise.all([load('picks.json'), load('history.json')]);
  const stats = hist && hist.stats;
  renderToday(picks, stats);
  renderCombos(picks, stats);
  renderStats(stats);
  renderHistory(hist);
})();
