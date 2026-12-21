import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTelecontact, parseAg, parseLematin, fusionnerPlusieurs, dateFr, aujourdhui, secteur, semaineDuPlanning, avecPlanning, appliquerPositions, jourAnticipe, ajouterJours, gpsPrecedents } from './scrape.mjs';

const TC = `<html><body><p>Gardes du mercredi 19 octobre 2026</p>
<article class="pharma-carte">
  <div class="pharma-carte-tete"><h3><a href="#">Pharmacie Boussaïd</a></h3>
  <span class="pharma-badges"><span class="pharma-badge h24">24h/24</span></span></div>
  <p class="pharma-adresse">Hay Farha, Bloc 14</p>
  <div class="pharma-actions"><a class="pharma-appeler" href="tel:+212528238636">05 28 23 86 36</a>
  <details class="pharma-itineraire"><summary>Itinéraire</summary>
  <div class="pharma-itineraire-menu"><a href="https://www.google.com/maps/dir/?api=1&destination=30.41,-9.59">Google Maps</a></div>
  </details></div>
</article>
<article class="pharma-carte">
  <div class="pharma-carte-tete"><h3><a href="#">Pharmacie Al Andaloussia</a></h3>
  <span class="pharma-badges"><span class="pharma-badge h24">24h/24</span></span></div>
  <div class="pharma-actions"><a class="pharma-appeler" href="tel:0528292999">0528 29 29 99</a></div>
</article>
<article class="pharma-carte">
  <div class="pharma-carte-tete"><h3><a href="#">Pharmacie Extra Nuit</a></h3>
  <span class="pharma-badges"><span class="pharma-badge">Nuit</span></span></div>
  <div class="pharma-actions"><a class="pharma-appeler" href="tel:0528111222">0528 11 12 22</a></div>
</article>
</body></html>`;

const AG = `<html><head><title>x</title></head><body><h1>Pharmacie de garde Agadir - Aujourd'hui Lundi 19 Octobre 2026, Propulsé</h1><ul>
<li class="ag_pharmacy_card"><h3 itemprop="name">Pharmacie Al Andaloussia</h3><span itemprop="streetAddress">résidence nasr-3 (bicha)</span>
<div class="ag_pharmacy_info_item">Quartier <b>Cité Salam</b></div><div class="ag_pharmacy_info_item">Garde 24h/24</div></li>
<li class="ag_pharmacy_card"><h3 itemprop="name">Pharmacie Boussaid</h3><span itemprop="streetAddress">hay farha</span>
<div class="ag_pharmacy_info_item">Quartier Hay Farha</div></li>
<li class="ag_pharmacy_card"><h3 itemprop="name">Pharmacie Ag Seule</h3><span itemprop="streetAddress">quartier inconnu</span>
<div class="ag_pharmacy_info_item">Quartier Talborjt</div></li>
</ul></body></html>`;

const LM = `<html><body><p>Mercredi 19 Octobre 2026</p>
<div class="ph-record"><div class="ph-name"><a href="#"><span>Pharmacie</span> Boussaïd</a></div></div>
<div class="ph-record"><div class="ph-name"><a href="#"><span>Pharmacie</span> Al Andaloussia</a></div></div>
<div class="ph-record"><div class="ph-name"><a href="#"><span>Pharmacie</span> Extra Nuit</a></div></div>
</body></html>`;

test('dates en français', () => {
  assert.equal(dateFr('19 octobre 2026'), '2026-10-19');
  assert.equal(dateFr('1er Août 2026'), '2026-08-01');
  assert.match(aujourdhui(), /^\d{4}-\d{2}-\d{2}$/);
});

test('lecture des trois sources', () => {
  const tc = parseTelecontact(TC), ag = parseAg(AG), lm = parseLematin(LM);
  assert.equal(tc.date, '2026-10-19');
  assert.equal(ag.date, '2026-10-19');
  assert.equal(lm.date, '2026-10-19');
  assert.equal(tc.pharmacies.length, 3);
  assert.equal(ag.pharmacies.length, 3);
  assert.equal(lm.pharmacies.length, 3);
});

