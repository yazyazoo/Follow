const assert = require('node:assert/strict');
const test = require('node:test');

const {formatFollowActivated, formatFollowCompleted, formatFollowFailure, formatFollowRunStarted} =
  require('../src/application/notifications');

const root = {
  rootWorkflowId: '8247698', seasonNumber: 2,
  registration: {title: "Carl Hiaasen’s Bad Monkey", selectedQualities: ['1080p'], versions: [{
    quality: '1080p', videoCodec: 'HEVC/H.265', siteId: 'hditaliabits',
    articleUrl: 'https://hditaliabits.online/595705-carl-hiaasens-bad-monkey.html',
    deliveryPath: {lastUnlockedUrl: 'https://hditaliabits.online/595705-carl-hiaasens-bad-monkey.html'}
  }]}
};

test('keeps the approved TCS Follow failure notification schema', () => {
  assert.equal(formatFollowFailure({root, phase: 'landing', detail: 'landing_unavailable', context: {
    siteId: 'hditaliabits',
    articleUrl: root.registration.versions[0].articleUrl,
    landingUrl: root.registration.versions[0].articleUrl,
    attempts: 2
  }, diagnostic: {stage: 'Avvio di Brave', code: 'PROFILE_IN_USE',
    message: 'Failed to create a ProcessSingleton for your profile directory'}}), [
    '🔴 Follow bloccato', '',
    'Serie: Carl Hiaasen’s Bad Monkey — Stagione 2',
    'Workflow: 8247698',
    'Fase: Lettura della landing',
    'Sorgente: hditaliabits',
    'Articolo: https://hditaliabits.online/595705-carl-hiaasens-bad-monkey.html',
    'Landing: https://hditaliabits.online/595705-carl-hiaasens-bad-monkey.html',
    'Tentativi: 2',
    'Problema: TCS non è riuscito a leggere o interpretare la landing salvata.',
    'Errore: landing_unavailable',
    'Fase tecnica: Avvio di Brave',
    'Causa: Il profilo Brave è già in uso.',
    'Codice: PROFILE_IN_USE',
    'Azione: Apri la landing manualmente, controlla il dettaglio tecnico e verifica la sorgente selezionata.'
  ].join('\n'));
});

test('failure notification includes the HTTP response status when available', () => {
  const message = formatFollowFailure({root, phase: 'landing', detail: 'landing_temporarily_unavailable',
    context: {attempts: 3}, diagnostic: {stage: 'login', message: 'landing_temporarily_unavailable', httpStatus: 502}});
  assert.match(message, /^Tentativi: 3$/m);
  assert.match(message, /^Fase tecnica: login$/m);
  assert.match(message, /^Risposta HTTP: 502$/m);
});

test('activation waits for Emby instead of claiming acquisition', () => {
  assert.match(formatFollowActivated({root}),
    /Stato: registrazione ricevuta; in attesa della verifica Emby$/);
});

test('run notification preserves the schema without deriving episodes from RAR names', () => {
  const message = formatFollowRunStarted({root, run: {runNumber: 2, workflowId: '8248000',
    rarLinks: ['https://archive.example/Show.S02E03.part1.rar']},
  packages: [{quality: '1080p', links: ['https://archive.example/Show.S02E03.part1.rar']}]});
  assert.equal(message, [
    '🔵 Nuovo run Follow avviato', '',
    'Serie: Carl Hiaasen’s Bad Monkey — Stagione 2',
    'Run: 2',
    'Versioni: 1080p HEVC',
    'Articolo: https://hditaliabits.online/595705-carl-hiaasens-bad-monkey.html',
    'Landing: https://hditaliabits.online/595705-carl-hiaasens-bad-monkey.html',
    'Workflow: 8248000',
    'Nuovi archivi: 1',
    'Stato: workflow avviato; in attesa della verifica Emby'
  ].join('\n'));
  assert.doesNotMatch(message, /Episodi:/);
});

test('completion notification shows the verified episodes out of the TMDB season total', () => {
  assert.equal(formatFollowCompleted({root, expectedEpisodes: 10, qualities: ['1080p']}), [
    '✅ Follow completato', '',
    'Serie: Carl Hiaasen’s Bad Monkey — Stagione 2',
    'Episodi verificati in Emby: 10 su 10 previsti da TMDB',
    'Qualità complete: 1080p HEVC',
    'Stato: stagione completata; Follow conservato nello storico'
  ].join('\n'));
});
