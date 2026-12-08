/*
 * Pronos du Jour — script de mise à jour quotidienne
 * --------------------------------------------------
 * 1. Vérifie les pronos d'hier (gagné / perdu) et met à jour l'historique
 * 2. Récupère les matchs du jour (L1, PL, Liga, Serie A, Bundesliga, LDC)
 * 3. Analyse chaque match : forme récente, classement, face-à-face, domicile/extérieur
 * 4. Garde au maximum 5 pronos, les plus probables
 *
 * Lancé automatiquement par GitHub Actions (voir .github/workflows/update.yml).
 * Aucune dépendance à installer : Node 20 suffit.
 */
'use strict';
const fs = require('fs');
const path = require('path');

// ======================= RÉGLAGES (tu peux modifier) =======================
const CONFIG = {
  maxPicks: 5,            // nombre max de pronos par jour
  minProb: 0.62,          // probabilité minimum pour qu'un prono soit retenu (62 %)
  minOdd: 1.25,           // cote minimum (en dessous, ça ne vaut pas le coup)
  maxMatchesAnalysed: 30, // sécurité pour ne pas dépasser les limites de l'API
};

const COMPETITIONS = {
  FL1: { name: 'Ligue 1', odds: 'soccer_france_ligue_one' },
  PL:  { name: 'Premier League', odds: 'soccer_epl' },
  PD:  { name: 'Liga', odds: 'soccer_spain_la_liga' },
  SA:  { name: 'Serie A', odds: 'soccer_italy_serie_a' },
  BL1: { name: 'Bundesliga', odds: 'soccer_germany_bundesliga' },
  CL:  { name: 'Ligue des champions', odds: 'soccer_uefa_champs_league' },
};
// ==========================================================================

const FD_KEY = process.env.FOOTBALL_DATA_KEY || '';
const ODDS_KEY = process.env.ODDS_API_KEY || '';
const MODE = process.env.MODE || 'full'; // 'full' = tout, 'resolve' = seulement vérifier les résultats
const DATA_DIR = path.join(__dirname, '..', 'data');
const PICKS_FILE = path.join(DATA_DIR, 'picks.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');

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
    const res = await fetch('https://api.football-data.org/v4' + endpoint, {
      headers: { 'X-Auth-Token': FD_KEY },
    });
    if (res.status === 429) { console.log('Limite API atteinte, pause de 61 s…'); await sleep(61000); continue; }
    if (!res.ok) throw new Error(`football-data ${res.status} sur ${endpoint} : ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
  throw new Error('football-data : trop de tentatives sur ' + endpoint);
}

// ------------------ API The Odds API (cotes, optionnel) ------------------
async function fetchOdds(sportKey) {
  if (!ODDS_KEY) return [];
  const url = `https://api.the-odds-api.com/v4/sports/${sportKey}/odds?regions=eu&markets=h2h,totals&oddsFormat=decimal&dateFormat=iso&apiKey=${ODDS_KEY}`;
  try {
    const res = await fetch(url);
    if (!res.ok) { console.log(`Odds API ${res.status} pour ${sportKey}`); return []; }
    console.log(`Cotes ${sportKey} OK — crédits restants : ${res.headers.get('x-requests-remaining')}`);
    return await res.json();
  } catch (e) {
    console.log('Odds API indisponible :', e.message);
    return [];
  }
}