test('vote majoritaire à 3 sources : une pharmacie confirmée par 2/3 est publiée, 1/3 est écartée', () => {
  const tc = parseTelecontact(TC), ag = parseAg(AG), lm = parseLematin(LM);
  const sources = [{ nom: 'telecontact.ma', data: tc }, { nom: 'annuaire-gratuit', data: ag }, { nom: 'lematin.ma', data: lm }];
  const r = fusionnerPlusieurs(sources, '2026-10-19');
  assert.equal(r.erreurs.length, 0);
  const noms = r.pharmacies.map((p) => p.nom).sort();
  // Boussaïd et Al Andaloussia : 3/3. Extra Nuit (tc+lm) : 2/3 -> publiée. Ag Seule (ag seul) : 1/3 -> écartée.
  assert.deepEqual(noms, ['Pharmacie Al Andaloussia', 'Pharmacie Boussaïd', 'Pharmacie Extra Nuit']);
  assert.match(r.avertissements.join(), /Ag Seule.*1\/3/);

  const andal = r.pharmacies.find((p) => p.nom === 'Pharmacie Al Andaloussia');
  assert.equal(andal.telephone, '+212528292999');
  assert.equal(andal.quartier, 'Cité Salam');
  assert.equal(andal.adresse, 'Résidence Nasr-3 (Bicha)');
  const extra = r.pharmacies.find((p) => p.nom === 'Pharmacie Extra Nuit');
  assert.equal(extra.garde, 'Nuit');
  assert.equal(extra.telephone, '+212528111222');
  assert.equal(extra.quartier, '');
});

test('seulement 2 sources disponibles : les deux doivent être d\'accord', () => {
  const tc = parseTelecontact(TC), ag = parseAg(AG);
  const sources = [{ nom: 'telecontact.ma', data: tc }, { nom: 'annuaire-gratuit', data: ag }];
  const r = fusionnerPlusieurs(sources, '2026-10-19');
  assert.equal(r.erreurs.length, 0);
  const noms = r.pharmacies.map((p) => p.nom).sort();
  // Avec 2 sources seulement, le seuil est 2 : seules Boussaïd et Al Andaloussia (présentes dans les 2) passent.
  assert.deepEqual(noms, ['Pharmacie Al Andaloussia', 'Pharmacie Boussaïd']);
});

test('refuse si moins de 2 sources confirment la date du jour', () => {
  const tc = parseTelecontact(TC), ag = parseAg(AG), lm = parseLematin(LM);
  const sources = [{ nom: 'telecontact.ma', data: tc }, { nom: 'annuaire-gratuit', data: ag }, { nom: 'lematin.ma', data: lm }];
  const r = fusionnerPlusieurs(sources, '2026-10-20');
  assert.ok(r.erreurs.length >= 1);
  assert.equal(r.pharmacies, undefined);
});

test('refuse si aucune pharmacie n\'est confirmée par au moins 2 sources', () => {
  const sources = [
    { nom: 'telecontact.ma', data: { date: '2026-10-19', pharmacies: [{ nom: 'Pharmacie Seule A' }] } },
    { nom: 'annuaire-gratuit', data: { date: '2026-10-19', pharmacies: [{ nom: 'Pharmacie Seule B', adresse: '', quartier: '', garde: '' }] } },
  ];
  const r = fusionnerPlusieurs(sources, '2026-10-19');
  assert.ok(r.erreurs.length >= 1);
  assert.equal(r.pharmacies, undefined);
});

test('clé souple : variantes d\'orthographe d\'une même pharmacie entre sites', async () => {
  const { cleSouple } = await import('./scrape.mjs');
  // Cas réels du 4 décembre 2026 (Telecontact / annuaire-gratuit / lematin.ma)
  assert.equal(cleSouple('Pharmacie Agharass'), cleSouple('Pharmacie AGHARAS'));
  assert.equal(cleSouple('Pharmacie Agadir Oufella'), cleSouple('Pharmacie AGADIR OUFFELA'));
  assert.equal(cleSouple('Pharmacie Bachouch'), cleSouple('Pharmacie BACHOUCHE'));
  assert.equal(cleSouple('Pharmacie les Amicales'), cleSouple('Pharmacie Des Amicales'));
  assert.equal(cleSouple('Pharmacie ElHassania'), cleSouple('Pharmacie Al Hassania'));
  assert.equal(cleSouple('Pharmacie Riad AlHouda'), cleSouple('Pharmacie Riad Al Houda'));
  assert.equal(cleSouple('Pharmacie AL OUMАНАТЕ'), cleSouple('Pharmacie Al Oumahate'));
  // Des pharmacies différentes restent différentes
  assert.notEqual(cleSouple('Pharmacie Riad AlHouda'), cleSouple('Pharmacie Bayane Al Houda'));
  assert.notEqual(cleSouple('Pharmacie Anza'), cleSouple('Pharmacie Arrahma'));
  assert.notEqual(cleSouple('Pharmacie Salam'), cleSouple('Pharmacie Souk El Had'));
  assert.notEqual(cleSouple('Pharmacie Attadamoun'), cleSouple('Pharmacie Attawhid'));
});

