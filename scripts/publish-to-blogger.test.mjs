import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.PG_NO_MAIN = '1';
const P = await import('./publish-to-blogger.mjs');

function donnees(jour) {
  return {
    ville: 'Agadir', exemple: false, genere_le: '2026-12-06T05:30:00Z', fuseau: 'Africa/Casablanca', heure_bascule: '00:00', aujourdhui: jour,
    jours: [{
      date: jour,
      pharmacies: [
        { nom: 'Pharmacie A', zone: 'Agadir', quartier: '', adresse: 'hay Al Houda', telephone: '+212500000001', garde: '24h/24', lat: 30.4, lng: -9.5, secteur: 'Al Houda' },
        { nom: 'Pharmacie B', zone: 'Agadir', quartier: '', adresse: 'bd X', telephone: '+212500000002', garde: 'Nuit', lat: 30.41, lng: -9.51, secteur: '' },
      ],
      a_confirmer: [{ nom: 'Pharmacie C', zone: 'Agadir', quartier: '', adresse: 'bd Y', telephone: '+212500000003', garde: '24h/24', lat: 30.42, lng: -9.52, secteur: '', sources: ['Telecontact'] }],
    }],
  };
}
const AUJ = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Casablanca' }).format(new Date());

test('rendu : quartier sur la carte, phrase par quartier, section à confirmer séparée', () => {
  const html = P.render(donnees(AUJ));
  assert.match(html, /<p class="pg-secteur">Quartier : Al Houda<\/p>/);
  assert.match(html, /Par quartier : Pharmacie A \(Al Houda\)\./);
  const [principal, ac] = html.split('<div class="pg-ac">');
  assert.ok(ac, 'section à confirmer présente');
  assert.ok(!principal.includes('Pharmacie C'), 'pas dans la liste principale');
  assert.match(ac, /Signalée par Telecontact uniquement/);
  assert.ok(!ac.includes('pg-btn-livrer'));
});

test('JSON-LD : horaires seulement pour 24h/24, rien pour les pharmacies à confirmer', () => {
  const ld = P.renderLd(donnees(AUJ));
  const g = JSON.parse(ld.replace(/^<script[^>]*>|<\/script>$/g, ''))['@graph'][1];
  assert.equal(g.numberOfItems, 2);
  const [a, b] = g.itemListElement.map((x) => x.item);
  assert.deepEqual(a.specialOpeningHoursSpecification, { '@type': 'OpeningHoursSpecification', opens: '00:00', closes: '23:59', validFrom: AUJ, validThrough: AUJ });
  assert.equal(b.specialOpeningHoursSpecification, undefined);
  assert.ok(!ld.includes('Pharmacie C'));
});

test('titre : nombre de pharmacies', () => {
  assert.equal(P.compteTitre([{ garde: '24h/24' }, { garde: '24h/24' }]), '2 ouvertes 24h/24');
  assert.equal(P.compteTitre([{ garde: '24h/24' }, { garde: 'Nuit' }]), '2 pharmacies');
  assert.equal(P.compteTitre([{ garde: '24h/24' }]), '1 ouverte 24h/24');
});

test('liste de la veille en secours : pas de section à confirmer', () => {
  const d = donnees('2000-01-01');
  d.jours[0].date = new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Casablanca' });
  const html = P.render(d);
  assert.match(html, /garde d'hier/);
  assert.ok(!html.includes('class="pg-ac"'));
});

test('à minuit, la liste écrite d\'avance la veille est affichée sans « pas encore publiée »', () => {
  const d = donnees(AUJ);
  d.jours[0].anticipe = true;
  d.jours[0].a_confirmer = [];
  d.jours.unshift({ date: new Date(Date.now() - 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Casablanca' }), pharmacies: [] });
  const html = P.render(d);
  assert.ok(!html.includes("garde d'hier"));
  assert.ok(!html.includes('pas encore publiée'));
  assert.match(html, /Pharmacie A/);
});

test('l\'entrée de demain ne remplace pas la liste du jour', () => {
  const d = donnees(AUJ);
  const demain = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Africa/Casablanca' });
  d.jours.push({ date: demain, anticipe: true, a_confirmer: [], pharmacies: [{ nom: 'Pharmacie Demain', zone: 'Agadir', quartier: '', adresse: '', telephone: '+212500000009', garde: '24h/24', lat: null, lng: null, secteur: '' }] });
  const html = P.render(d);
  assert.match(html, /Pharmacie A/);
  assert.ok(!html.includes('Pharmacie Demain'));
});

test('offre de livraison au-dessus de la liste, sans prix ni délai', () => {
  const html = P.render(donnees(AUJ));
  const i = html.indexOf('class="pg-livraison"'), j = html.indexOf('class="pg-resultats"');
  assert.ok(i > 0 && i < j, 'avant la liste');
  assert.match(html, /wa\.me\/212605577990\?text=Bonjour%20MOVO/);
  assert.ok(!/MAD|minutes/.test(html.slice(i, j)));
});

test('période : heure de vérification pour la liste du jour', () => {
  const html = P.render(donnees(AUJ));
  assert.match(html, /<p class="pg-periode">Garde du [^<]+ · liste vérifiée à \d\d:\d\d\.<\/p>/);
});

test('JSON-LD : page de type MedicalWebPage avec lastReviewed', () => {
  const ld = P.renderLd(donnees(AUJ));
  const w = JSON.parse(ld.replace(/^<script[^>]*>|<\/script>$/g, ''))['@graph'][0];
  assert.deepEqual(w['@type'], ['WebPage', 'MedicalWebPage']);
  assert.equal(w.lastReviewed, AUJ);
});

test('planning officiel : phrase de vérification et horaires de garde', () => {
  const d = donnees(AUJ);
  d.planning = { source: 'Planning officiel', url: 'https://example.org', du: '2026-12-05', au: '2026-12-12' };
  d.jours[0].pharmacies[1].horaires = '22h00–9h00';
  const html = P.render(d);
  assert.match(html, /<p class="pg-officiel">✅ Liste vérifiée avec le planning officiel [^<]*samedi 5 décembre, 13h, au samedi 12 décembre, 9h\)\.<\/p>/);
  assert.match(html, /Garde Nuit \(22h00–9h00\)/);
  assert.ok(!P.render(donnees(AUJ)).includes('pg-officiel'), 'sans planning : pas de phrase');
});

test('planning officiel : texte des sources adapté (FR, AR, EN)', () => {
  const d = donnees(AUJ);
  d.planning = { source: 'x', url: 'x', du: '2026-12-05', au: '2026-12-12' };
  assert.match(P.render(d), /Source principale : le planning officiel/);
  assert.match(P.renderAr(d), /المصدر الرئيسي: اللائحة الرسمية/);
  assert.match(P.renderEn(d), /Main source: the official on-call rota/);
  assert.match(P.render(donnees(AUJ)), /au moins deux sources/);
});