function median(arr) {
  if (!arr || !arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function summarizeOdds(ev) {
  const acc = { home: [], draw: [], away: [], over: {}, under: {} };
  for (const b of ev.bookmakers || []) {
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
          if (!side) continue;
          (acc[side][o.point] = acc[side][o.point] || []).push(o.price);
        }
      }
    }
  }
  const out = { home: median(acc.home), draw: median(acc.draw), away: median(acc.away), over: {}, under: {} };
  for (const k in acc.over) out.over[k] = median(acc.over[k]);
  for (const k in acc.under) out.under[k] = median(acc.under[k]);
  return out;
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
  for (const v of [team.name, team.shortName].filter(Boolean)) {
    const a = tokens(v);
    if (!a.length || !b.length) continue;
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    const hit = s.filter((t) => l.some((u) => u.startsWith(t) || t.startsWith(u))).length;
    best = Math.max(best, hit / s.length);
  }
  return best;
}
function findOddsEvent(match, events) {
  let best = null, bestScore = 0;
  for (const ev of events) {
    if (Math.abs(new Date(ev.commence_time) - new Date(match.utcDate)) > 3 * 3600e3) continue;
    const h = nameSim(match.homeTeam, ev.home_team), a = nameSim(match.awayTeam, ev.away_team);
    if (h >= 0.5 && a >= 0.5 && h + a > bestScore) { best = ev; bestScore = h + a; }
  }
  return best ? summarizeOdds(best) : null;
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
    byTeam,
    size: tables.TOTAL.length,
    leagueAvg,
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

// Ratio attaque/défense lissé (peu de matchs = on reste proche de la moyenne)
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

// Loi de Poisson : probabilité de chaque score possible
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

// Construit les paris possibles avec leur probabilité et leur cote
function buildCandidates(match, probs, odds) {
  const H = teamName(match.homeTeam), A = teamName(match.awayTeam);
  const book = {};
  if (odds && odds.home && odds.draw && odds.away) {
    const s = 1 / odds.home + 1 / odds.draw + 1 / odds.away;
    book.H = 1 / odds.home / s; book.D = 1 / odds.draw / s; book.A = 1 / odds.away / s;
  }
  const totals = (pt) => {
    const o = odds && odds.over[pt], u = odds && odds.under[pt];
    if (!o || !u) return {};
    const s = 1 / o + 1 / u;
    return { o, u, pO: 1 / o / s, pU: 1 / u / s };
  };
  const t15 = totals('1.5'), t25 = totals('2.5'), t35 = totals('3.5');
  const dc = (a, b) => (a && b ? 1 / (1 / a + 1 / b) : null);

  const list = [
    { key: '1', label: `Victoire ${H}`, p: probs.pH, odd: odds && odds.home, real: true, pb: book.H },
    { key: '2', label: `Victoire ${A}`, p: probs.pA, odd: odds && odds.away, real: true, pb: book.A },
    { key: '1X', label: `${H} ou nul`, p: probs.pH + probs.pD, odd: dc(odds && odds.home, odds && odds.draw), real: false, pb: book.H != null ? book.H + book.D : undefined },
    { key: 'X2', label: `Nul ou ${A}`, p: probs.pA + probs.pD, odd: dc(odds && odds.away, odds && odds.draw), real: false, pb: book.A != null ? book.A + book.D : undefined },
    { key: 'O15', label: 'Plus de 1,5 but', p: probs.o15, odd: t15.o, real: true, pb: t15.pO },
    { key: 'O25', label: 'Plus de 2,5 buts', p: probs.o25, odd: t25.o, real: true, pb: t25.pO },
    { key: 'U35', label: 'Moins de 3,5 buts', p: probs.u35, odd: t35.u, real: true, pb: t35.pU },
    { key: 'BTTS', label: 'Les deux équipes marquent', p: probs.btts, odd: null, real: false },
  ];

  return list.map((c) => {
    let pFinal, odd = c.odd, real = !!(c.odd && c.real);
    if (c.pb != null) pFinal = 0.5 * c.p + 0.5 * c.pb;   // on mélange notre modèle et l'avis des bookmakers
    else pFinal = c.p * 0.96;                            // sans bookmaker : petite prudence
    if (!odd) { odd = 0.95 / c.p; real = false; }        // cote estimée (marge bookmaker ~5 %)
    return { ...c, pFinal, odd: round(odd, 2), real };
  });
}

function confidence(p) {
  if (p >= 0.78) return 5;
  if (p >= 0.73) return 4;
  if (p >= 0.68) return 3;
  if (p >= 0.64) return 2;
  return 1;
}

function writeAnalysis(match, c, ctx) {
  const H = teamName(match.homeTeam), A = teamName(match.awayTeam);
  const { formH, formA, stH, stA, h2h, lh, la } = ctx;
  const rk = (s) => (s && s.TOTAL ? ` (${s.TOTAL.pos === 1 ? '1er' : s.TOTAL.pos + 'e'})` : '');
  const form = (f) => (f.n ? `${f.wins} victoire${f.wins > 1 ? 's' : ''} sur ses ${f.n} derniers matchs` : 'forme récente inconnue');
  const rec = (s) => (s ? `${s.won}V-${s.draw}N-${s.lost}D` : null);
  const h2hTxt = (who, wins) => (h2h.n ? `${who} a gagné ${wins} des ${h2h.n} derniers face-à-face` : 'pas de face-à-face récent');

  switch (c.key) {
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
    default: // O15, O25
      return [
        `${H} marque ${fr1(formH.gfAvg)} et ${A} ${fr1(formA.gfAvg)} but(s) par match sur leurs 5 derniers.`,
        `Total attendu ≈ ${fr1(lh + la)} buts${h2h.n ? ` ; ${h2h.over25}/${h2h.n} face-à-face à 3 buts ou plus` : ''}.`,
      ];
  }
}

// Analyse un match et renvoie le meilleur pari possible (ou null)
function analyseMatch(match, st, formH, formA, h2h, odds) {
  const { lh, la } = expectedGoals(match.homeTeam.id, match.awayTeam.id, st, formH, formA, h2h);
  const probs = poissonProbs(lh, la);
  const cands = buildCandidates(match, probs, odds)
    .filter((c) => c.odd >= CONFIG.minOdd && c.pFinal >= CONFIG.minProb)
    .sort((a, b) => b.pFinal - a.pFinal);
  if (!cands.length) return null;
  const c = cands[0];
  const code = match.competition.code;
  return {
    id: `${match.id}-${c.key}`,
    matchId: match.id,
    date: parisDate(new Date(match.utcDate)),
    kickoff: match.utcDate,
    competition: code,
    competitionName: (COMPETITIONS[code] || {}).name || match.competition.name,
    home: { name: teamName(match.homeTeam), crest: match.homeTeam.crest || null },
    away: { name: teamName(match.awayTeam), crest: match.awayTeam.crest || null },
    market: c.key,
    label: c.label,
    odd: c.odd,
    oddReal: c.real,
    prob: round(c.pFinal, 3),
    confidence: confidence(c.pFinal),
    analysis: writeAnalysis(match, c, {
      formH, formA, h2h, lh, la,
      stH: st.byTeam[match.homeTeam.id], stA: st.byTeam[match.awayTeam.id],
    }),
    status: 'pending',
  };
}

// ----------------------------- Étapes -----------------------------
async function generatePicks(today) {
  const codes = Object.keys(COMPETITIONS).join(',');
  const json = await fd(`/matches?competitions=${codes}&dateFrom=${today}&dateTo=${addDays(today, 1)}`);
  const matches = (json.matches || [])
    .filter((m) => parisDate(new Date(m.utcDate)) === today && ['SCHEDULED', 'TIMED'].includes(m.status))
    .slice(0, CONFIG.maxMatchesAnalysed);
  console.log(`${matches.length} match(s) aujourd'hui (${today}).`);

  const standings = {}, forms = {}, oddsByComp = {};
  const results = [];

  for (const m of matches) {
    const code = m.competition.code;
    try {
      if (!standings[code]) {
        try { standings[code] = parseStandings(await fd(`/competitions/${code}/standings`)); }
        catch (e) { console.log(`Classement ${code} indisponible : ${e.message}`); standings[code] = parseStandings(null); }
      }
      if (!oddsByComp[code]) oddsByComp[code] = await fetchOdds(COMPETITIONS[code].odds);
      for (const t of [m.homeTeam, m.awayTeam]) {
        if (!forms[t.id]) forms[t.id] = computeForm(t.id, await fd(`/teams/${t.id}/matches?status=FINISHED`));
      }
      const h2h = computeH2H(await fd(`/matches/${m.id}/head2head?limit=6`), m.homeTeam.id, m.id);
      const odds = findOddsEvent(m, oddsByComp[code]);
      const pick = analyseMatch(m, standings[code], forms[m.homeTeam.id], forms[m.awayTeam.id], h2h, odds);
      console.log(`  ${teamName(m.homeTeam)} - ${teamName(m.awayTeam)} → ${pick ? `${pick.label} (${Math.round(pick.prob * 100)} %, cote ${pick.odd})` : "rien d'assez sûr"}`);
      if (pick) results.push(pick);
    } catch (e) {
      console.log(`  Erreur sur le match ${m.id} : ${e.message}`);
    }
  }

  results.sort((a, b) => b.prob - a.prob);
  return {
    date: today,
    analysedMatches: matches.length,
    picks: results.slice(0, CONFIG.maxPicks),
  };
}

function settle(market, h, a) {
  switch (market) {
    case '1': return h > a;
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

async function resolvePending(history, today) {
  const pending = history.picks.filter((p) => p.status === 'pending' && p.date <= today);
  const cache = {};
  for (const p of pending) {
    try {
      if (!cache[p.matchId]) { const j = await fd(`/matches/${p.matchId}`); cache[p.matchId] = j.match || j; }
      const m = cache[p.matchId];
      if (m.status === 'FINISHED') {
        const s = (m.score && (m.score.regularTime || m.score.fullTime)) || {};
        if (s.home == null) continue;
        p.score = `${s.home}-${s.away}`;
        p.status = settle(p.market, s.home, s.away) ? 'won' : 'lost';
        console.log(`Résultat ${p.home.name} - ${p.away.name} ${p.score} → ${p.status === 'won' ? 'GAGNÉ' : 'perdu'}`);
      } else if (['POSTPONED', 'CANCELLED', 'SUSPENDED', 'AWARDED'].includes(m.status)) {
        p.status = 'void';
      }
    } catch (e) {
      console.log(`Impossible de vérifier ${p.id} : ${e.message}`);
    }
  }
}

function computeStats(picks) {
  const settled = picks.filter((p) => p.status === 'won' || p.status === 'lost');
  const won = settled.filter((p) => p.status === 'won').length;
  const profit = settled.reduce((s, p) => s + (p.status === 'won' ? p.odd - 1 : -1), 0);
  let streak = 0;
  const sorted = [...settled].sort((a, b) => (a.kickoff < b.kickoff ? 1 : -1));
  for (const p of sorted) { if (p.status === 'won') streak++; else break; }
  return {
    total: settled.length,
    won,
    lost: settled.length - won,
    rate: settled.length ? round(won / settled.length, 3) : null,
    profit: round(profit, 2),
    roi: settled.length ? round(profit / settled.length, 3) : null,
    streak,
  };
}

async function main() {
  const today = parisDate();
  console.log(`=== Mise à jour du ${today} (mode ${MODE}) ===`);
  const history = readJSON(HISTORY_FILE, { picks: [] });
  history.picks = history.picks || [];

  await resolvePending(history, today);

  let picksData = readJSON(PICKS_FILE, null);
  if (MODE !== 'resolve' && (!picksData || picksData.date !== today)) {
    picksData = await generatePicks(today);
    for (const p of picksData.picks) if (!history.picks.some((h) => h.id === p.id)) history.picks.push({ ...p });
  }
  if (picksData && picksData.picks) {
    for (const p of picksData.picks) {
      const h = history.picks.find((x) => x.id === p.id);
      if (h) { p.status = h.status; p.score = h.score; }
    }
    picksData.updatedAt = new Date().toISOString();
    writeJSON(PICKS_FILE, picksData);
  }

  history.stats = computeStats(history.picks);
  history.updatedAt = new Date().toISOString();
  writeJSON(HISTORY_FILE, history);
  console.log('Terminé ✔', history.stats);
}

if (require.main === module) {
  main().catch((e) => { console.error('ERREUR :', e.message); process.exit(1); });
}

module.exports = { main, parseStandings, computeForm, computeH2H, analyseMatch, poissonProbs, nameSim, settle, computeStats, findOddsEvent };