test('vote : une pharmacie écrite différemment sur deux sites est bien confirmée, nom de Telecontact affiché', () => {
  const j = '2026-12-04';
  const sources = [
    { nom: 'telecontact.ma', data: { date: j, pharmacies: [
      { nom: 'Pharmacie Agharass', adresse: 'Hay Agharass', telephone: '+212528000001', type: '24h/24', lat: 30.41, lng: -9.58 },
      { nom: 'Pharmacie Seule TC', adresse: '', telephone: '+212528000002', type: '24h/24', lat: null, lng: null },
    ] } },
    { nom: 'annuaire-gratuit', data: { date: j, pharmacies: [
      { nom: 'Pharmacie Seule AG', adresse: '', quartier: '', garde: '24h/24' },
    ] } },
    { nom: 'lematin.ma', data: { date: j, pharmacies: [{ nom: 'Pharmacie AGHARAS' }] } },
  ];
  const r = fusionnerPlusieurs(sources, j);
  assert.equal(r.erreurs.length, 0);
  assert.deepEqual(r.pharmacies.map((p) => p.nom), ['Pharmacie Agharass']);
  assert.equal(r.pharmacies[0].telephone, '+212528000001');
  assert.equal(r.pharmacies[0].lat, 30.41);
  // Les pharmacies citées par un seul site restent écartées (règle de sécurité inchangée)
  assert.match(r.avertissements.join(), /Seule TC.*1\/3/);
  assert.match(r.avertissements.join(), /Seule AG.*1\/3/);
});

test('vote : deux noms proches dans une même source ne sont pas fusionnés', () => {
  const j = '2026-12-04';
  const sources = [
    { nom: 'telecontact.ma', data: { date: j, pharmacies: [{ nom: 'Pharmacie Salam', adresse: '', telephone: '+212528000003', type: '', lat: null, lng: null }, { nom: 'Pharmacie Sallam', adresse: '', telephone: '+212528000004', type: '', lat: null, lng: null }] } },
    { nom: 'annuaire-gratuit', data: { date: j, pharmacies: [{ nom: 'Pharmacie Salam', adresse: '', quartier: '', garde: '' }] } },
  ];
  const r = fusionnerPlusieurs(sources, j);
  assert.deepEqual(r.pharmacies.map((p) => p.nom), ['Pharmacie Salam']);
  assert.equal(r.pharmacies[0].telephone, '+212528000003');
});

test('à confirmer : une pharmacie citée par une seule source est gardée à part, avec sa source', () => {
  const tc = parseTelecontact(TC), ag = parseAg(AG), lm = parseLematin(LM);
  const sources = [{ nom: 'telecontact.ma', data: tc }, { nom: 'annuaire-gratuit', data: ag }, { nom: 'lematin.ma', data: lm }];
  const r = fusionnerPlusieurs(sources, '2026-10-19');
  assert.deepEqual(r.aConfirmer.map((p) => p.nom), ['Pharmacie Ag Seule']);
  assert.deepEqual(r.aConfirmer[0].sources, ['Annuaire Gratuit']);
  assert.equal(r.aConfirmer[0].garde, '', 'pas de type de garde inventé');
  assert.ok(!r.pharmacies.some((p) => p.nom === 'Pharmacie Ag Seule'));
});

