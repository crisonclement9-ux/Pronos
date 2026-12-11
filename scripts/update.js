/*
 * Pronos du Jour — script de mise à jour (version 2)
 * --------------------------------------------------
 * Modes (choisis automatiquement par .github/workflows/update.yml) :
 *   full    (le matin)      : vérifie les résultats d'hier + crée les pronos du jour
 *   odds    (midi, 17 h)    : rafraîchit les cotes des pronos du jour (si assez de crédits)
 *   resolve (le soir)       : vérifie les résultats et met à jour l'historique
 *
 * Pronos du jour :
 *   🛡️ Paris safe   : jusqu'à 5 pronos, les plus probables
 *   💥 Grosse cote  : 1 pari à grosse cote mais crédible (meilleure "valeur")
 *   🔗 Combinés     : 3 combinés proposés (sûr, du jour, audacieux)
 *   + autres pronos : pour composer ses propres combinés sur le site
 *
 * Aucune dépendance à installer : Node 20 suffit.
 */
'use strict';
const fs = require('fs');
const path = require('path');

// ======================= RÉGLAGES (tu peux modifier) =======================
const CONFIG = {
  maxSafe: 5,              // nombre max de paris safe
  minProb: 0.62,           // probabilité minimum d'un pari safe (62 %)
  minOdd: 1.25,            // cote minimum d'un pari safe
  grosseMinOdd: 2.3,       // grosse cote : cote minimum
  grosseMaxOdd: 5.5,       // grosse cote : cote maximum (au-delà c'est du loto)
  grosseMinProb: 0.30,     // grosse cote : au moins 30 % de chances
  maxGrosse: 3,            // nombre de grosses cotes par jour
  grosseMinValue: 1.0,     // grosse cote : chances × cote ≥ 1 (pas de pari perdant sur le long terme)
  learnMinBets: 15,        // auto-ajustement : nombre de paris minimum avant d'ajuster un type de pari ou un championnat
  comboTarget: 2.0,        // combiné : cote visée
  comboMinLegOdd: 1.3,     // combiné : cote minimum de chaque sélection
  bookmaker: 'winamax_fr', // bookmaker affiché en priorité
  maxMatchesAnalysed: 45,
  valueMin: 0.05,          // badge 💎 Value si notre estimation dépasse la cote d'au moins 5 %
};

// universe : 'europe' = grandes compétitions européennes (affichées par défaut), 'autres' = autres championnats
const COMPETITIONS = {
  FL1: { name: 'Ligue 1', odds: 'soccer_france_ligue_one', universe: 'europe' },
  PL:  { name: 'Premier League', odds: 'soccer_epl', universe: 'europe' },
  PD:  { name: 'Liga', odds: 'soccer_spain_la_liga', universe: 'europe' },
  SA:  { name: 'Serie A', odds: 'soccer_italy_serie_a', universe: 'europe' },
  BL1: { name: 'Bundesliga', odds: 'soccer_germany_bundesliga', universe: 'europe' },
  CL:  { name: 'Ligue des champions', odds: 'soccer_uefa_champs_league', universe: 'europe' },
  // Coupes d'Europe absentes de l'offre gratuite football-data : analysées à partir des cotes (oddsOnly)
  EL:   { name: 'Europa League', odds: 'soccer_uefa_europa_league', universe: 'europe', oddsOnly: true, find: 'europa_league' },
  UECL: { name: 'Conference League', odds: 'soccer_uefa_europa_conference_league', universe: 'europe', oddsOnly: true, find: 'conference' },
  // 🌙 Paris de la nuit (stats gratuites officielles : ESPN pour la NBA, NHL.com pour la NHL)
  NBA: { name: 'NBA', odds: 'basketball_nba', universe: 'nuit', night: 'nba', off: true }, // arrêtée à la demande (11/12) : plus de nouveaux paris, les anciens sont quand même vérifiés
  NHL: { name: 'NHL', odds: 'icehockey_nhl', universe: 'nuit', night: 'nhl' },
};
const uniOf = (code) => (COMPETITIONS[code] || {}).universe || 'autres';
const UNIVERSES = ['europe', 'nuit'];
// Bookmakers français utilisés pour la cote moyenne (jusqu'à 10 = 1 seul crédit par marché)
const BOOKMAKERS = ['winamax_fr', 'betclic_fr', 'unibet_fr', 'pmu_fr', 'netbet_fr'];
// Crédits gardés de côté pour les matins restants du mois (les rafraîchissements passent après)
const RESERVE_PER_DAY = 12;     // mises à jour de midi et 17 h : coupées en premier si les crédits baissent
const RESERVE_EXTRA = 10;       // championnats bonus : coupés ensuite
// (les cotes du matin des 6 grands championnats passent toujours en priorité)
// ==========================================================================

const FD_KEY = process.env.FOOTBALL_DATA_KEY || '';
const ODDS_KEY = process.env.ODDS_API_KEY || '';
const MODE = process.env.MODE || 'full';
const DATA_DIR = path.join(__dirname, '..', 'data');
const PICKS_FILE = path.join(DATA_DIR, 'picks.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const META_FILE = path.join(DATA_DIR, 'meta.json');

// ----------------------------- Outils -----------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const fr1 = (x) => (x == null ? '?' : x.toFixed(1).replace('.', ','));

function parisDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}
function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysLeftInMonth(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate() - d; // jours restants après aujourd'hui
}
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}
const teamName = (t) => t.shortName || t.name;

