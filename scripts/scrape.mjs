// Récupère la garde du jour à Agadir sur trois sources, les recoupe par vote majoritaire et met à
// jour public/garde.json.
//
// Règle de sécurité : au moins deux sources doivent afficher la date du jour, sinon rien n'est
// écrit. Parmi les sources qui confirment la date, une pharmacie n'est retenue que si au moins
// deux d'entre elles la citent (ou toutes, s'il n'y en a que deux de disponibles ce jour-là) :
// cela évite qu'une seule source en panne ou incomplète bloque toute la publication, tout en
// gardant une vraie vérification croisée.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import * as cheerio from 'cheerio';

export const SOURCES = {
  tc: 'https://www.telecontact.ma/pharmacie-de-garde-zone-jour/agadir/1/autre.html',
  ag: 'https://www.annuaire-gratuit.ma/pharmacie-garde-agadir.html',
  lm: 'https://lematin.ma/pharmacie-garde/agadir/jour/agadir',
};
const FUSEAU = 'Africa/Casablanca';
const SORTIE = new URL('../public/garde.json', import.meta.url);
const MOIS = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12 };

const sansAccents = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
// Certaines sources (ex. lematin.ma) écrivent des noms avec des lettres cyrilliques ou grecques
// qui ressemblent aux lettres latines (« AL OUMАНАТЕ »). Sans correction, la même pharmacie n'est
// pas reconnue d'une source à l'autre et elle est écartée à tort.
const SOSIES = {
  'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'У': 'Y', 'Х': 'X',
  'а': 'a', 'в': 'b', 'е': 'e', 'к': 'k', 'м': 'm', 'н': 'h', 'о': 'o', 'р': 'p', 'с': 'c', 'т': 't', 'у': 'y', 'х': 'x',
  'І': 'I', 'і': 'i', 'Ј': 'J', 'ј': 'j', 'Ѕ': 'S', 'ѕ': 's', 'Ү': 'Y', 'ү': 'y',
  'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T', 'Υ': 'Y', 'Χ': 'X',
  'ο': 'o', 'ν': 'v', 'ι': 'i', 'κ': 'k', 'τ': 't', 'υ': 'u', 'ρ': 'p', 'α': 'a',
};
export const latin = (s) => String(s || '').replace(/[\u0370-\u03ff\u0400-\u04ff]/g, (c) => SOSIES[c] || c);
const propre = (s) => latin(s).replace(/\s+/g, ' ').trim().replace(/\s+,/g, ',');
// Clé de comparaison : sans accents, sans le mot « pharmacie » ni un « de / du / des / d' » qui le suit
// (« Pharmacie de Talborjt » = « Pharmacie Talborjt »), seulement lettres et chiffres.
export const cle = (nom) => sansAccents(latin(nom)).toLowerCase()
  .replace(/\bpharmacie\b/g, ' ').trim()
  .replace(/^(de|du|des)\s+|^d['’]\s*/, '')
  .replace(/[^a-z0-9]/g, '');
// Clé « souple », utilisée seulement pour le vote entre sources (l'id publié reste cle(nom)).
// Les sites n'écrivent pas tous le même nom de la même façon : « Agharass » / « AGHARAS »,
// « Agadir Oufella » / « AGADIR OUFFELA », « Bachouch » / « BACHOUCHE », « les Amicales » /
// « Des Amicales », « ElHassania » / « Al Hassania ». Sans ce rapprochement, une pharmacie
// confirmée par deux sites était écartée comme si chacun l'avait seul.
export const cleSouple = (nom) => {
  let k = sansAccents(latin(nom)).toLowerCase()
    .replace(/\bpharmacie\b/g, ' ').trim()
    .replace(/^(de|du|des)\s+|^d['’]\s*/, '')
    .replace(/^(les|le|la)\s+|^l['’]\s*/, '')
    .replace(/\b(al|el)[\s-]*/g, 'el') // « Al Houda », « AlHouda », « El Houda » -> elhouda
    .replace(/[^a-z0-9]/g, '')
    .replace(/([a-z])\1+/g, '$1'); // lettres doublées : ss -> s, ff -> f, ll -> l
  if (k.length > 4) k = k.replace(/e$/, ''); // « e » final muet : bachouche -> bachouch
  return k;
};
// Nom affiché quand plusieurs sources citent la même pharmacie : celui de Telecontact
// (casse soignée, c'est aussi lui qui donne téléphone et position), sinon annuaire-gratuit,
// sinon le plus long (lematin.ma écrit souvent tout en majuscules).
const PRIORITE_NOM = ['telecontact.ma', 'annuaire-gratuit'];
const nomAffiche = (e) => {
  for (const s of PRIORITE_NOM) if (e.recs.has(s)) return e.recs.get(s).nom;
  return e.nomLong;
};
const titreAdresse = (s) => s.replace(/(^|[\s,(-])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());

export function dateFr(texte) {
  const m = sansAccents(texte).toLowerCase().match(/(\d{1,2})(?:er)?\s+([a-z]+)\s+(\d{4})/);
  if (!m || !MOIS[m[2]]) return null;
  return `${m[3]}-${String(MOIS[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

export function aujourdhui(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSEAU, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function telephone(brut) {
  let d = (brut || '').replace(/\D/g, '');
  if (d.startsWith('212')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length !== 9) return null;
  return '+212' + d;
}

// Source principale (remplace pharmacieenpermanence.ma, qui n'affichait plus la date du jour) :
// nom, adresse, téléphone, type de garde et coordonnées GPS (tirées du lien Itinéraire).
export function parseTelecontact(html) {
  const $ = cheerio.load(html);
  const date = dateFr(($('body').text().match(/Gardes du\s+([^\n<]{6,40})/) || [])[1] || '');
  const pharmacies = $('article.pharma-carte').map((_, a) => {
    const $a = $(a);
    const dirHref = $a.find('.pharma-itineraire-menu a').first().attr('href') || '';
    const coords = dirHref.match(/destination=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    return {
      nom: propre($a.find('h3 a').first().text()),
      adresse: propre($a.find('.pharma-adresse').first().text()),
      telephone: telephone($a.find('a.pharma-appeler').first().attr('href')),
      type: propre($a.find('.pharma-badge').first().text()),
      lat: coords ? Number(coords[1]) : null,
      lng: coords ? Number(coords[2]) : null,
    };
  }).get().filter((p) => p.nom);
  return { date, pharmacies };
}

export function parseAg(html) {
  const $ = cheerio.load(html);
  const titre = $('h1').first().text() + ' ' + $('title').text();
  const date = dateFr((titre.match(/Aujourd.hui\s+\S+\s+([^,()]+\d{4})/i) || [])[1] || '');
  const pharmacies = $('li.ag_pharmacy_card').map((_, li) => {
    const $l = $(li);
    const infos = {};
    $l.find('.ag_pharmacy_info_item').each((_, it) => {
      const t = propre($(it).text());
      const m = t.match(/^(Quartier|Garde)\s+(.*)$/);
      if (m) infos[m[1]] = m[2];
    });
    return {
      nom: propre($l.find('[itemprop="name"]').first().text() || $l.find('.ag_pharmacy_card_title').first().text()),
      adresse: propre($l.find('[itemprop="streetAddress"]').first().text()),
      quartier: infos.Quartier || '',
      // « Ouvert 24h/24 » est écrit dans la carte même quand il n'y a pas de ligne « Garde ».
      garde: infos.Garde || (/24\s*h\s*\/\s*24|jour et nuit/i.test($l.text()) ? '24h/24'
        : /garde de nuit/i.test($l.text()) ? 'nuit' : /garde de jour/i.test($l.text()) ? 'jour' : ''),
    };
  }).get().filter((p) => p.nom);
  return { date, pharmacies };
}

// Troisième source : lematin.ma ne donne ni téléphone ni quartier, seulement les noms — elle sert
// uniquement au vote majoritaire (date + présence d'une pharmacie), jamais à fournir les détails.
export function parseLematin(html) {
  const $ = cheerio.load(html);
  const date = dateFr(($('body').text().match(/[a-zéû]+\s+\d{1,2}\s+[a-zéû]+\s+\d{4}/i) || [])[0] || '');
  const pharmacies = $('.ph-record').map((_, el) => ({
    nom: propre($(el).find('.ph-name').first().text()),
  })).get().filter((p) => p.nom);
  return { date, pharmacies };
}

// Quartier d'Agadir déduit de l'adresse (mots-clés). Les repères (« en face de… ») sont ignorés.
// Un seul quartier reconnu -> son nom ; aucun ou plusieurs (adresse ambiguë) -> '' : on n'affiche rien plutôt qu'un quartier faux.
const QUARTIERS = [
  ['Quartier industriel', /\bq\.?\s?i\b\.?|quartier industriel/],
  ['Riad Salam', /\briad (es)?salam\b/],
  ['Hay Salam', /\b(hay )?(es)?salam\b/],
  ['Al Houda', /\b((al|el)[\s-]?)?houda\b/],
  ['Dakhla', /\bdakhla\b/],
  ['Al Massira', /massira\b/],
  ['Hay Mohammadi', /\bmohammadi\b/],
  ['Talborjt', /\btalborjt\b/],
  ['Charaf', /\bcharaf\b/],
  ['Bensergao', /\bbensergaou?\b/],
  ['Tilila', /\btilila\b/],
  ['Adrar', /\badrar\b/],
  ['Founty', /\bfounty\b/],
  ['Anza', /\banza\b/],
  ['Khiam', /\bkhiam\b/],
  ['Hassania', /\bhassania\b/],
  ['Bouargane', /\bbouargane\b/],
  ['Ihchach', /\bihchach\b/],
  ['Tikiouine', /\btikiouine\b/],
  ['Les Amicales', /\bamicales\b/],
  ['Hay Hassani', /\bhay hassani\b/],
  ['Al Wifaq', /\bwifaq\b/],
  ['Al Qods', /\b(qods|kods)\b/],
  ['Iligh', /\biligh\b/],
  ['Sonaba', /\bsonaba\b/],
];
export function secteur(adresse) {
  let t = sansAccents(String(adresse || '')).toLowerCase()
    .replace(/\b(en face|a cote|pres|face a|derriere|a proximite)\b.*$/, '');
  const trouves = new Set();
  for (const [nom, re] of QUARTIERS) {
    if (re.test(t)) { trouves.add(nom); t = t.replace(re, ' '); }
  }
  return trouves.size === 1 ? [...trouves][0] : '';
}

const NOM_SOURCE = { 'telecontact.ma': 'Telecontact', 'annuaire-gratuit': 'Annuaire Gratuit', 'lematin.ma': 'Le Matin' };

function construireRecord(nom, recs) {
  const tc = recs.get('telecontact.ma');
  const ag = recs.get('annuaire-gratuit');
  const adresseTc = tc ? tc.adresse : '';
  const adresseAg = ag ? titreAdresse(ag.adresse) : '';
  const adresse = adresseTc.length >= adresseAg.length ? adresseTc : adresseAg;
  const typeTxt = (tc ? tc.type : '') + ' ' + (ag ? ag.garde : '');
  const vingtQuatre = /24\s*h|jour et nuit/i.test(typeTxt);
  return {
    id: cle(nom),
    nom,
    zone: 'Agadir',
    quartier: ag ? ag.quartier : '',
    adresse,
    telephone: tc ? tc.telephone : null,
    garde: vingtQuatre ? '24h/24' : (/nuit/i.test(typeTxt) ? 'Nuit' : 'Jour'),
    lat: tc && tc.lat != null ? tc.lat : null,
    lng: tc && tc.lng != null ? tc.lng : null,
  };
}

// Vote majoritaire sur plusieurs sources (2 ou 3). `sources` : [{ nom, data: { date, pharmacies } }].
// Au moins 2 sources doivent confirmer la date du jour ; une pharmacie n'est retenue que si elle
// est citée par au moins 2 des sources qui confirment la date (ou par les 2, s'il n'y en a que 2).
export function fusionnerPlusieurs(sources, jour) {
  const erreurs = [];
  sources.forEach((s) => {
    if (s.data.date !== jour) erreurs.push(`${s.nom} affiche la date ${s.data.date}, pas ${jour}`);
    else if (!s.data.pharmacies.length) erreurs.push(`${s.nom} : aucune pharmacie lue`);
  });
  const valides = sources.filter((s) => s.data.date === jour && s.data.pharmacies.length);
  if (valides.length < 2) {
    erreurs.push(`seulement ${valides.length} source(s) confirment la date du jour (2 minimum requises)`);
    return { erreurs };
  }

  const comptes = new Map(); // cle -> { nom, count, recs: Map(sourceNom -> pharmacie) }
  for (const s of valides) {
    for (const p of s.data.pharmacies) {
      let k = cleSouple(p.nom);
      // Deux noms d'une même source qui se ressemblent sont deux pharmacies différentes : on ne les fusionne pas.
      while (comptes.has(k) && comptes.get(k).recs.has(s.nom)) k += '+';
      if (!comptes.has(k)) comptes.set(k, { nom: p.nom, count: 0, recs: new Map() });
      const e = comptes.get(k);
      e.count++;
      e.recs.set(s.nom, p);
      if (!e.nomLong || p.nom.length > e.nomLong.length) e.nomLong = p.nom;
    }
  }
  const seuil = valides.length >= 3 ? 2 : valides.length;
  const retenues = [...comptes.values()].filter((e) => e.count >= seuil);
  const ecartees = [...comptes.values()].filter((e) => e.count < seuil).map((e) => `${e.nomLong} (${e.count}/${valides.length})`);
  if (ecartees.length) erreurs.push(`écartées faute de confirmation croisée : ${ecartees.join(', ')}`);
  if (!retenues.length) {
    erreurs.push('aucune pharmacie confirmée par au moins deux sources');
    return { erreurs };
  }

  const pharmacies = retenues
    .map((e) => construireRecord(nomAffiche(e), e.recs))
    .sort((x, y) => x.nom.localeCompare(y.nom, 'fr'));
  // Pharmacies citées par une seule source : publiées à part, « à confirmer par téléphone ».
  // Seulement si la source donne une adresse ou un téléphone (Le Matin seul ne donne que le nom).
  const aConfirmer = [...comptes.values()]
    .filter((e) => e.count < seuil && (e.recs.has('telecontact.ma') || e.recs.has('annuaire-gratuit')))
    .map((e) => {
      const r = construireRecord(nomAffiche(e), e.recs);
      const tc = e.recs.get('telecontact.ma'), ag = e.recs.get('annuaire-gratuit');
      if (!((tc && tc.type) || (ag && ag.garde))) r.garde = ''; // type inconnu : on n'invente pas « Jour »
      r.sources = [...e.recs.keys()].map((k) => NOM_SOURCE[k] || k);
      return r;
    })
    .filter((r) => r.adresse || r.telephone)
    .sort((x, y) => x.nom.localeCompare(y.nom, 'fr'));
  return { erreurs: [], avertissements: erreurs, pharmacies, aConfirmer };
}

// ---- Planning hebdomadaire officiel (data/garde-semaine.json, recopié à la main chaque samedi) ----
const PLANNING = new URL('../data/garde-semaine.json', import.meta.url);

// La semaine qui couvre `jour` (du <= jour < au) pour une ville, ou null.
export function semaineDuPlanning(planning, villeId, jour) {
  const s = ((planning && planning.semaines) || []).find((x) => x.du <= jour && jour < x.au && Array.isArray(x[villeId]) && x[villeId].length);
  if (!s) return null;
  return {
    source: planning.source, url: planning.url, du: s.du, au: s.au,
    pharmacies: s[villeId], horaires: (s.horaires || {})[villeId] || {},
  };
}

export async function lirePlanning(villeId, jour) {
  try { return semaineDuPlanning(JSON.parse(await readFile(PLANNING, 'utf8')), villeId, jour); } catch { return null; }
}

export async function lirePlanningComplet() {
  try { return JSON.parse(await readFile(PLANNING, 'utf8')); } catch { return null; }
}

export function ajouterJours(jour, n) {
  const d = new Date(jour + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Liste de DEMAIN, connue d'avance grâce au planning officiel de la semaine.
// Sans elle, entre minuit et la première exécution du matin (vers 6 h), la page affichait
// « La liste d'aujourd'hui n'est pas encore publiée », et Google l'a reprise dans son extrait.
// Le premier passage du lendemain remplace cette entrée par la liste recoupée avec les annuaires.
// - demain = fin de la semaine (samedi matin) : la garde de la semaine qui finit reste valable jusqu'à 9 h ;
// - demain dans la même semaine : mêmes pharmacies officielles qu'aujourd'hui (avec leurs GPS et téléphones) ;
// - demain dans une nouvelle semaine déjà saisie : la liste de cette semaine ;
// - sinon (pas de planning) : rien n'est anticipé.
export function jourAnticipe(planning, villeId, jour, pharmaciesDuJour, zoneDefaut) {
  const demain = ajouterJours(jour, 1);
  const semJour = semaineDuPlanning(planning, villeId, jour);
  const semDemain = semaineDuPlanning(planning, villeId, demain);
  const officielles = (pharmaciesDuJour || []).filter((p) => p.officiel);
  let pharmacies = null;
  if (semJour && demain === semJour.au) pharmacies = officielles;
  else if (semJour && semDemain && semDemain.du === semJour.du) pharmacies = officielles;
  else if (semDemain) pharmacies = avecPlanning({}, semDemain, zoneDefaut).pharmacies;
  if (!pharmacies || !pharmacies.length) return null;
  return { date: demain, pharmacies: pharmacies.map((p) => ({ ...p })) };
}

const chiffres9 = (t) => String(t || '').replace(/\D/g, '').slice(-9);
const telIntl = (t) => { const c = chiffres9(t); return c.length === 9 ? '+212' + c : null; };

// Le planning officiel (page Facebook des pharmaciens, saisi chaque samedi) est LA référence de la semaine :
// - la liste publiée = exactement les pharmacies du planning, avec le nom, l'adresse, le téléphone et la garde
//   écrits dans le planning (texte stable : il ne change plus selon que les annuaires répondent ou non) ;
// - les annuaires ne servent qu'à retrouver la position GPS (même téléphone, sinon même nom) ;
// - les pharmacies des annuaires absentes du planning sont écartées (note seulement).
// Avant (jusqu'au 2026-12-21), la liste reprenait le texte des annuaires quand ils répondaient et celui du
// planning quand ils étaient bloqués : les noms changeaient d'une exécution à l'autre (Ryad / Riad Salam…).
export function avecPlanning({ pharmacies = [], aConfirmer = [] }, semaine, zoneDefaut) {
  const notes = [];
  if (!semaine) return { pharmacies, aConfirmer, notes };
  const pool = [...pharmacies, ...aConfirmer];
  const pris = new Set();
  const liste = [];
  for (const e of semaine.pharmacies) {
    const tel = chiffres9(e.telephone);
    let m = pool.find((x) => !pris.has(x) && tel && chiffres9(x.telephone) === tel);
    if (!m) m = pool.find((x) => !pris.has(x) && cleSouple(x.nom) === cleSouple(e.nom));
    if (m) pris.add(m);
    const r = {
      id: cle(e.nom), nom: e.nom, zone: e.zone || zoneDefaut, quartier: '', adresse: e.adresse || '',
      telephone: telIntl(e.telephone) || (m && m.telephone) || null,
      garde: e.garde || '24h/24', // planning d'Agadir : garde continue du samedi 13h au samedi 9h
      lat: m && m.lat != null ? m.lat : null, lng: m && m.lng != null ? m.lng : null,
    };
    if (semaine.horaires[r.garde]) r.horaires = semaine.horaires[r.garde];
    r.officiel = true;
    liste.push(r);
  }
  for (const x of pool) if (!pris.has(x)) notes.push(`${x.nom} : écartée (absente du planning officiel)`);
  liste.sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  return { pharmacies: liste, aConfirmer: [], notes };
}

// ---- Positions GPS vérifiées à la main sur Google Maps (data/positions.json) ----
const POSITIONS = new URL('../data/positions.json', import.meta.url);

export async function lirePositions() {
  try { return JSON.parse(await readFile(POSITIONS, 'utf8')).positions || []; } catch { return []; }
}

// Remplace lat/lng des annuaires par la position vérifiée (même téléphone, 9 derniers chiffres).
// Modifie les objets de la liste ; renvoie les notes (positions corrigées ou ajoutées).
export function appliquerPositions(liste, positions) {
  const notes = [];
  const parTel = new Map((positions || []).filter((x) => chiffres9(x.telephone).length === 9).map((x) => [chiffres9(x.telephone), x]));
  for (const p of liste || []) {
    const v = parTel.get(chiffres9(p.telephone));
    if (!v || typeof v.lat !== 'number' || typeof v.lng !== 'number') continue;
    if (p.lat !== v.lat || p.lng !== v.lng) notes.push(`${p.nom} : position ${p.lat == null ? 'ajoutée' : 'corrigée'} (vérifiée sur Google Maps)`);
    p.lat = v.lat;
    p.lng = v.lng;
  }
  return notes;
}

// Position GPS déjà publiée pour le même téléphone (fichier précédent) quand ni positions.json ni les
// annuaires du moment ne la donnent : évite qu'une carte apparaisse puis disparaisse selon les exécutions.
export function gpsPrecedents(liste, ancien) {
  const connus = new Map();
  for (const j of (ancien && ancien.jours) || []) {
    for (const p of [...(j.pharmacies || []), ...(j.a_confirmer || [])]) {
      const t = chiffres9(p.telephone);
      if (t.length === 9 && typeof p.lat === 'number' && typeof p.lng === 'number') connus.set(t, p);
    }
  }
  for (const p of liste || []) {
    if (p.lat != null) continue;
    const v = connus.get(chiffres9(p.telephone));
    if (v) { p.lat = v.lat; p.lng = v.lng; }
  }
}

async function telecharger(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; movo-pharmacie-garde; +https://www.agadir-livraison.com/)', 'accept-language': 'fr' } });
  if (!r.ok) throw new Error(`${url} : HTTP ${r.status}`);
  return r.text();
}

async function main() {
  const jour = process.argv.includes('--date') ? process.argv[process.argv.indexOf('--date') + 1] : aujourdhui();
  // Une source injoignable (ex. HTTP 403 sur le serveur GitHub) ne bloque plus tout : elle compte comme vide.
  const lire = (nom, url, parse) => telecharger(url).then(parse).catch((e) => {
    console.log(`::warning::${nom} injoignable : ${e.message}`);
    return { date: null, pharmacies: [] };
  });
  const [tc, ag] = await Promise.all([lire('telecontact.ma', SOURCES.tc, parseTelecontact), lire('annuaire-gratuit', SOURCES.ag, parseAg)]);
  console.log(`telecontact.ma : ${tc.date}, ${tc.pharmacies.length} pharmacies`);
  console.log(`annuaire-gratuit : ${ag.date}, ${ag.pharmacies.length} pharmacies`);

  const sources = [{ nom: 'telecontact.ma', data: tc }, { nom: 'annuaire-gratuit', data: ag }];
  try {
    const lm = await telecharger(SOURCES.lm).then(parseLematin);
    console.log(`lematin.ma : ${lm.date}, ${lm.pharmacies.length} pharmacies`);
    sources.push({ nom: 'lematin.ma', data: lm });
  } catch (e) {
    console.log('::warning::lematin.ma injoignable, vote à 2 sources seulement : ' + e.message);
  }

  const fusion = fusionnerPlusieurs(sources, jour);
  const semaine = await lirePlanning('agadir', jour);
  (fusion.avertissements || []).forEach((w) => console.log('::warning::' + w));
  if (fusion.erreurs.length) {
    fusion.erreurs.forEach((e) => console.log('::warning::' + e));
    if (!semaine) {
      console.log('Rien publié : la page garde la liste précédente et affichera un avertissement.');
      process.exit(3);
    }
    console.log('Annuaires insuffisants : publication du planning officiel de la semaine seul.');
  }
  console.log(semaine ? `Planning officiel : semaine du ${semaine.du} au ${semaine.au}, ${semaine.pharmacies.length} pharmacies` : 'Planning officiel : aucune semaine saisie pour ce jour.');
  const { pharmacies, aConfirmer, notes } = avecPlanning(fusion.erreurs.length ? {} : fusion, semaine, 'Agadir');
  const positions = await lirePositions();
  notes.push(...appliquerPositions(pharmacies, positions), ...appliquerPositions(aConfirmer, positions));
  notes.forEach((n) => console.log('::notice::' + n));

  let ancien = { jours: [] };
  try { ancien = JSON.parse(await readFile(SORTIE, 'utf8')); } catch {}
  if (!ancien.exemple) gpsPrecedents([...pharmacies, ...aConfirmer], ancien);
  const jours = (ancien.exemple ? [] : ancien.jours || []).filter((j) => j.date < jour).slice(-2);
  for (const p of [...pharmacies, ...aConfirmer]) p.secteur = secteur(p.adresse);
  jours.push({ date: jour, pharmacies, a_confirmer: aConfirmer });
  const demain = jourAnticipe(await lirePlanningComplet(), 'agadir', jour, pharmacies, 'Agadir');
  if (demain) {
    appliquerPositions(demain.pharmacies, positions);
    if (!ancien.exemple) gpsPrecedents(demain.pharmacies, ancien);
    for (const p of demain.pharmacies) p.secteur = secteur(p.adresse);
    jours.push({ date: demain.date, pharmacies: demain.pharmacies, a_confirmer: [], anticipe: true });
    console.log(`Liste de demain (${demain.date}) écrite d'avance depuis le planning officiel : ${demain.pharmacies.length} pharmacies.`);
  }
  const ancienJour = (ancien.jours || []).find((j) => j.date === jour);
  const avant = ancienJour ? JSON.stringify([ancienJour.pharmacies, ancienJour.a_confirmer || null]) : '';
  const ancienDemain = (ancien.jours || []).find((j) => j.date === ajouterJours(jour, 1));
  const demainInchange = JSON.stringify(ancienDemain ? ancienDemain.pharmacies : null) === JSON.stringify(demain ? demain.pharmacies : null);
  if (avant === JSON.stringify([pharmacies, aConfirmer]) && demainInchange && !ancien.exemple && ancien.heure_bascule === '00:00') { console.log('Déjà à jour.'); return; }

  const sortie = {
    ville: 'Agadir', exemple: false, genere_le: new Date().toISOString(), fuseau: FUSEAU,
    heure_bascule: '00:00', aujourdhui: jour,
    sources: [SOURCES.tc, SOURCES.ag, SOURCES.lm], jours,
    planning: semaine ? { source: semaine.source, url: semaine.url, du: semaine.du, au: semaine.au } : null,
  };
  await mkdir(new URL('../public/', import.meta.url), { recursive: true });
  await writeFile(SORTIE, JSON.stringify(sortie, null, 2) + '\n');
  console.log(`public/garde.json : ${pharmacies.length} pharmacies pour le ${jour}`);
  pharmacies.forEach((p) => console.log(` - ${p.nom} | ${p.secteur} | ${p.telephone}`));
  aConfirmer.forEach((p) => console.log(` ? ${p.nom} (à confirmer : ${p.sources.join(' + ')}) | ${p.secteur} | ${p.telephone}`));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