test('quartier lu dans l\'adresse : un seul quartier reconnu, sinon rien', () => {
  assert.equal(secteur('hay Al Houda bloc K n°370, Agadir'), 'Al Houda');
  assert.equal(secteur('Pl. Des Taxis, Q.i., En Face Cinéma Salam, El Batoire'), 'Quartier industriel');
  assert.equal(secteur('hay Essalam rue 914 n°554, Agadir'), 'Hay Salam');
  assert.equal(secteur('Riad Salam, Agadir'), 'Riad Salam');
  assert.equal(secteur('12 bd Aboujihad cité AlMassira, Agadir'), 'Al Massira');
  assert.equal(secteur('Bd Cheikh Saadi, Entrée Charaf - Aswak Salam Et Belvie Talborjt'), '', 'plusieurs quartiers : ambigu');
  assert.equal(secteur('101 bd Moukaouama, Agadir'), '');
  assert.equal(secteur(''), '');
});

const PLANNING = {
  source: 'Planning officiel', url: 'https://example.org',
  semaines: [{
    du: '2026-12-05', au: '2026-12-12',
    agadir: [
      { nom: 'Pharmacie Alpha', telephone: '0528-11-11-11' },
      { nom: 'Pharmacie Beta', telephone: '0528222222' },
      { nom: 'Pharmacie Gamma Nouvelle', telephone: '0528333333', adresse: 'Bloc 1', zone: 'Tikiouine' },
    ],
    'ait-melloul': [{ nom: 'Pharmacie Delta', telephone: '0528444444', garde: 'Nuit' }],
    horaires: { 'ait-melloul': { Nuit: '22h00–9h00' } },
  }],
};

test('planning officiel : semaine valable du samedi (inclus) au samedi suivant (exclu)', () => {
  assert.equal(semaineDuPlanning(PLANNING, 'agadir', '2026-12-04'), null);
  assert.equal(semaineDuPlanning(PLANNING, 'agadir', '2026-12-05').du, '2026-12-05');
  assert.equal(semaineDuPlanning(PLANNING, 'agadir', '2026-12-11').pharmacies.length, 3);
  assert.equal(semaineDuPlanning(PLANNING, 'agadir', '2026-12-12'), null);
  assert.equal(semaineDuPlanning(PLANNING, 'inezgane', '2026-12-06'), null, 'ville absente du planning');
});

test('planning officiel : recoupe les annuaires, ajoute, confirme et écarte', () => {
  const s = semaineDuPlanning(PLANNING, 'agadir', '2026-12-06');
  const r = avecPlanning({
    pharmacies: [
      { nom: 'Pharmacie Alpha (TC)', telephone: '+212528111111', garde: '24h/24', lat: 30.4, lng: -9.5, zone: 'Agadir' },
      { nom: 'Pharmacie Omega', telephone: '+212528999999', garde: '24h/24', zone: 'Agadir' },
    ],
    aConfirmer: [
      { nom: 'Pharmacie Beta', telephone: '+212528222222', garde: '', sources: ['Telecontact'], zone: 'Agadir' },
      { nom: 'Pharmacie Seule', telephone: '+212528555555', garde: '24h/24', sources: ['Telecontact'], zone: 'Agadir' },
    ],
  }, s, 'Agadir');
  const parNom = Object.fromEntries(r.pharmacies.map((p) => [p.nom, p]));
  assert.deepEqual(Object.keys(parNom).sort(), ['Pharmacie Alpha', 'Pharmacie Beta', 'Pharmacie Gamma Nouvelle'], 'exactement le planning, avec ses noms');
  assert.equal(parNom['Pharmacie Alpha'].lat, 30.4, 'trouvée par téléphone : prend seulement le GPS des annuaires');
  assert.equal(parNom['Pharmacie Alpha'].telephone, '+212528111111');
  assert.equal(parNom['Pharmacie Alpha'].garde, '24h/24');
  assert.equal(parNom['Pharmacie Alpha'].officiel, true);
  assert.equal(parNom['Pharmacie Beta'].sources, undefined);
  assert.equal(parNom['Pharmacie Gamma Nouvelle'].zone, 'Tikiouine');
  assert.equal(parNom['Pharmacie Gamma Nouvelle'].adresse, 'Bloc 1');
  assert.equal(parNom['Pharmacie Gamma Nouvelle'].lat, null, 'pas de GPS inventé');
  assert.deepEqual(r.aConfirmer, []);
  assert.ok(r.notes.some((n) => /Omega.*absente du planning/.test(n)));
  assert.ok(r.notes.some((n) => /Seule.*absente du planning/.test(n)));
});