// ------------------ API football-data.org (10 appels/min) ------------------
let lastCall = 0;
async function fd(endpoint) {
  if (!FD_KEY) throw new Error('Clé FOOTBALL_DATA_KEY manquante (voir le guide, étape 5).');
  for (let attempt = 0; attempt < 3; attempt++) {
    const wait = 6500 - (Date.now() - lastCall);
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const res = await fetch('https://api.football-data.org/v4' + endpoint, { headers: { 'X-Auth-Token': FD_KEY } });
    if (res.status === 429) { console.log('Limite API atteinte, pause de 61 s…'); await sleep(61000); continue; }
    if (!res.ok) throw new Error(`football-data ${res.status} sur ${endpoint} : ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
  throw new Error('football-data : trop de tentatives sur ' + endpoint);
}

// ------------------ API The Odds API (cotes) + gestion des crédits ------------------
const meta = readJSON(META_FILE, {});
function creditsOK(cost, reserve) {
  const month = parisDate().slice(0, 7);
  const o = meta.odds;
  if (!o || o.month !== month || o.remaining == null) return true; // nouveau mois : crédits rechargés
  return o.remaining - cost >= reserve;
}
async function fetchOdds(sportKey, markets, reserve = 0) {
  if (!ODDS_KEY) return [];
  const cost = markets.length; // 1 crédit par marché (5 bookmakers = 1 "région")
  if (!creditsOK(cost, reserve)) {
    console.log(`Cotes ${sportKey} non récupérées : crédits gardés pour la suite du mois (${meta.odds.remaining} restants).`);
    return null;
  }
  const url = `https://api.the-odds-api.com/v4/sports/${sportKey}/odds?bookmakers=${BOOKMAKERS.join(',')}` +
    `&markets=${markets.join(',')}&oddsFormat=decimal&dateFormat=iso&apiKey=${ODDS_KEY}`;
  try {
    const res = await fetch(url);
    const remaining = res.headers.get('x-requests-remaining');
    if (remaining != null) meta.odds = { remaining: Number(remaining), month: parisDate().slice(0, 7), updatedAt: new Date().toISOString() };
    if (!res.ok) { console.log(`Odds API ${res.status} pour ${sportKey}`); return null; }
    console.log(`Cotes ${sportKey} (${markets.join('+')}) OK — crédits restants : ${remaining}`);
    return await res.json();
  } catch (e) {
    console.log('Odds API indisponible :', e.message);
    return null;
  }
}

// Endpoints gratuits (0 crédit) : liste des sports et liste des matchs
async function oddsFree(pathq) {
  if (!ODDS_KEY) return null;
  try {
    const res = await fetch(`https://api.the-odds-api.com/v4/${pathq}${pathq.includes('?') ? '&' : '?'}apiKey=${ODDS_KEY}`);
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
let sportsList = null;
async function sportKey(code) {
  const c = COMPETITIONS[code];
  if (!c.find) return c.odds;
  if (!sportsList) sportsList = (await oddsFree('sports?all=true')) || [];
  const hit = sportsList.find((s) => s.key.startsWith('soccer_uefa') && s.key.includes(c.find));
  return hit ? hit.key : c.odds;
}
// Résultats via The Odds API (pour les coupes d'Europe hors football-data) : 2 crédits par compétition
async function fetchScores(sport) {
  if (!ODDS_KEY || !creditsOK(2, 0)) return [];
  try {
    const res = await fetch(`https://api.the-odds-api.com/v4/sports/${sport}/scores?daysFrom=3&dateFormat=iso&apiKey=${ODDS_KEY}`);
    const remaining = res.headers.get('x-requests-remaining');
    if (remaining != null) meta.odds = { remaining: Number(remaining), month: parisDate().slice(0, 7), updatedAt: new Date().toISOString() };
    return res.ok ? await res.json() : [];
  } catch { return []; }
}

function median(arr) {
  if (!arr || !arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function collectOdds(ev, keep) {
  const acc = { home: [], draw: [], away: [], over: {}, under: {} };
  let n = 0;
  for (const b of ev.bookmakers || []) {
    if (!keep(b)) continue;
    n++;
    for (const m of b.markets || []) {
      if (m.key === 'h2h') {
        for (const o of m.outcomes) {
          if (o.name === ev.home_team) acc.home.push(o.price);
          else if (o.name === ev.away_team) acc.away.push(o.price);
          else if (o.name === 'Draw') acc.draw.push(o.price);
        }
      } else if (m.key === 'totals') {
        for (const o of m.outcomes) {
          const side = o.name === 'Over' ? 'over' : o.name === 'Under' ? 'under' : null;
          if (side) (acc[side][o.point] = acc[side][o.point] || []).push(o.price);
        }
      }
    }
  }
  if (!n) return null;
  const out = { home: median(acc.home), draw: median(acc.draw), away: median(acc.away), over: {}, under: {} };
  for (const k in acc.over) out.over[k] = median(acc.over[k]);
  for (const k in acc.under) out.under[k] = median(acc.under[k]);
  return out;
}
function summarizeOdds(ev) {
  return { all: collectOdds(ev, () => true), main: collectOdds(ev, (b) => b.key === CONFIG.bookmaker) };
}

// Les deux API n'écrivent pas les noms pareil ("Man United" / "Manchester United")
const STOP = new Set(['club', 'calcio', 'football', 'futbol', 'and', 'the', 'afc', 'cfc', 'ssc', 'acf', 'vfb', 'vfl', 'tsg', 'fsv', 'sad']);
function tokens(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').split(' ')
    .filter((t) => t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t));
}
function nameSim(team, oddsName) {
  const b = tokens(oddsName);
  let best = 0;
  for (const v of [team.name, team.shortName, team.fullName].filter(Boolean)) {
    const a = tokens(v);
    if (!a.length || !b.length) continue;
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    const hit = s.filter((t) => l.some((u) => u.startsWith(t) || t.startsWith(u))).length;
    best = Math.max(best, hit / s.length);
  }
  return best;
}
function findOddsEvent(home, away, kickoff, events) {
  let best = null, bestScore = 0;
  for (const ev of events || []) {
    if (Math.abs(new Date(ev.commence_time) - new Date(kickoff)) > 3 * 3600e3) continue;
    const h = nameSim(home, ev.home_team), a = nameSim(away, ev.away_team);
    if (h >= 0.5 && a >= 0.5 && h + a > bestScore) { best = ev; bestScore = h + a; }
  }
  return best ? summarizeOdds(best) : null;
}

// ----------------------------- Marchés -----------------------------
const dc = (a, b) => (a && b ? 1 / (1 / a + 1 / b) : null);
const MARKETS = {
  '1':   { label: (H) => `Victoire ${H}`, p: (r) => r.pH, get: (s) => s.home, book: (b) => b.H, api: 'h2h' },
  'X':   { label: () => 'Match nul', p: (r) => r.pD, get: (s) => s.draw, book: (b) => b.D, api: 'h2h' },
  '2':   { label: (H, A) => `Victoire ${A}`, p: (r) => r.pA, get: (s) => s.away, book: (b) => b.A, api: 'h2h' },
  '1X':  { label: (H) => `${H} ou nul`, p: (r) => r.pH + r.pD, get: (s) => dc(s.home, s.draw), book: (b) => (b.H != null ? b.H + b.D : null), api: 'h2h', derived: true },
  'X2':  { label: (H, A) => `Nul ou ${A}`, p: (r) => r.pA + r.pD, get: (s) => dc(s.away, s.draw), book: (b) => (b.A != null ? b.A + b.D : null), api: 'h2h', derived: true },
  'O15': { label: () => 'Plus de 1,5 but', p: (r) => r.o15, get: (s) => s.over['1.5'], book: (b) => b.t['1.5'] && b.t['1.5'].pO, api: 'totals' },
  'O25': { label: () => 'Plus de 2,5 buts', p: (r) => r.o25, get: (s) => s.over['2.5'], book: (b) => b.t['2.5'] && b.t['2.5'].pO, api: 'totals' },
  'U35': { label: () => 'Moins de 3,5 buts', p: (r) => r.u35, get: (s) => s.under['3.5'], book: (b) => b.t['3.5'] && b.t['3.5'].pU, api: 'totals' },
  'BTTS': { label: () => 'Les deux équipes marquent', p: (r) => r.btts, get: () => null, book: () => null, api: null },
};
const SAFE_MARKETS = ['1', '2', '1X', 'X2', 'O15', 'O25', 'U35', 'BTTS', 'H', 'A', 'OV', 'UN'];
const GROSSE_MARKETS = ['1', 'X', '2', 'O25', 'BTTS', 'H', 'A'];

function bookProbs(all) {
  const b = { t: {} };
  if (!all) return b;
  if (all.home && all.draw && all.away) {
    const s = 1 / all.home + 1 / all.draw + 1 / all.away;
    b.H = 1 / all.home / s; b.D = 1 / all.draw / s; b.A = 1 / all.away / s;
  }
  for (const pt of Object.keys(all.over)) {
    const o = all.over[pt], u = all.under[pt];
    if (o && u) { const s = 1 / o + 1 / u; b.t[pt] = { pO: 1 / o / s, pU: 1 / u / s }; }
  }
  return b;
}

// Cote affichée : Winamax si dispo, sinon moyenne des bookmakers FR, sinon estimation
function displayOdd(key, odds, p) {
  const m = MARKETS[key];
  const main = odds && odds.main && m.get(odds.main);
  if (main) return { odd: round(m.derived ? main * 0.97 : main, 2), oddSource: 'Winamax', oddApprox: !!m.derived }; // double chance calculée depuis les cotes Winamax, -3 % par prudence
  const avg = odds && odds.all && m.get(odds.all);
  if (avg) return { odd: round(avg, 2), oddSource: 'Moyenne FR', oddApprox: !!m.derived };
  return { odd: round(0.95 / p, 2), oddSource: 'Estimée', oddApprox: true };
}

// ----------------------------- Analyse -----------------------------
function parseStandings(json) {
  const tables = { TOTAL: [], HOME: [], AWAY: [] };
  for (const s of (json && json.standings) || []) if (tables[s.type]) tables[s.type].push(...s.table);
  const byTeam = {};
  for (const type of Object.keys(tables)) {
    for (const r of tables[type]) {
      byTeam[r.team.id] = byTeam[r.team.id] || {};
      byTeam[r.team.id][type] = {
        played: r.playedGames, gf: r.goalsFor, ga: r.goalsAgainst, pos: r.position,
        won: r.won, draw: r.draw, lost: r.lost,
      };
    }
  }
  const avg = (rows) => {
    const p = rows.reduce((s, r) => s + r.playedGames, 0);
    return p ? rows.reduce((s, r) => s + r.goalsFor, 0) / p : null;
  };
  const leagueAvg = avg(tables.TOTAL) || 1.4;
  return {
    byTeam, size: tables.TOTAL.length, leagueAvg,
    homeAvg: avg(tables.HOME) || leagueAvg * 1.12,
    awayAvg: avg(tables.AWAY) || leagueAvg * 0.88,
  };
}

function computeForm(teamId, json) {
  const last = ((json && json.matches) || [])
    .filter((m) => m.status === 'FINISHED' && m.score && m.score.fullTime && m.score.fullTime.home != null)
    .sort((x, y) => (x.utcDate < y.utcDate ? 1 : -1))
    .slice(0, 5);
  let pts = 0, gf = 0, ga = 0;
  const seq = [];
  for (const m of last) {
    const home = m.homeTeam.id === teamId;
    const f = home ? m.score.fullTime.home : m.score.fullTime.away;
    const a = home ? m.score.fullTime.away : m.score.fullTime.home;
    gf += f; ga += a;
    const r = f > a ? 'V' : f === a ? 'N' : 'D';
    seq.push(r);
    pts += r === 'V' ? 3 : r === 'N' ? 1 : 0;
  }
  const n = last.length;
  return {
    n, seq, wins: seq.filter((x) => x === 'V').length,
    score: n ? pts / (3 * n) : 0.5,
    gfAvg: n ? gf / n : null, gaAvg: n ? ga / n : null,
  };
}

function computeH2H(json, homeId, currentId) {
  const ms = ((json && json.matches) || [])
    .filter((m) => m.id !== currentId && m.status === 'FINISHED' && m.score && m.score.fullTime && m.score.fullTime.home != null)
    .sort((x, y) => (x.utcDate < y.utcDate ? 1 : -1))
    .slice(0, 5);
  const r = { n: ms.length, homeWins: 0, awayWins: 0, draws: 0, over25: 0, btts: 0 };
  for (const m of ms) {
    const { home: h, away: a } = m.score.fullTime;
    if (h === a) r.draws++;
    else if ((h > a) === (m.homeTeam.id === homeId)) r.homeWins++;
    else r.awayWins++;
    if (h + a >= 3) r.over25++;
    if (h > 0 && a > 0) r.btts++;
  }
  return r;
}

function ratio(goals, played, avg) {
  if (!played || !avg) return 1;
  const w = played / (played + 4);
  return w * ((goals / played) / avg) + (1 - w);
}

function expectedGoals(homeId, awayId, st, formH, formA, h2h) {
  const h = st.byTeam[homeId] || {}, a = st.byTeam[awayId] || {};
  const hS = h.HOME && h.HOME.played >= 2 ? [h.HOME, st.homeAvg, st.awayAvg] : h.TOTAL ? [h.TOTAL, st.leagueAvg, st.leagueAvg] : null;
  const aS = a.AWAY && a.AWAY.played >= 2 ? [a.AWAY, st.awayAvg, st.homeAvg] : a.TOTAL ? [a.TOTAL, st.leagueAvg, st.leagueAvg] : null;
  const hAtt = hS ? ratio(hS[0].gf, hS[0].played, hS[1]) : 1;
  const hDef = hS ? ratio(hS[0].ga, hS[0].played, hS[2]) : 1;
  const aAtt = aS ? ratio(aS[0].gf, aS[0].played, aS[1]) : 1;
  const aDef = aS ? ratio(aS[0].ga, aS[0].played, aS[2]) : 1;

  let lh = st.homeAvg * hAtt * aDef;
  let la = st.awayAvg * aAtt * hDef;
  if (formH.n && formA.n) { const f = 1 + 0.12 * (formH.score - formA.score); lh *= f; la /= f; }
  if (h.TOTAL && a.TOTAL && st.size > 1) { const d = (a.TOTAL.pos - h.TOTAL.pos) / st.size; lh *= 1 + 0.1 * d; la *= 1 - 0.1 * d; }
  if (h2h.n >= 3) { const d = (h2h.homeWins - h2h.awayWins) / h2h.n; lh *= 1 + 0.06 * d; la *= 1 - 0.06 * d; }
  return { lh: clamp(lh, 0.2, 4), la: clamp(la, 0.2, 4) };
}

function poissonProbs(lh, la) {
  const pmf = (l, k) => { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; };
  const r = { pH: 0, pD: 0, pA: 0, o15: 0, o25: 0, u35: 0, btts: 0 };
  for (let i = 0; i <= 10; i++) {
    for (let j = 0; j <= 10; j++) {
      const p = pmf(lh, i) * pmf(la, j);
      if (i > j) r.pH += p; else if (i === j) r.pD += p; else r.pA += p;
      if (i + j >= 2) r.o15 += p;
      if (i + j >= 3) r.o25 += p;
      if (i + j <= 3) r.u35 += p;
      if (i > 0 && j > 0) r.btts += p;
    }
  }
  return r;
}

function confidence(p) {
  if (p >= 0.78) return 5;
  if (p >= 0.73) return 4;
  if (p >= 0.68) return 3;
  if (p >= 0.64) return 2;
  return 1;
}

function writeAnalysis(match, key, ctx) {
  const H = teamName(match.homeTeam), A = teamName(match.awayTeam);
  const { formH, formA, stH, stA, h2h, lh, la } = ctx;
  const rk = (s) => (s && s.TOTAL ? ` (${s.TOTAL.pos === 1 ? '1er' : s.TOTAL.pos + 'e'})` : '');
  const form = (f) => (f.n ? `${f.wins} victoire${f.wins > 1 ? 's' : ''} sur ses ${f.n} derniers matchs` : 'forme récente inconnue');
  const rec = (s) => `${s.won}V-${s.draw}N-${s.lost}D`;
  const h2hTxt = (who, wins) => (h2h.n ? `${who} a gagné ${wins} des ${h2h.n} derniers face-à-face` : 'pas de face-à-face récent');

  switch (key) {
    case '1':
    case '1X': {
      const home = stH && stH.HOME ? `, ${rec(stH.HOME)} à domicile` : '';
      return [`${H}${rk(stH)} : ${form(formH)}${home}.`, `${A}${rk(stA)} : ${form(formA)} ; ${h2hTxt(H, h2h.homeWins)}.`];
    }
    case '2':
    case 'X2': {
      const away = stA && stA.AWAY ? `, ${rec(stA.AWAY)} à l'extérieur` : '';
      return [`${A}${rk(stA)} : ${form(formA)}${away}.`, `${H}${rk(stH)} : ${form(formH)} ; ${h2hTxt(A, h2h.awayWins)}.`];
    }
    case 'X':
      return [
        `Match serré : ${fr1(lh)} but(s) attendu(s) pour ${H} contre ${fr1(la)} pour ${A}.`,
        `${H}${rk(stH)} et ${A}${rk(stA)} ; ${h2h.n ? `${h2h.draws} nul(s) sur les ${h2h.n} derniers face-à-face` : 'pas de face-à-face récent'}.`,
      ];
    case 'U35':
      return [
        `${H} encaisse ${fr1(formH.gaAvg)} et ${A} ${fr1(formA.gaAvg)} but(s) par match sur leurs 5 derniers.`,
        `Total attendu ≈ ${fr1(lh + la)} buts${h2h.n ? ` ; ${h2h.n - h2h.over25}/${h2h.n} face-à-face à 2 buts ou moins` : ''}.`,
      ];
    case 'BTTS':
      return [
        `${H} marque ${fr1(formH.gfAvg)} et ${A} ${fr1(formA.gfAvg)} but(s) par match sur leurs 5 derniers.`,
        `Buts attendus : ${fr1(lh)} pour ${H}, ${fr1(la)} pour ${A}${h2h.n ? ` ; les deux ont marqué dans ${h2h.btts}/${h2h.n} face-à-face` : ''}.`,
      ];
    default:
      return [
        `${H} marque ${fr1(formH.gfAvg)} et ${A} ${fr1(formA.gfAvg)} but(s) par match sur leurs 5 derniers.`,
        `Total attendu ≈ ${fr1(lh + la)} buts${h2h.n ? ` ; ${h2h.over25}/${h2h.n} face-à-face à 3 buts ou plus` : ''}.`,
      ];
  }
}

// Analyse un match : renvoie tous les paris possibles avec probabilité et cote
function analyseMatch(match, st, formH, formA, h2h, odds) {
  const { lh, la } = expectedGoals(match.homeTeam.id, match.awayTeam.id, st, formH, formA, h2h);
  const probs = poissonProbs(lh, la);
  const book = bookProbs(odds && odds.all);
  const ctx = { formH, formA, h2h, lh, la, stH: st.byTeam[match.homeTeam.id], stA: st.byTeam[match.awayTeam.id] };
  const H = teamName(match.homeTeam), A = teamName(match.awayTeam);

  return Object.keys(MARKETS).map((key) => {
    const m = MARKETS[key];
    const p = m.p(probs);
    const pb = m.book(book);
    const pFinal = pb != null ? 0.5 * p + 0.5 * pb : p * 0.96; // modèle + avis des bookmakers
    const o = displayOdd(key, odds, p);
    const value = o.oddSource !== 'Estimée' ? round(pFinal * o.odd - 1, 3) : null; // prudence : estimation mélangée modèle + bookmakers
    return {
      key, matchId: match.id, label: m.label(H, A), pFinal, value, ...o,
      build: (type) => ({
        id: `${match.id}-${key}`,
        type,
        matchId: match.id,
        date: parisDate(new Date(match.utcDate)),
        kickoff: match.utcDate,
        competition: match.competition.code,
        competitionName: (COMPETITIONS[match.competition.code] || {}).name || match.competition.name,
        home: { name: H, fullName: match.homeTeam.name, crest: match.homeTeam.crest || null },
        away: { name: A, fullName: match.awayTeam.name, crest: match.awayTeam.crest || null },
        market: key,
        label: m.label(H, A),
        odd: o.odd,
        oddOpen: o.odd,
        oddSource: o.oddSource,
        oddApprox: o.oddApprox,
        prob: round(pFinal, 3),
        pModel: round(p, 3),
        value,
        confidence: confidence(pFinal),
        analysis: writeAnalysis(match, key, ctx),
        status: 'pending',
      }),
    };
  });
}

// Analyse "légère" (coupes d'Europe hors offre gratuite) : basée sur l'avis des bookmakers
async function analyseOddsOnly(code, today) {
  const sport = await sportKey(code);
  const events = ((await oddsFree(`sports/${sport}/events?dateFormat=iso`)) || [])
    .filter((e) => parisDate(new Date(e.commence_time)) === today && new Date(e.commence_time) > new Date());
  if (!events.length) return [];
  console.log(`${events.length} match(s) de ${COMPETITIONS[code].name} aujourd'hui (analyse par les cotes).`);
  const odds = await fetchOdds(sport, ['h2h', 'totals'], 0);
  const out = [];
  for (const ev of odds || []) {
    if (!events.some((e) => e.id === ev.id)) continue;
    const o = summarizeOdds(ev);
    const b = bookProbs(o.all);
    if (b.H == null) continue;
    const match = {
      id: `oa_${ev.id}`, utcDate: ev.commence_time, competition: { code, name: COMPETITIONS[code].name },
      homeTeam: { id: null, name: ev.home_team, shortName: ev.home_team, crest: null },
      awayTeam: { id: null, name: ev.away_team, shortName: ev.away_team, crest: null },
    };
    const H = ev.home_team, A = ev.away_team;
    const P = (x) => `${Math.round(x * 100)} %`;
    const analysis = [
      `Selon les bookmakers : ${H} ${P(b.H)} · nul ${P(b.D)} · ${A} ${P(b.A)}.`,
      `Analyse basée sur les cotes uniquement (pas de stats détaillées gratuites pour la ${COMPETITIONS[code].name}).`,
    ];
    const cands = [];
    for (const key of Object.keys(MARKETS)) {
      const m = MARKETS[key];
      const pb = m.book(b);
      if (pb == null) continue;
      const pFinal = pb * 0.97; // pas de modèle maison ici : on reste prudent
      const od = displayOdd(key, o, pb);
      if (od.oddSource === 'Estimée') continue;
      cands.push({
        key, matchId: match.id, label: m.label(H, A), pFinal, value: null, ...od,
        build: (type) => ({
          id: `${match.id}-${key}`, type, matchId: match.id, date: today, kickoff: match.utcDate,
          competition: code, competitionName: COMPETITIONS[code].name,
          home: { name: H, fullName: H, crest: null }, away: { name: A, fullName: A, crest: null },
          market: key, label: m.label(H, A), odd: od.odd, oddOpen: od.odd, oddSource: od.oddSource, oddApprox: od.oddApprox,
          prob: round(pFinal, 3), pModel: null, value: null, confidence: confidence(pFinal), analysis, status: 'pending', light: true,
        }),
      });
    }
    out.push({ match, cands });
  }
  return out;
}

// ============================ 🌙 NBA / NHL ============================
async function getJSON(url) {
  try { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 pronos-du-jour' } }); return r.ok ? await r.json() : null; }
  catch { return null; }
}
const etDate = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));
function normCdf(x) { // fonction de répartition de la loi normale
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
const rec = (s) => { const [w, l] = String(s || '0-0').split('-').map(Number); return { w: w || 0, l: l || 0, pct: w + l ? w / (w + l) : 0.5, txt: s || '?' }; };

// Stats d'équipe NBA (ESPN) : points marqués/encaissés, bilans domicile/extérieur, 10 derniers matchs
async function nbaTeams() {
  const j = await getJSON('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings');
  const out = [];
  for (const conf of (j && j.children) || []) {
    for (const e of (conf.standings && conf.standings.entries) || []) {
      const st = {};
      for (const x of e.stats || []) st[x.name] = x.value != null ? x.value : x.summary || x.displayValue;
      out.push({
        name: e.team.displayName, shortName: e.team.shortDisplayName || e.team.name,
        pf: st.avgPointsFor, pa: st.avgPointsAgainst,
        total: rec(st.overall), home: rec(st.Home), road: rec(st.Road), l10: rec(st['Last Ten Games']),
      });
    }
  }
  return out;
}
// Stats d'équipe NHL (NHL.com) : buts domicile/extérieur, 10 derniers matchs
async function nhlTeams() {
  const j = await getJSON('https://api-web.nhle.com/v1/standings/now');
  return ((j && j.standings) || []).map((t) => ({
    name: (t.teamName && t.teamName.default) || '', shortName: (t.teamCommonName && t.teamCommonName.default) || '',
    rank: t.leagueSequence, gp: t.gamesPlayed, gf: t.goalFor, ga: t.goalAgainst,
    homeGP: t.homeGamesPlayed, homeGF: t.homeGoalsFor, homeGA: t.homeGoalsAgainst,
    roadGP: t.roadGamesPlayed, roadGF: t.roadGoalsFor, roadGA: t.roadGoalsAgainst,
    total: { txt: `${t.wins || 0}-${t.losses || 0}-${t.otLosses || 0}` }, home: { txt: `${t.homeWins || 0}-${t.homeLosses || 0}-${t.homeOtLosses || 0}` },
    road: { txt: `${t.roadWins || 0}-${t.roadLosses || 0}-${t.roadOtLosses || 0}` },
    l10: { txt: `${t.l10Wins || 0}-${t.l10Losses || 0}-${t.l10OtLosses || 0}`, pct: t.l10GamesPlayed ? (t.l10Points || 0) / (2 * t.l10GamesPlayed) : 0.5 },
  }));
}
const findTeam = (teams, name) => {
  let best = null, sc = 0;
  // Bonus si le nom complet couvre tous les mots (évite « Blues » = « Blue Jackets »)
  const b = tokens(name);
  for (const t of teams) {
    const v = nameSim(t, name);
    if (v < 0.5) continue;
    const full = tokens(t.fullName || t.name || '');
    const cover = b.length ? b.filter((w) => full.includes(w)).length / b.length : 0;
    if (v + cover > sc) { sc = v + cover; best = t; }
  }
  return best;
};
// NHL : les bookmakers français donnent le « Résultat » en 3 issues (temps réglementaire, nul possible).
// On en déduit le « Vainqueur » (prolongation et tirs au but inclus) : le nul est partagé entre les deux équipes,
// puis on remet une marge bookmaker de ~9 % (vérifié sur Winamax : Nashville 1,56 / 4,30 / 4,20 → ≈1,35 contre 1,33 réel).
const VAINQUEUR_MARGIN = 1.09;
function vainqueur(src) {
  if (!src || !src.home || !src.away) return null;
  if (!src.draw) return { home: src.home, away: src.away, approx: false, pH: (1 / src.home) / (1 / src.home + 1 / src.away) };
  const s = 1 / src.home + 1 / src.draw + 1 / src.away;
  const pH = (1 / src.home) / s + (1 / src.draw) / s * 0.5;
  return { home: round(1 / (pH * VAINQUEUR_MARGIN), 2), away: round(1 / ((1 - pH) * VAINQUEUR_MARGIN), 2), approx: true, pH };
}

// Ligne principale des totaux : celle où les cotes Plus/Moins sont les plus équilibrées
function mainLine(src) {
  if (!src) return null;
  let best = null;
  for (const k of Object.keys(src.over)) {
    const o = src.over[k], u = src.under[k];
    if (!o || !u) continue;
    if (!best || Math.abs(o - u) < best.d) best = { line: Number(k), o, u, d: Math.abs(o - u) };
  }
  return best;
}

async function analyseNight(code, today) {
  const C = COMPETITIONS[code], sport = C.night;
  const now = Date.now();
  const events = ((await oddsFree(`sports/${C.odds}/events?dateFormat=iso`)) || [])
    .filter((e) => { const t = new Date(e.commence_time).getTime(); return t > now && t < now + 22 * 3600e3; });
  if (!events.length) { console.log(`${C.name} : pas de match cette nuit.`); return []; }
  console.log(`${events.length} match(s) de ${C.name} cette nuit.`);
  const odds = await fetchOdds(C.odds, ['h2h', 'totals'], 0);
  if (!odds) return [];
  const teams = sport === 'nba' ? await nbaTeams() : await nhlTeams();
  const unit = sport === 'nba' ? 'points' : 'buts';
  const f1 = (x) => (x == null ? '?' : Number(x).toFixed(1).replace('.', ','));
  const out = [];

  for (const ev of odds) {
    if (!events.some((e) => e.id === ev.id)) continue;
    const o = summarizeOdds(ev);
    if (!o.all || !o.all.home || !o.all.away) continue;
    const H = ev.home_team, A = ev.away_team;
    const th = findTeam(teams, H), ta = findTeam(teams, A);
    const ml = mainLine(o.main) || mainLine(o.all);
    const lineAll = ml && o.all.over[String(ml.line)] && o.all.under[String(ml.line)] ? { o: o.all.over[String(ml.line)], u: o.all.under[String(ml.line)] } : null;

    // Probabilités des bookmakers (sans marge), victoire prolongation incluse
    const vAll = vainqueur(o.all), vMain = vainqueur(o.main);
    const bH = vAll.pH, bA = 1 - bH;
    const bOver = lineAll ? (1 / lineAll.o) / (1 / lineAll.o + 1 / lineAll.u) : null;

    // Notre modèle
    let pH = null, pOver = null, expTotal = null, lines;
    if (th && ta && sport === 'nba' && th.pf && ta.pf) {
      const eh = (th.pf + ta.pa) / 2 + 1.25, ea = (ta.pf + th.pa) / 2 - 1.25;
      const mu = eh - ea + 3 * (th.l10.pct - ta.l10.pct) + 2 * (th.home.pct - ta.road.pct);
      pH = normCdf(mu / 12.5);
      expTotal = eh + ea;
      if (ml) pOver = normCdf((expTotal - ml.line) / 17);
      lines = {
        side: (t, where, r) => `${t.name} (${t.total.txt}, ${r.txt} ${where}) : ${f1(t.pf)} pts marqués, ${f1(t.pa)} encaissés par match ; 10 derniers : ${t.l10.txt}.`,
        H: () => [lines.side(th, 'à domicile', th.home), lines.side(ta, "à l'extérieur", ta.road)],
        A: () => [lines.side(ta, "à l'extérieur", ta.road), lines.side(th, 'à domicile', th.home)],
        T: () => [`${th.name} : ${f1(th.pf)} pts marqués / ${f1(th.pa)} encaissés ; ${ta.name} : ${f1(ta.pf)} / ${f1(ta.pa)} par match.`,
          `Total attendu ≈ ${f1(expTotal)} points pour une ligne à ${f1(ml && ml.line)}.`],
      };
    } else if (th && ta && sport === 'nhl' && th.homeGP && ta.roadGP) {
      let lh = (th.homeGF / th.homeGP + ta.roadGA / ta.roadGP) / 2;
      let la = (ta.roadGF / ta.roadGP + th.homeGA / th.homeGP) / 2;
      const f = 1 + 0.15 * (th.l10.pct - ta.l10.pct); lh *= f; la /= f;
      const pmf = (l, k) => { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; };
      let ph = 0, pd = 0, over = 0;
      for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
        const p = pmf(lh, i) * pmf(la, j);
        if (i > j) ph += p; else if (i === j) pd += p;
        const tot = i + j + (i === j ? 1 : 0); // prolongation / tirs au but = 1 but de plus
        if (ml && tot > ml.line) over += p;
      }
      pH = ph + pd * 0.52; // un peu d'avantage à domicile en prolongation
      expTotal = lh + la + pd;
      if (ml) pOver = over;
      lines = {
        side: (t, where, gp, gf, ga, r) => `${t.name} (${t.total.txt}, ${r.txt} ${where}) : ${f1(gf / gp)} buts marqués, ${f1(ga / gp)} encaissés ; 10 derniers : ${t.l10.txt}.`,
        H: () => [lines.side(th, 'à domicile', th.homeGP, th.homeGF, th.homeGA, th.home), lines.side(ta, "à l'extérieur", ta.roadGP, ta.roadGF, ta.roadGA, ta.road)],
        A: () => [lines.side(ta, "à l'extérieur", ta.roadGP, ta.roadGF, ta.roadGA, ta.road), lines.side(th, 'à domicile', th.homeGP, th.homeGF, th.homeGA, th.home)],
        T: () => [`Buts attendus : ${f1(lh)} pour ${th.name}, ${f1(la)} pour ${ta.name}.`, `Total attendu ≈ ${f1(expTotal)} buts pour une ligne à ${f1(ml && ml.line)}.`],
      };
    }
    if (!lines) {
      const P = (x) => `${Math.round(x * 100)} %`;
      const l = [`Selon les bookmakers : ${H} ${P(bH)} · ${A} ${P(bA)}.`, 'Stats d\'équipe indisponibles ce jour : analyse basée sur les cotes.'];
      lines = { H: () => l, A: () => l, T: () => l };
    }

    const match = {
      id: `${sport}_${ev.id}`, utcDate: ev.commence_time, competition: { code, name: C.name },
      homeTeam: { id: null, name: H, shortName: H }, awayTeam: { id: null, name: A, shortName: A },
    };
    const lineTxt = ml ? String(ml.line).replace('.', ',') : '';
    const defs = [
      { key: 'H', label: `Victoire ${H}`, p: pH, pb: bH, main: vMain && vMain.home, avg: vAll.home, an: lines.H, approx: vAll.approx },
      { key: 'A', label: `Victoire ${A}`, p: pH == null ? null : 1 - pH, pb: bA, main: vMain && vMain.away, avg: vAll.away, an: lines.A, approx: vAll.approx },
    ];
    if (ml && lineAll) {
      defs.push({ key: 'OV', label: `Plus de ${lineTxt} ${unit}`, p: pOver, pb: bOver, main: o.main && o.main.over[String(ml.line)], avg: lineAll.o, an: lines.T, line: ml.line });
      defs.push({ key: 'UN', label: `Moins de ${lineTxt} ${unit}`, p: pOver == null ? null : 1 - pOver, pb: 1 - bOver, main: o.main && o.main.under[String(ml.line)], avg: lineAll.u, an: lines.T, line: ml.line });
    }
    const cands = defs.map((d) => {
      const pFinal = d.p != null ? 0.5 * d.p + 0.5 * d.pb : d.pb * 0.97;
      const odd = round(d.main || d.avg, 2);
      const oddSource = d.main ? 'Winamax' : 'Moyenne FR';
      const value = d.p != null ? round(pFinal * odd - 1, 3) : null;
      return {
        key: d.key, matchId: match.id, line: d.line, label: d.label, pFinal, value, odd, oddSource, oddApprox: !!d.approx,
        build: (type) => ({
          id: `${match.id}-${d.key}`, type, matchId: match.id, sport, date: today, kickoff: ev.commence_time,
          competition: code, competitionName: C.name,
          home: { name: H, fullName: H, crest: null }, away: { name: A, fullName: A, crest: null },
          market: d.key, line: d.line, label: d.label, odd, oddOpen: odd, oddSource, oddApprox: !!d.approx,
          prob: round(pFinal, 3), pModel: d.p != null ? round(d.p, 3) : null, value,
          confidence: confidence(pFinal), analysis: d.an(), status: 'pending',
        }),
      };
    });
    console.log(`  ${H} - ${A} → ${cands.slice().sort((a, b) => b.pFinal - a.pFinal)[0].label} (${th && ta ? 'stats + cotes' : 'cotes seules'})`);
    out.push({ match, cands });
  }
  return out;
}

// Résultat d'un match de la nuit (sources gratuites)
async function nightResult(p, cache) {
  const d = etDate(p.kickoff);
  if (p.sport === 'nhl') {
    const k = 'nhl_' + d;
    if (!cache[k]) cache[k] = (((await getJSON(`https://api-web.nhle.com/v1/score/${d}`)) || {}).games || []).map((g) => ({
      home: `${(g.homeTeam.placeName || {}).default || ''} ${g.homeTeam.name.default}`, away: `${(g.awayTeam.placeName || {}).default || ''} ${g.awayTeam.name.default}`,
      hs: g.homeTeam.score, as: g.awayTeam.score, done: ['OFF', 'FINAL'].includes(g.gameState),
    }));
    return cache[k];
  }
  const k = 'nba_' + d;
  if (!cache[k]) cache[k] = (((await getJSON(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${d.replace(/-/g, '')}`)) || {}).events || []).map((e) => {
    const c = e.competitions[0].competitors;
    const h = c.find((x) => x.homeAway === 'home'), a = c.find((x) => x.homeAway === 'away');
    return { home: h.team.displayName, away: a.team.displayName, hs: Number(h.score), as: Number(a.score), done: !!e.status.type.completed };
  });
  return cache[k];
}

// ============================ 🧠 Auto-ajustement ============================
const FAMILY = { '1': 'Victoire', '2': 'Victoire', 'H': 'Victoire', 'A': 'Victoire', '1X': 'Double chance', 'X2': 'Double chance', 'X': 'Match nul',
  'O15': '+1,5 but', 'O25': '+2,5 buts', 'U35': '-3,5 buts', 'BTTS': 'Les deux marquent', 'OV': 'Plus de (NBA/NHL)', 'UN': 'Moins de (NBA/NHL)' };
// Compare, pour chaque type de pari et chaque championnat, les % annoncés aux résultats réels
function buildCalibration(history) {
  const settled = (history.picks || []).filter((p) => (p.status === 'won' || p.status === 'lost') && p.prob);
  const groups = {};
  const add = (kind, name, p) => {
    const k = kind + '|' + name;
    const g = (groups[k] = groups[k] || { kind, name, n: 0, won: 0, expected: 0 });
    g.n++; g.won += p.status === 'won' ? 1 : 0; g.expected += p.prob;
  };
  for (const p of settled) {
    if (FAMILY[p.market]) add('market', FAMILY[p.market], p);
    add('competition', p.competition, p);
  }
  const out = {};
  for (const [k, g] of Object.entries(groups)) {
    if (g.n < CONFIG.learnMinBets) continue;
    const ratio = g.won / g.expected;           // > 1 : le site est trop prudent ; < 1 : trop optimiste
    const w = g.n / (g.n + 30);                  // plus il y a de paris, plus on fait confiance aux résultats
    g.factor = Math.round(clamp(1 + w * (ratio - 1), 0.85, 1.03) * 1000) / 1000;
    g.rate = g.won / g.n; g.expectedRate = g.expected / g.n;
    out[k] = g;
  }
  return out;
}
function applyCalibration(all, cal) {
  if (!Object.keys(cal).length) return;
  for (const { cands } of all) {
    for (const c of cands) {
      const comp = c.build('x').competition;
      const f = ((cal['market|' + FAMILY[c.key]] || {}).factor || 1) * ((cal['competition|' + comp] || {}).factor || 1);
      if (f === 1) continue;
      c.pFinal = clamp(c.pFinal * f, 0.01, 0.99);
      if (c.value != null) c.value = round(c.pFinal * c.odd - 1, 3);
      const orig = c.build;
      c.build = (type) => ({ ...orig(type), prob: round(c.pFinal, 3), confidence: confidence(c.pFinal), value: c.value, adjusted: round(f, 3) });
    }
  }
}

// ----------------------------- Sélection -----------------------------
function selectSafe(all) {
  const best = [];
  for (const { cands } of all) {
    const c = cands
      .filter((x) => SAFE_MARKETS.includes(x.key) && x.oddSource === 'Winamax' && x.odd >= CONFIG.minOdd && x.pFinal >= CONFIG.minProb)
      .sort((a, b) => b.pFinal - a.pFinal)[0];
    if (c) best.push(c);
  }
  return best.sort((a, b) => b.pFinal - a.pFinal);
}

function selectGrosse(all) {
  const list = [];
  for (const { cands } of all) {
    for (const c of cands) {
      if (!GROSSE_MARKETS.includes(c.key) || c.oddApprox) continue;
      if (c.odd < CONFIG.grosseMinOdd || c.odd > CONFIG.grosseMaxOdd || c.pFinal < CONFIG.grosseMinProb) continue;
      if (c.pFinal * c.odd < CONFIG.grosseMinValue) continue; // la cote doit payer au moins ce que vaut le pari
      list.push({ c, score: c.pFinal * c.odd });
    }
  }
  list.sort((a, b) => b.score - a.score || b.c.pFinal - a.c.pFinal);
  const out = [];
  for (const { c } of list) {
    if (out.some((x) => x.matchId === c.matchId)) continue; // 1 grosse cote par match
    out.push(c);
    if (out.length >= CONFIG.maxGrosse) break;
  }
  return out;
}

// Meilleur combiné (probabilité max) parmi `pool`, avec `sizes` sélections et une cote ≥ target
function bestCombo(pool, sizes, target, mustInclude = null, avoid = null, maxOdd = Infinity) {
  let best = null;
  const pick = (start, legs) => {
    if (sizes.includes(legs.length)) {
      const sig = legs.map((l) => l.key + l.matchId).sort().join('|');
      if ((!mustInclude || legs.includes(mustInclude)) && !(avoid && avoid.has(sig))) {
        const odd = legs.reduce((s, c) => s * c.odd, 1);
        const prob = legs.reduce((s, c) => s * c.pFinal, 1);
        if (odd >= target && odd <= maxOdd && (!best || prob > best.prob)) best = { legs, odd, prob };
      }
    }
    if (legs.length >= Math.max(...sizes)) return;
    for (let i = start; i < pool.length; i++) {
      if (legs.some((l) => l.matchId === pool[i].matchId)) continue; // 1 seule sélection par match
      pick(i + 1, [...legs, pool[i]]);
    }
  };
  pick(0, []);
  return best;
}

const COMBO_LEVELS = [
  { level: 'safe',   name: 'Combiné safe',   icon: '🛡️', minProb: 0.58, target: 2,   max: 12 }, // cote entre 2 et 3, jamais en dessous de 2
  { level: 'moyen',  name: 'Combiné moyen',  icon: '⚖️', minProb: 0.50, target: 3.5, max: 18 },
  { level: 'risque', name: 'Combiné risqué', icon: '🔥', minProb: 0.50, target: 7,   max: 22 },
];

function selectCombos(all, today, universe = 'europe') {
  // Toutes les sélections avec une vraie cote (Winamax ou moyenne FR)
  const cands = all.flatMap(({ cands }) => cands.filter((c) =>
    c.oddSource !== 'Estimée' && c.odd >= CONFIG.comboMinLegOdd && (SAFE_MARKETS.includes(c.key) || GROSSE_MARKETS.includes(c.key))));
  const seen = new Set();
  const usedMatches = new Set();
  const out = [];
  for (const L of COMBO_LEVELS) {
    // Jusqu'à 3 sélections par match (pour avoir des cotes variées), sur les 12 matchs les plus fiables
    const byMatch = {};
    // Chaque match ne sert que dans UN seul combiné : si une sélection perd, elle ne fait pas tomber les autres combinés
    for (const c of cands.filter((x) => x.pFinal >= L.minProb && !usedMatches.has(x.matchId) && (L.level !== 'safe' || x.oddSource === 'Winamax'))) (byMatch[c.matchId] = byMatch[c.matchId] || []).push(c);
    const pool = Object.values(byMatch)
      .map((list) => list.sort((a, b) => b.pFinal - a.pFinal).slice(0, 3))
      .sort((a, b) => b[0].pFinal - a[0].pFinal).slice(0, 12).flat();
    const r = L.level === 'safe'
      // Safe : cote entre 2 et 3 (minimum 2, sans exception), 2 à 4 matchs, les plus probables possible.
      // Chaque sélection doit être jugée solide par l'analyse (≥ 58 % après calibration) et avoir une vraie cote Winamax.
      ? bestCombo(pool, [2, 3, 4], 2, null, seen, 3)
      : bestCombo(pool, L.level === 'risque' ? [3, 4] : [3], L.target, null, seen) || bestCombo(pool, [2], L.target, null, seen) ||
        bestCombo(pool, [3], L.target * 0.8, null, seen) || bestCombo(pool, [2], L.target * 0.8, null, seen);
    if (!r) continue;
    const sig = r.legs.map((l) => l.key + l.matchId).sort().join('|');
    if (seen.has(sig)) continue;
    seen.add(sig);
    r.legs.forEach((l) => usedMatches.add(l.matchId));
    const legs = r.legs.map((c) => c.build('leg'));
    out.push({
      id: universe === 'europe' ? `combo-${today}-${L.level}` : `combo-${today}-${universe}-${L.level}`, type: 'combo', level: L.level, universe, name: L.name, icon: L.icon, date: today,
      kickoff: legs.map((l) => l.kickoff).sort()[0], legs,
      odd: round(r.odd, 2), oddOpen: round(r.odd, 2), prob: round(r.prob, 3), status: 'pending',
    });
  }
  return out;
}

// 🎰 Combiné ultra : cote ~100, un pari par match, la combinaison la plus probable possible
// (programmation dynamique : on maximise les chances pour une cote totale entre 100 et 150)
function selectUltra(part, today, universe) {
  const STEP = 0.02, LO = Math.log(100), HI = Math.log(150);
  const byMatch = part.map(({ cands }) => cands
    .filter((c) => c.oddSource !== 'Estimée' && c.odd >= 1.2 && c.odd <= 2.0 && c.pFinal >= 0.5)
    .sort((a, b) => b.pFinal - a.pFinal).slice(0, 4)).filter((l) => l.length);
  let states = new Map([[0, { lp: 0, lo: 0, legs: [] }]]);
  for (const options of byMatch) {
    const next = new Map(states);
    for (const [k, st] of states) {
      for (const c of options) {
        const lo = st.lo + Math.log(c.odd);
        if (lo > HI) continue;
        const nk = Math.round(lo / STEP);
        const lp = st.lp + Math.log(c.pFinal);
        const cur = next.get(nk);
        if (!cur || lp > cur.lp) next.set(nk, { lp, lo, legs: [...st.legs, c] });
      }
    }
    states = next;
  }
  let best = null;
  for (const st of states.values()) if (st.lo >= LO && (!best || st.lp > best.lp)) best = st;
  if (!best) return null;
  const legs = best.legs.map((c) => c.build('leg'));
  const odd = legs.reduce((s, l) => s * l.odd, 1), prob = best.legs.reduce((s, c) => s * c.pFinal, 1);
  return {
    id: universe === 'europe' ? `combo-${today}-ultra` : `combo-${today}-${universe}-ultra`, type: 'combo', level: 'ultra',
    name: 'Combiné ultra', icon: '🎰', universe, date: today, kickoff: legs.map((l) => l.kickoff).sort()[0], legs,
    odd: round(odd, 2), oddOpen: round(odd, 2), prob: round(prob, 4), status: 'pending',
  };
}

// Autres pronos (matchs sans pari safe) pour construire ses propres combinés
function selectOthers(all, usedMatchIds) {
  const out = [];
  for (const { match, cands } of all) {
    if (usedMatchIds.has(match.id)) continue;
    const c = cands
      .filter((x) => SAFE_MARKETS.includes(x.key) && x.oddSource !== 'Estimée' && x.odd >= 1.2 && x.pFinal >= 0.55)
      .sort((a, b) => b.pFinal - a.pFinal)[0];
    if (c) out.push(c);
  }
  return out.sort((a, b) => b.pFinal - a.pFinal).slice(0, 10).map((c) => c.build('option'));
}

// ----------------------------- Étapes -----------------------------
async function generatePicks(today) {
  const codes = Object.keys(COMPETITIONS).filter((c) => !COMPETITIONS[c].oddsOnly && !COMPETITIONS[c].night).join(',');
  const json = await fd(`/matches?competitions=${codes}&dateFrom=${today}&dateTo=${addDays(today, 1)}`);
  const matches = (json.matches || [])
    .filter((m) => parisDate(new Date(m.utcDate)) === today && ['SCHEDULED', 'TIMED'].includes(m.status))
    .sort((a, b) => (COMPETITIONS[a.competition.code]?.extra ? 1 : 0) - (COMPETITIONS[b.competition.code]?.extra ? 1 : 0))
    .slice(0, CONFIG.maxMatchesAnalysed);
  console.log(`${matches.length} match(s) aujourd'hui (${today}).`);

  const standings = {}, forms = {}, oddsByComp = {};
  const all = [];

  for (const m of matches) {
    const code = m.competition.code;
    try {
      if (!standings[code]) {
        try { standings[code] = parseStandings(await fd(`/competitions/${code}/standings`)); }
        catch (e) { console.log(`Classement ${code} indisponible : ${e.message}`); standings[code] = parseStandings(null); }
      }
      if (!(code in oddsByComp)) {
        const reserve = COMPETITIONS[code].extra ? daysLeftInMonth(today) * RESERVE_EXTRA : 0;
        oddsByComp[code] = await fetchOdds(COMPETITIONS[code].odds, ['h2h', 'totals'], reserve);
      }
      for (const t of [m.homeTeam, m.awayTeam]) {
        if (!forms[t.id]) forms[t.id] = computeForm(t.id, await fd(`/teams/${t.id}/matches?status=FINISHED`));
      }
      const h2h = computeH2H(await fd(`/matches/${m.id}/head2head?limit=6`), m.homeTeam.id, m.id);
      const odds = findOddsEvent(m.homeTeam, m.awayTeam, m.utcDate, oddsByComp[code]);
      const cands = analyseMatch(m, standings[code], forms[m.homeTeam.id], forms[m.awayTeam.id], h2h, odds);
      all.push({ match: m, cands });
      const top = cands.filter((c) => SAFE_MARKETS.includes(c.key)).sort((a, b) => b.pFinal - a.pFinal)[0];
      console.log(`  ${teamName(m.homeTeam)} - ${teamName(m.awayTeam)} → meilleur : ${top.label} (${Math.round(top.pFinal * 100)} %, cote ${top.odd} ${top.oddSource})`);
    } catch (e) {
      console.log(`  Erreur sur le match ${m.id} : ${e.message}`);
    }
  }

  // Coupes d'Europe analysées par les cotes
  for (const code of Object.keys(COMPETITIONS).filter((c) => COMPETITIONS[c].oddsOnly)) {
    try { all.push(...(await analyseOddsOnly(code, today))); } catch (e) { console.log(`${code} : ${e.message}`); }
  }

  // 🌙 NBA / NHL de la nuit
  for (const code of Object.keys(COMPETITIONS).filter((c) => COMPETITIONS[c].night && !COMPETITIONS[c].off)) {
    try { all.push(...(await analyseNight(code, today))); } catch (e) { console.log(`${code} : ${e.message}`); }
  }

  applyCalibration(all, CAL);
  const res = { version: 5, date: today, analysedMatches: all.length, safe: [], grosse: [], combos: [], others: [], counts: {} };
  for (const uni of UNIVERSES) addUniverse(res, all.filter(({ match }) => uniOf(match.competition.code) === uni), today, uni);
  return res;
}

// Deux paris sur le même match peuvent-ils gagner ensemble ? (on cherche au moins un score où les deux passent)
function canBothWin(a, b) {
  const big = [a, b].some((x) => (x.key === 'OV' || x.key === 'UN') && x.line > 20); // totaux NBA
  const [lo, hi] = big ? [60, 175] : [0, 15];
  for (let h = lo; h <= hi; h++) for (let w = lo; w <= hi; w++) {
    if (settle(a.key, h, w, a.line) && settle(b.key, h, w, b.line)) return true;
  }
  return false;
}
const compatibleWith = (chosen) => (c) => chosen.filter((x) => x.matchId === c.matchId).every((x) => canBothWin(c, x));
const keepCompatible = (part, chosen) => part.map(({ match, cands }) => ({ match, cands: cands.filter(compatibleWith(chosen)) }));

function addUniverse(res, part, today, uni) {
  // 1) Paris safe  2) combinés compatibles avec les safe  3) grosses cotes compatibles avec tout le reste
  const safeCands = selectSafe(part);
  const safeTop = safeCands.slice(0, CONFIG.maxSafe);
  const combos = selectCombos(keepCompatible(part, safeTop), today, uni);
  const legs = combos.flatMap((c) => c.legs.map((l) => ({ matchId: l.matchId, key: l.market, line: l.line })));
  const gs = selectGrosse(keepCompatible(part, [...safeTop, ...legs]));
  // Le combiné ultra peut reprendre des matchs des autres combinés, mais toujours avec des paris compatibles
  const ultra = uni !== 'nuit' ? null : selectUltra(keepCompatible(part, [...safeTop, ...legs, ...gs]), today, uni);
  if (ultra) combos.push(ultra);
  const used = new Set([...safeTop, ...gs].map((c) => c.matchId));
  res.safe.push(...safeTop.map((c) => c.build('safe')));
  res.grosse.push(...gs.map((c) => c.build('grosse')));
  res.combos.push(...combos);
  res.others.push(...selectOthers(part, used));
  res.counts = res.counts || {};
  res.counts[uni] = part.length;
  console.log(`→ [${uni}] ${part.length} match(s) : ${safeTop.length} safe, ${gs.length} grosse(s) cote(s)`);
}

// Mode "recombo" : recalcule les combinés à partir des pronos déjà publiés (0 crédit, aucun appel API)
async function recombo(pd, history, today) {
  const fresh = (await generatePicks(today)).combos;
  const started = (c) => c.legs.some((l) => new Date(l.kickoff) <= new Date());
  const keep = pd.combos.filter(started);
  pd.combos = [...keep, ...fresh.filter((c) => !keep.some((o) => o.id === c.id))];
  // Historique : on remplace les combinés du jour pas encore commencés par les nouveaux
  history.combos = history.combos.filter((c) => !(c.date === pd.date && c.status === 'pending' && !started(c)));
  for (const c of pd.combos) if (!history.combos.some((x) => x.id === c.id)) history.combos.push(JSON.parse(JSON.stringify(c)));
  console.log(`Combinés recalculés : ${fresh.map((c) => `${c.universe}/${c.level} @${c.odd} [${c.legs.map((l) => l.home.name).join(', ')}]`).join(' · ')}`);
}

// Mode "night" : génère seulement les paris NBA/NHL (sans toucher aux pronos Europe déjà publiés)
async function generateNightOnly(picksData, history, today) {
  const all = [];
  for (const code of Object.keys(COMPETITIONS).filter((c) => COMPETITIONS[c].night && !COMPETITIONS[c].off)) {
    try { all.push(...(await analyseNight(code, today))); } catch (e) { console.log(`${code} : ${e.message}`); }
  }
  applyCalibration(all, CAL);
  const pd = picksData || { version: 5, date: today, analysedMatches: 0, safe: [], grosse: [], combos: [], others: [], counts: {} };
  if (!pd.counts) pd.counts = { europe: pd.analysedMatches || 0 };
  const notNight = (p) => uniOf(p.competition) !== 'nuit';
  pd.safe = pd.safe.filter(notNight); pd.grosse = pd.grosse.filter(notNight); pd.others = pd.others.filter(notNight);
  pd.combos = pd.combos.filter((c) => (c.universe || uniOf(c.legs[0] && c.legs[0].competition)) !== 'nuit');
  addUniverse(pd, all, today, 'nuit');
  pd.version = 5;
  // On remplace les pronos de nuit pas encore commencés (nouvelle analyse avec les cotes actuelles)
  const isNightPending = (x) => x.status === 'pending' && new Date(x.kickoff) > new Date() && uniOf(x.competition || (x.legs && x.legs[0].competition)) === 'nuit';
  history.picks = history.picks.filter((x) => !isNightPending(x));
  history.combos = history.combos.filter((c) => !(c.status === 'pending' && (c.universe === 'nuit') && c.legs.every((l) => new Date(l.kickoff) > new Date())));
  for (const p of [...pd.safe, ...pd.grosse].filter((x) => !notNight(x))) {
    if (!history.picks.some((h) => h.id === p.id && h.type === p.type)) history.picks.push({ ...p });
  }
  for (const c of pd.combos.filter((x) => x.universe === 'nuit')) {
    if (!history.combos.some((x) => x.id === c.id)) history.combos.push(JSON.parse(JSON.stringify(c)));
  }
  return pd;
}

// Rafraîchit les cotes NBA/NHL (victoire prolongation incluse, plus/moins sur la même ligne)
async function refreshNightOdds(items, today) {
  if (!items.length) return false;
  const reserve = daysLeftInMonth(today) * RESERVE_PER_DAY;
  let changed = false;
  for (const code of [...new Set(items.map((p) => p.competition))]) {
    const events = await fetchOdds(COMPETITIONS[code].odds, ['h2h', 'totals'], reserve);
    if (!events) continue;
    for (const p of items.filter((x) => x.competition === code)) {
      const odds = findOddsEvent(p.home, p.away, p.kickoff, events);
      if (!odds) continue;
      const pick = (src) => src && (p.market === 'H' ? (vainqueur(src) || {}).home : p.market === 'A' ? (vainqueur(src) || {}).away
        : p.market === 'OV' ? src.over[String(p.line)] : p.market === 'UN' ? src.under[String(p.line)] : null);
      const v = pick(odds.main) || pick(odds.all);
      if (!v) continue;
      p.odd = round(v, 2);
      p.oddSource = pick(odds.main) ? 'Winamax' : 'Moyenne FR';
      p.oddUpdatedAt = new Date().toISOString();
      changed = true;
    }
  }
  return changed;
}

// Rafraîchit les cotes des pronos du jour (matchs pas encore commencés)
async function refreshOdds(picksData, today) {
  const all = [...picksData.safe, ...picksData.grosse, ...picksData.others, ...picksData.combos.flatMap((c) => c.legs)]
    .filter((p) => new Date(p.kickoff) > new Date());
  const changedNight = await refreshNightOdds(all.filter((p) => p.sport), today);
  const items = all.filter((p) => !p.sport && MARKETS[p.market] && MARKETS[p.market].api);
  if (!items.length) {
    for (const c of picksData.combos) c.odd = round(c.legs.reduce((s, l) => s * l.odd, 1), 2);
    if (changedNight) picksData.oddsUpdatedAt = new Date().toISOString();
    console.log('Aucune cote foot à rafraîchir.'); return changedNight;
  }

  const byComp = {};
  for (const p of items) {
    byComp[p.competition] = byComp[p.competition] || new Set();
    byComp[p.competition].add(MARKETS[p.market].api);
  }
  const reserve = daysLeftInMonth(today) * RESERVE_PER_DAY;
  let changed = false;
  for (const code of Object.keys(byComp)) {
    const events = await fetchOdds(await sportKey(code), [...byComp[code]], reserve);
    if (!events) continue;
    for (const p of items.filter((x) => x.competition === code)) {
      const odds = findOddsEvent(p.home, p.away, p.kickoff, events);
      if (!odds) continue;
      const m = MARKETS[p.market];
      const v = (odds.main && m.get(odds.main)) || (odds.all && m.get(odds.all));
      if (!v) continue;
      p.odd = round(v, 2);
      p.oddSource = odds.main && m.get(odds.main) ? 'Winamax' : 'Moyenne FR';
      p.oddUpdatedAt = new Date().toISOString();
      changed = true;
    }
  }
  for (const c of picksData.combos) c.odd = round(c.legs.reduce((s, l) => s * l.odd, 1), 2);
  if (changed || changedNight) picksData.oddsUpdatedAt = new Date().toISOString();
  return changed || changedNight;
}

function settle(market, h, a, line) {
  switch (market) {
    case 'H': return h > a;
    case 'A': return a > h;
    case 'OV': return h + a > line;
    case 'UN': return h + a < line;
    case '1': return h > a;
    case 'X': return h === a;
    case '2': return a > h;
    case '1X': return h >= a;
    case 'X2': return a >= h;
    case 'O15': return h + a >= 2;
    case 'O25': return h + a >= 3;
    case 'U35': return h + a <= 3;
    case 'BTTS': return h > 0 && a > 0;
    default: return false;
  }
}

async function resolveOne(p, cache) {
  if (p.status !== 'pending') return;
  if (p.sport) {
    const games = await nightResult(p, cache);
    const g = games.find((x) => nameSim({ name: x.home }, p.home.name) >= 0.5 && nameSim({ name: x.away }, p.away.name) >= 0.5);
    if (!g || !g.done || isNaN(g.hs)) return;
    p.score = `${g.hs}-${g.as}`;
    p.status = settle(p.market, g.hs, g.as, p.line) ? 'won' : 'lost';
    return;
  }
  if (String(p.matchId).startsWith('oa_')) {
    const sport = await sportKey(p.competition);
    if (!cache['sc_' + sport]) cache['sc_' + sport] = await fetchScores(sport);
    const ev = cache['sc_' + sport].find((e) => `oa_${e.id}` === p.matchId);
    if (!ev || !ev.completed || !ev.scores) return;
    const sc = (n) => Number((ev.scores.find((x) => x.name === n) || {}).score);
    const h = sc(ev.home_team), a = sc(ev.away_team);
    if (isNaN(h) || isNaN(a)) return;
    p.score = `${h}-${a}`;
    p.status = settle(p.market, h, a, p.line) ? 'won' : 'lost';
    return;
  }
  if (!cache[p.matchId]) { const j = await fd(`/matches/${p.matchId}`); cache[p.matchId] = j.match || j; }
  const m = cache[p.matchId];
  if (m.status === 'FINISHED') {
    const s = (m.score && (m.score.regularTime || m.score.fullTime)) || {};
    if (s.home == null) return;
    p.score = `${s.home}-${s.away}`;
    p.status = settle(p.market, s.home, s.away, p.line) ? 'won' : 'lost';
  } else if (['POSTPONED', 'CANCELLED', 'SUSPENDED', 'AWARDED'].includes(m.status)) {
    p.status = 'void';
  }
}

async function resolvePending(history, today) {
  const cache = {};
  const now = Date.now();
  const due = (p) => p.status === 'pending' && new Date(p.kickoff).getTime() + (p.sport ? 200 : 105) * 60e3 < now;
  for (const p of history.picks.filter(due)) {
    try { await resolveOne(p, cache); if (p.status !== 'pending') console.log(`${p.home.name} - ${p.away.name} ${p.score || ''} → ${p.status}`); }
    catch (e) { console.log(`Impossible de vérifier ${p.id} : ${e.message}`); }
  }
  for (const c of history.combos.filter((x) => x.status === 'pending')) {
    for (const l of c.legs.filter(due)) {
      try { await resolveOne(l, cache); } catch (e) { console.log(`Combiné ${c.id} : ${e.message}`); }
    }
    const legs = c.legs.filter((l) => l.status !== 'void');
    if (legs.some((l) => l.status === 'lost')) c.status = 'lost';
    else if (legs.every((l) => l.status === 'won')) {
      c.status = legs.length ? 'won' : 'void';
      c.odd = round(legs.reduce((s, l) => s * l.odd, 1), 2); // une sélection annulée compte à 1,00
    }
  }
}

function computeStats(items) {
  const settled = items.filter((p) => p.status === 'won' || p.status === 'lost');
  const won = settled.filter((p) => p.status === 'won').length;
  const profit = settled.reduce((s, p) => s + (p.status === 'won' ? p.odd - 1 : -1), 0);
  return {
    total: settled.length, won, lost: settled.length - won,
    rate: settled.length ? round(won / settled.length, 3) : null,
    profit: round(profit, 2),
    roi: settled.length ? round(profit / settled.length, 3) : null,
  };
}

// Recopie les infos à jour (cotes, statut, score) dans le fichier du jour et l'historique
function syncInto(target, source) {
  for (const k of ['odd', 'oddSource', 'oddUpdatedAt', 'status', 'score']) if (source[k] !== undefined) target[k] = source[k];
}

// ----------------------------- Notification Telegram -----------------------------
async function notifyTelegram(d) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return;
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '/').split('/');
  const url = owner ? `https://${owner.toLowerCase()}.github.io/${repo}/` : '';
  const f = (o) => o.toFixed(2).replace('.', ',');
  const day = new Date(d.date + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const lines = [`⚽ Pronos du ${day}`, ''];
  const eu = (p) => uniOf(p.competition) === 'europe';
  const safe = d.safe.filter(eu), grosse = d.grosse.filter(eu), combos = d.combos.filter((c) => (c.universe || 'europe') === 'europe');
  lines.push('🏆 Grandes compétitions européennes', '');
  if (safe.length) {
    lines.push(`🛡️ ${safe.length} prono(s) safe :`);
    for (const p of safe) lines.push(`• ${p.home.name} – ${p.away.name} : ${p.label} @${f(p.odd)}`);
  } else lines.push('🛡️ Aucun pari safe aujourd\'hui.');
  if (grosse.length) {
    lines.push('', `💥 ${grosse.length} grosse(s) cote(s) :`);
    for (const p of grosse) lines.push(`• ${p.home.name} – ${p.away.name} : ${p.label} @${f(p.odd)}`);
  }
  if (combos.length) lines.push('', '🔗 Combinés : ' + combos.map((c) => `${c.name.replace('Combiné ', '')} @${f(c.odd)}`).join(' · '));
  const nt = (p) => uniOf(p.competition) === 'nuit';
  const ns = d.safe.filter(nt), ng = d.grosse.filter(nt);
  if (ns.length || ng.length) {
    lines.push('', '🌙 Paris de la nuit (NBA · NHL)');
    for (const p of ns) lines.push(`🛡️ ${p.home.name} – ${p.away.name} : ${p.label} @${f(p.odd)}`);
    for (const p of ng) lines.push(`💥 ${p.home.name} – ${p.away.name} : ${p.label} @${f(p.odd)}`);
  }
  if (url) lines.push('', `👉 ${url}`);
  lines.push('', '18+ · Jouer comporte des risques · 09 74 75 13 13');
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: lines.join('\n'), disable_web_page_preview: true }),
    });
    console.log(res.ok ? 'Notification Telegram envoyée ✔' : `Telegram : erreur ${res.status} ${(await res.text()).slice(0, 150)}`);
  } catch (e) { console.log('Telegram indisponible :', e.message); }
}

let CAL = {};
async function main() {
  const today = parisDate();
  console.log(`=== Mise à jour du ${today} (mode ${MODE}) ===`);
  const history = readJSON(HISTORY_FILE, {});
  history.picks = (history.picks || []).map((p) => ({ type: 'safe', ...p }));
  history.combos = history.combos || [];
  CAL = buildCalibration(history);
  meta.calibration = Object.values(CAL).filter((g) => g.factor !== 1).map((g) => ({
    kind: g.kind, name: g.kind === 'competition' ? ((COMPETITIONS[g.name] || {}).name || g.name) : g.name,
    n: g.n, rate: round(g.rate, 3), expected: round(g.expectedRate, 3), factor: g.factor,
  }));
  if (meta.calibration.length) console.log('Auto-ajustement :', JSON.stringify(meta.calibration));

  let picksData = readJSON(PICKS_FILE, null);
  if (picksData && (picksData.version || 0) < 3) picksData = null; // très ancien format → on régénère
  if (picksData && !Array.isArray(picksData.grosse)) picksData.grosse = picksData.grosse ? [picksData.grosse] : [];
  if (picksData) { picksData.combos = picksData.combos || []; picksData.others = picksData.others || []; }

  if (MODE === 'candidates') {
    // Exporte tous les paris analysés des coupes d'Europe du jour (pour composer des combinés à la main)
    const out = [];
    for (const code of Object.keys(COMPETITIONS).filter((c) => COMPETITIONS[c].oddsOnly)) {
      for (const { cands } of await analyseOddsOnly(code, today)) {
        for (const c of cands) { const b = c.build('option'); out.push({ ...b, prob: round(c.pFinal, 3) }); }
      }
    }
    writeJSON(path.join(DATA_DIR, 'candidates.json'), { date: today, items: out });
    console.log(`${out.length} paris exportés dans data/candidates.json`);
  } else if (MODE === 'recombo') {
    if (picksData && picksData.date === today) await recombo(picksData, history, today);
  } else if (MODE === 'night') {
    picksData = await generateNightOnly(picksData, history, today);
  } else if (MODE === 'odds') {
    if (picksData && picksData.date === today && await refreshOdds(picksData, today)) {
      for (const p of [...picksData.safe, ...picksData.grosse]) {
        const h = history.picks.find((x) => x.id === p.id && x.type === p.type);
        if (h) syncInto(h, p);
      }
      for (const c of picksData.combos) {
        const hc = history.combos.find((x) => x.id === c.id);
        if (hc) { hc.odd = c.odd; hc.legs = c.legs.map((l) => ({ ...l })); }
      }
    }
  } else {
    await resolvePending(history, today);
    if (MODE !== 'resolve' && (!picksData || picksData.date !== today)) {
      picksData = await generatePicks(today);
      await notifyTelegram(picksData);
      for (const p of [...picksData.safe, ...picksData.grosse]) {
        if (!history.picks.some((h) => h.id === p.id && h.type === p.type)) history.picks.push({ ...p });
      }
      for (const c of picksData.combos) {
        if (!history.combos.some((x) => x.id === c.id)) history.combos.push(JSON.parse(JSON.stringify(c)));
      }
    }
    if (picksData) {
      for (const p of [...picksData.safe, ...picksData.grosse]) {
        const h = history.picks.find((x) => x.id === p.id && x.type === p.type);
        if (h) syncInto(p, h);
      }
      for (const c of picksData.combos) {
        const hc = history.combos.find((x) => x.id === c.id);
        if (hc) { c.status = hc.status; c.odd = hc.odd; c.legs = hc.legs.map((l) => ({ ...l })); }
      }
      // résultats des "autres pronos" (affichage seulement, pas dans les stats)
      const legs = history.combos.flatMap((c) => c.legs).concat(history.picks);
      for (const o of picksData.others) {
        const same = legs.find((x) => x.matchId === o.matchId && x.score);
        if (same) { o.score = same.score; const [h, a] = same.score.split('-').map(Number); o.status = settle(o.market, h, a, o.line) ? 'won' : 'lost'; }
      }
    }
  }

  if (picksData) { picksData.updatedAt = new Date().toISOString(); writeJSON(PICKS_FILE, picksData); }
  history.stats = {
    safe: computeStats(history.picks.filter((p) => p.type === 'safe')),
    grosse: computeStats(history.picks.filter((p) => p.type === 'grosse')),
    combo: computeStats(history.combos),
  };
  const s = history.stats;
  history.stats.all = { profit: round(s.safe.profit + s.grosse.profit + s.combo.profit, 2) };
  history.updatedAt = new Date().toISOString();
  writeJSON(HISTORY_FILE, history);
  writeJSON(META_FILE, meta);
  console.log('Terminé ✔', JSON.stringify(history.stats));
}

if (require.main === module) {
  main().catch((e) => { console.error('ERREUR :', e.message); process.exit(1); });
}

module.exports = { main, poissonProbs, nameSim, settle, computeStats, bestCombo, daysLeftInMonth };
