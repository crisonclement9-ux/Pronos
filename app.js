// Pronos du Jour — affichage (lit les fichiers data/picks.json et data/history.json)
const STATUS = { won: 'Gagné', lost: 'Perdu', pending: 'En cours', void: 'Annulé' };
const $ = (s) => document.querySelector(s);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtOdd = (o) => Number(o).toFixed(2).replace('.', ',');
const hour = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const longDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

async function load(file) {
  try {
    const r = await fetch(`data/${file}?v=${Date.now()}`);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

function crest(url) {
  return url ? `<img src="${esc(url)}" alt="" loading="lazy" onerror="this.remove()">` : '';
}

function pickCard(p, i) {
  const finished = p.status === 'won' || p.status === 'lost';
  const bars = [1, 2, 3, 4, 5].map((n) => `<i class="${n <= p.confidence ? 'on' : ''}"></i>`).join('');
  return `
  <article class="pick ${p.status}" style="animation-delay:${i * 70}ms">
    <div class="pick-head">
      <span class="league">${esc(p.competitionName)}</span>
      ${p.status && p.status !== 'pending' ? `<span class="badge ${p.status}">${STATUS[p.status]}</span>` : `<span class="time">${hour(p.kickoff)}</span>`}
    </div>
    <div class="teams">
      <div class="team">${crest(p.home.crest)}<span>${esc(p.home.name)}</span></div>
      ${finished && p.score ? `<span class="score">${esc(p.score)}</span>` : '<span class="vs">VS</span>'}
      <div class="team away"><span>${esc(p.away.name)}</span>${crest(p.away.crest)}</div>
    </div>
    <div class="bet">
      <span class="pick-label">${esc(p.label)}</span>
      <span class="odd" title="${p.oddReal ? 'Cote moyenne des bookmakers' : 'Cote estimée'}">${p.oddReal ? '' : '<small>≈</small>'}${fmtOdd(p.odd)}</span>
    </div>
    <div class="conf">
      <span>Confiance</span><span class="bars">${bars}</span>
      <span class="prob">${Math.round(p.prob * 100)} % estimé</span>
    </div>
    <div class="analysis">${(p.analysis || []).map((l) => `<p>${esc(l)}</p>`).join('')}</div>
  </article>`;
}

function renderToday(data) {
  const box = $('#picks');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });

  if (!data || !data.date) {
    box.innerHTML = `<div class="empty"><div class="big">⏳</div><h3>Pas encore de pronos</h3>
      <p class="muted">La première mise à jour automatique n'a pas encore tourné.</p></div>`;
    return;
  }
  if (data.date !== today) {
    box.innerHTML = `<div class="empty"><div class="big">🕗</div><h3>Pronos en préparation</h3>
      <p class="muted">Les pronos du jour arrivent chaque matin. Reviens un peu plus tard !</p></div>`;
    return;
  }
  if (!data.picks.length) {
    box.innerHTML = `<div class="empty"><div class="big">🛑</div><h3>Aucun prono assez sûr aujourd'hui</h3>
      <p class="muted">${data.analysedMatches ? `${data.analysedMatches} match(s) analysé(s), aucun ne passe nos critères.` : 'Pas de match dans les grands championnats aujourd\'hui.'}
      Parfois, le meilleur pari, c'est de ne pas parier.</p></div>`;
    return;
  }
  box.innerHTML = data.picks.map(pickCard).join('');
  $('#picks-meta').textContent = `${data.picks.length} prono(s) retenu(s) sur ${data.analysedMatches} match(s) analysé(s)` +
    (data.updatedAt ? ` · mis à jour à ${hour(data.updatedAt)}` : '');
}

function renderStats(stats) {
  if (!stats || !stats.total) return;
  $('#st-rate').textContent = Math.round(stats.rate * 100) + ' %';
  $('#st-total').textContent = `${stats.won}/${stats.total}`;
  const pr = $('#st-profit');
  pr.textContent = (stats.profit > 0 ? '+' : '') + stats.profit.toFixed(1).replace('.', ',') + ' u';
  pr.className = stats.profit >= 0 ? 'pos' : 'neg';
}

let historyDays = [], shownDays = 0;
function renderHistory(hist) {
  const settled = (hist?.picks || []).filter((p) => p.status !== 'pending' || p.date < new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' }));
  const byDay = {};
  for (const p of settled) (byDay[p.date] = byDay[p.date] || []).push(p);
  historyDays = Object.keys(byDay).sort().reverse().map((d) => [d, byDay[d]]);
  if (!historyDays.length) {
    $('#history-list').innerHTML = `<div class="empty"><div class="big">📊</div><h3>Historique vide</h3>
      <p class="muted">Les pronos apparaîtront ici une fois les matchs joués.</p></div>`;
    return;
  }
  showMore();
}

function showMore() {
  const next = historyDays.slice(shownDays, shownDays + 10);
  shownDays += next.length;
  $('#history-list').insertAdjacentHTML('beforeend', next.map(([d, picks]) => {
    const w = picks.filter((p) => p.status === 'won').length;
    const s = picks.filter((p) => p.status === 'won' || p.status === 'lost').length;
    return `<div class="day">
      <div class="day-title"><span>${longDate(d)}</span><span>${s ? `${w}/${s}` : ''}</span></div>
      ${picks.map((p) => `
        <div class="row">
          <div class="match">${esc(p.home.name)} – ${esc(p.away.name)}</div>
          <div class="right"><span class="badge ${p.status}">${STATUS[p.status]}</span><b>${fmtOdd(p.odd)}</b></div>
          <div class="sub">${esc(p.label)}${p.score ? ` · ${esc(p.score)}` : ''}</div>
        </div>`).join('')}
    </div>`;
  }).join(''));
  $('#more').classList.toggle('hidden', shownDays >= historyDays.length);
}

document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
  $('#today').classList.toggle('hidden', t.dataset.tab !== 'today');
  $('#history').classList.toggle('hidden', t.dataset.tab !== 'history');
}));
$('#more').addEventListener('click', showMore);

(async () => {
  $('#today-date').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
  const [picks, hist] = await Promise.all([load('picks.json'), load('history.json')]);
  renderToday(picks);
  renderStats(hist?.stats);
  renderHistory(hist);
})();