test('planning officiel : même texte que les annuaires répondent ou non (pas de va-et-vient)', () => {
  const s = semaineDuPlanning(PLANNING, 'agadir', '2026-12-06');
  const avec = avecPlanning({ pharmacies: [{ nom: 'Pharmacie ALPHA du centre', telephone: '+212528111111', adresse: 'autre texte', garde: '24h/24', lat: 30.4, lng: -9.5 }] }, s, 'Agadir');
  const sans = avecPlanning({}, s, 'Agadir');
  const texte = (l) => l.pharmacies.map(({ lat, lng, ...p }) => p);
  assert.deepEqual(texte(avec), texte(sans));
});

test('GPS déjà publié repris pour le même téléphone, jamais remplacé', () => {
  const liste = [{ nom: 'A', telephone: '+212528111111', lat: null, lng: null }, { nom: 'B', telephone: '+212528222222', lat: 1, lng: 2 }, { nom: 'C', telephone: '+212528333333', lat: null, lng: null }];
  gpsPrecedents(liste, { jours: [{ date: '2026-12-05', pharmacies: [{ telephone: '0528111111', lat: 30.1, lng: -9.1 }, { telephone: '0528222222', lat: 9, lng: 9 }] }] });
  assert.deepEqual(liste.map((p) => [p.lat, p.lng]), [[30.1, -9.1], [1, 2], [null, null]]);
});

test('planning officiel : garde et horaires des villes', () => {
  const s = semaineDuPlanning(PLANNING, 'ait-melloul', '2026-12-06');
  const r = avecPlanning({ pharmacies: [{ nom: 'Pharmacie Delta', telephone: '+212528444444', garde: 'Jour' }] }, s, 'Aït Melloul');
  assert.equal(r.pharmacies[0].garde, 'Nuit', 'le planning officiel fait foi');
  assert.equal(r.pharmacies[0].horaires, '22h00–9h00');
});

test('liste de demain écrite d\'avance : même semaine = mêmes pharmacies officielles (GPS gardé)', () => {
  const s = semaineDuPlanning(PLANNING, 'agadir', '2026-12-06');
  const { pharmacies } = avecPlanning({
    pharmacies: [
      { nom: 'Pharmacie Alpha (TC)', telephone: '+212528111111', garde: '24h/24', lat: 30.4, lng: -9.5, zone: 'Agadir' },
      { nom: 'Pharmacie Omega', telephone: '+212528999999', garde: '24h/24', zone: 'Agadir' },
    ],
  }, s, 'Agadir');
  const d = jourAnticipe(PLANNING, 'agadir', '2026-12-06', pharmacies, 'Agadir');
  assert.equal(d.date, '2026-12-07');
  assert.deepEqual(d.pharmacies.map((p) => p.nom).sort(), ['Pharmacie Alpha', 'Pharmacie Beta', 'Pharmacie Gamma Nouvelle']);
  assert.ok(!d.pharmacies.some((p) => p.nom === 'Pharmacie Omega'), 'hors planning (annuaires du jour seulement) : pas anticipée');
  assert.equal(d.pharmacies.find((p) => p.nom === 'Pharmacie Alpha').lat, 30.4);
  d.pharmacies[0].nom = 'modifiée';
  assert.notEqual(pharmacies[0].nom, 'modifiée', 'copie, la liste du jour n\'est pas touchée');
});

test('liste de demain : samedi matin = semaine qui finit (valable jusqu\'à 9 h)', () => {
  const s = semaineDuPlanning(PLANNING, 'agadir', '2026-12-11');
  const { pharmacies } = avecPlanning({}, s, 'Agadir');
  const d = jourAnticipe(PLANNING, 'agadir', '2026-12-11', pharmacies, 'Agadir');
  assert.equal(d.date, '2026-12-12');
  assert.equal(d.pharmacies.length, 3);
});

