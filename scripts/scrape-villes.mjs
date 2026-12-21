// Garde du jour à Inezgane et Aït Melloul, sur deux sources recoupées :
// telecontact.ma (nom, adresse, téléphone, type de garde, GPS) et annuaire-gratuit.ma.
//
// Même règle de sécurité que pour Agadir (scripts/scrape.mjs) : les deux sources doivent afficher
// la date du jour, et une pharmacie n'est publiée que si les DEUX la citent. Aucune pharmacie n'est
// jamais inventée. Si une ville échoue, son fichier n'est pas modifié (la page garde la liste
// précédente et affiche l'avertissement « liste d'hier »). Ce script ne touche pas à garde.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { parseTelecontact, parseAg, fusionnerPlusieurs, aujourdhui, lirePlanning, lirePlanningComplet, avecPlanning, jourAnticipe, ajouterJours, lirePositions, appliquerPositions, gpsPrecedents } from './scrape.mjs';

const FUSEAU = 'Africa/Casablanca';

export const VILLES = [
  {
    id: 'inezgane',
    ville: 'Inezgane',
    tc: 'https://www.telecontact.ma/pharmacie-de-garde-zone/inezgane/autre.html',
    ag: 'https://www.annuaire-gratuit.ma/pharmacie-garde-inezgane.html',
  },
  {
    id: 'ait-melloul',
    ville: 'Aït Melloul',
    tc: 'https://www.telecontact.ma/pharmacie-de-garde-zone/ait-melloul/autre.html',
    ag: 'https://www.annuaire-gratuit.ma/pharmacie-garde-ait-melloul.html',
  },
];

async function telecharger(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; movo-pharmacie-garde; +https://www.agadir-livraison.com/)', 'accept-language': 'fr' } });
  if (!r.ok) throw new Error(`${url} : HTTP ${r.status}`);
  return r.text();
}

// Construit le contenu du fichier JSON d'une ville (même format que public/garde.json).
// `demain` (facultatif) = liste de demain écrite d'avance depuis le planning officiel (voir jourAnticipe).
export function construireSortie(v, jour, pharmacies, ancien, maintenant = new Date(), semaine = null, demain = null) {
  const jours = (ancien.jours || []).filter((j) => j.date < jour).slice(-2);
  jours.push({ date: jour, pharmacies: pharmacies.map((p) => ({ ...p, zone: v.ville })) });
  if (demain) jours.push({ date: demain.date, pharmacies: demain.pharmacies.map((p) => ({ ...p, zone: v.ville })), anticipe: true });
  return {
    ville: v.ville, exemple: false, genere_le: maintenant.toISOString(), fuseau: FUSEAU,
    heure_bascule: '00:00', aujourdhui: jour,
    sources: [v.tc, v.ag], jours,
    planning: semaine ? { source: semaine.source, url: semaine.url, du: semaine.du, au: semaine.au } : null,
  };
}

async function traiterVille(v, jour) {
  // Une source injoignable (ex. HTTP 403 sur le serveur GitHub) compte comme vide : le planning officiel peut suffire.
  const lire = (nom, url, parse) => telecharger(url).then(parse).catch((e) => {
    console.log(`::warning::[${v.id}] ${nom} injoignable : ${e.message}`);
    return { date: null, pharmacies: [] };
  });
  const [tc, ag] = await Promise.all([lire('telecontact.ma', v.tc, parseTelecontact), lire('annuaire-gratuit', v.ag, parseAg)]);
  console.log(`[${v.id}] telecontact.ma : ${tc.date}, ${tc.pharmacies.length} pharmacies`);
  console.log(`[${v.id}] annuaire-gratuit : ${ag.date}, ${ag.pharmacies.length} pharmacies`);

  const fusion = fusionnerPlusieurs(
    [{ nom: 'telecontact.ma', data: tc }, { nom: 'annuaire-gratuit', data: ag }], jour);
  const semaine = await lirePlanning(v.id, jour);
  (fusion.avertissements || []).forEach((w) => console.log(`::warning::[${v.id}] ${w}`));
  if (fusion.erreurs.length) {
    fusion.erreurs.forEach((e) => console.log(`::warning::[${v.id}] ${e}`));
    if (!semaine) {
      console.log(`[${v.id}] Rien publié : la page garde la liste précédente.`);
      return false;
    }
    console.log(`[${v.id}] Annuaires insuffisants : planning officiel de la semaine seul.`);
  }
  const { pharmacies, notes } = avecPlanning(fusion.erreurs.length ? {} : fusion, semaine, v.ville);
  const positions = await lirePositions();
  notes.push(...appliquerPositions(pharmacies, positions));
  notes.forEach((n) => console.log(`::notice::[${v.id}] ${n}`));
  const demain = jourAnticipe(await lirePlanningComplet(), v.id, jour, pharmacies, v.ville);
  if (demain) {
    appliquerPositions(demain.pharmacies, positions);
    console.log(`[${v.id}] Liste de demain (${demain.date}) écrite d'avance depuis le planning officiel : ${demain.pharmacies.length} pharmacies.`);
  }

  const fichier = new URL(`../public/garde-${v.id}.json`, import.meta.url);
  let ancien = { jours: [] };
  try { ancien = JSON.parse(await readFile(fichier, 'utf8')); } catch {}
  gpsPrecedents(pharmacies, ancien);
  if (demain) gpsPrecedents(demain.pharmacies, ancien);
  const versJson = (date, liste) => JSON.stringify((liste || []).find((j) => j.date === date)?.pharmacies);
  const sortie = construireSortie(v, jour, pharmacies, ancien, new Date(), semaine, demain);
  const lendemain = ajouterJours(jour, 1);
  if (versJson(jour, ancien.jours) === versJson(jour, sortie.jours) && versJson(lendemain, ancien.jours) === versJson(lendemain, sortie.jours)) {
    console.log(`[${v.id}] Déjà à jour.`);
    return true;
  }
  await mkdir(new URL('../public/', import.meta.url), { recursive: true });
  await writeFile(fichier, JSON.stringify(sortie, null, 2) + '\n');
  console.log(`[${v.id}] public/garde-${v.id}.json : ${pharmacies.length} pharmacies pour le ${jour}`);
  pharmacies.forEach((p) => console.log(` - ${p.nom} | ${p.telephone} | ${p.garde}`));
  return true;
}

async function main() {
  const jour = process.argv.includes('--date') ? process.argv[process.argv.indexOf('--date') + 1] : aujourdhui();
  let echecs = 0;
  for (const v of VILLES) {
    try {
      if (!(await traiterVille(v, jour))) echecs++;
    } catch (e) {
      echecs++;
      console.log(`::warning::[${v.id}] ${e.message}`);
    }
  }
  if (echecs) process.exit(3);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