test('liste de demain : nouvelle semaine déjà saisie, ou rien sans planning', () => {
  const p2 = { ...PLANNING, semaines: [{ du: '2026-12-12', au: '2026-12-19', agadir: [{ nom: 'Pharmacie Zeta', telephone: '0528777777' }] }] };
  const d = jourAnticipe(p2, 'agadir', '2026-12-11', [], 'Agadir');
  assert.deepEqual(d.pharmacies.map((p) => p.nom), ['Pharmacie Zeta']);
  assert.equal(jourAnticipe(PLANNING, 'agadir', '2026-12-12', [], 'Agadir'), null, 'aucune semaine saisie');
  assert.equal(jourAnticipe(null, 'agadir', '2026-12-06', [], 'Agadir'), null);
  assert.equal(jourAnticipe(PLANNING, 'inezgane', '2026-12-06', [], 'Inezgane'), null, 'ville absente du planning');
});

test('ajouterJours : passe les fins de mois et d\'année', () => {
  assert.equal(ajouterJours('2026-12-31', 1), '2027-01-01');
  assert.equal(ajouterJours('2026-11-30', 1), '2026-12-01');
});

test('sans planning : rien ne change', () => {
  const entree = { pharmacies: [{ nom: 'X' }], aConfirmer: [{ nom: 'Y' }] };
  const r = avecPlanning(entree, null, 'Agadir');
  assert.deepEqual([r.pharmacies, r.aConfirmer], [entree.pharmacies, entree.aConfirmer]);
});

test('data/garde-semaine.json (saisie manuelle) est cohérent', async () => {
  const { readFile } = await import('node:fs/promises');
  const p = JSON.parse(await readFile(new URL('../data/garde-semaine.json', import.meta.url), 'utf8'));
  for (const s of p.semaines) {
    assert.equal(new Date(s.du + 'T12:00:00Z').getUTCDay(), 6, `${s.du} doit être un samedi`);
    assert.equal((new Date(s.au) - new Date(s.du)) / 864e5, 7, `${s.du} → ${s.au} : 7 jours`);
    for (const v of ['agadir', 'inezgane', 'ait-melloul']) {
      for (const e of s[v] || []) {
        assert.match(e.nom, /^Pharmacie \S/, `${v} : nom « ${e.nom} »`);
        assert.equal(String(e.telephone).replace(/\D/g, '').length, 10, `${v} : téléphone de ${e.nom}`);
        assert.ok(['Jour', 'Nuit', '24h/24', undefined].includes(e.garde), `${v} : garde de ${e.nom}`);
      }
    }
  }
});

test('positions vérifiées : remplacent ou ajoutent lat/lng (même téléphone)', () => {
  const liste = [
    { nom: 'Pharmacie A', telephone: '+212528321112', lat: 30.39095, lng: -9.538817 },
    { nom: 'Pharmacie B', telephone: '+212528242326', lat: null, lng: null },
    { nom: 'Pharmacie C', telephone: '+212528000000', lat: 30.1, lng: -9.1 },
  ];
  const notes = appliquerPositions(liste, [
    { telephone: '0528321112', lat: 30.3924369, lng: -9.5409375 },
    { telephone: '0528242326', lat: 30.3534618, lng: -9.4940889 },
  ]);
  assert.deepEqual([liste[0].lat, liste[0].lng], [30.3924369, -9.5409375]);
  assert.deepEqual([liste[1].lat, liste[1].lng], [30.3534618, -9.4940889]);
  assert.deepEqual([liste[2].lat, liste[2].lng], [30.1, -9.1]);
  assert.equal(notes.length, 2);
  assert.match(notes[1], /ajoutée/);
});

test('data/positions.json (saisie manuelle) est cohérent', async () => {
  const { readFile } = await import('node:fs/promises');
  const { positions } = JSON.parse(await readFile(new URL('../data/positions.json', import.meta.url), 'utf8'));
  const vus = new Set();
  for (const x of positions) {
    assert.match(x.nom, /^Pharmacie /, x.nom);
    assert.match(x.telephone, /^05\d{8}$/, x.nom);
    assert.ok(!vus.has(x.telephone), 'téléphone en double : ' + x.telephone);
    vus.add(x.telephone);
    // Région Agadir – Inezgane – Aït Melloul (garde-fou contre une faute de frappe)
    assert.ok(x.lat > 30.2 && x.lat < 30.6 && x.lng > -9.8 && x.lng < -9.3, x.nom + ' hors région');
    assert.ok(x.verifie && /^\d{4}-\d{2}-\d{2}$/.test(x.le), x.nom);
  }
});
