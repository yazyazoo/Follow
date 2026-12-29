const dateOnly = new Intl.DateTimeFormat('it-IT', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
const runDate = new Intl.DateTimeFormat('it-IT', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Rome'});
const dateTime = new Intl.DateTimeFormat('it-IT', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Rome'});
const italyLocalTime = new Intl.DateTimeFormat('sv-SE', {year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Rome'});
const italyDay = new Intl.DateTimeFormat('en-CA', {year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Rome'});
const list = document.querySelector('#follows');
const feedback = document.querySelector('#feedback');
const template = document.querySelector('#follow-template');
const states = {
  active: ['Attivo', 'available', 'Il follow attende il prossimo controllo dei siti.'],
  site_timeout: ['In timeout', 'scheduled', 'I controlli automatici dei siti sono in attesa della scadenza indicata.'],
  scanning_sites: ['Scansione siti', 'scheduled', 'Follow sta cercando nuovi link nelle sorgenti.'],
  waiting_emby: ['Attesa Emby', 'scheduled', 'Un run è partito. Follow attende che gli episodi risultino presenti in Emby.'],
  checking_emby: ['Controllo Emby', 'scheduled', 'Follow sta verificando gli episodi in Emby.'],
  completed: ['Completato', 'available', 'Follow ha confermato in Emby gli episodi richiesti per la stagione.'],
  error: ['In errore', 'error', 'I controlli sono sospesi. Apri la scheda per leggere la causa tecnica.'],
  disabled: ['Disattivato', 'unknown', 'I controlli per questo follow sono disabilitati.']
};

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function time(value, formatter = dateTime) {
  if (!value) return element('span', '—');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return element('span', '—');
  const node = element('time', formatter.format(date));
  node.dateTime = value;
  return node;
}

function safeLink(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function sourceRow(source) {
  const row = element('li');
  const heading = element('div', null, 'source-heading');
  heading.append(element('strong', source.siteId || 'Sorgente'));
  const variant = [source.quality, source.videoCodec].filter(Boolean).join(' · ');
  if (variant) heading.append(element('span', variant, 'source-meta'));
  const links = element('dl', null, 'source-addresses');
  for (const [label, raw] of [['Articolo', source.articleUrl], ['Landing', source.landingUrl]]) {
    const href = safeLink(raw);
    const address = element('dd');
    if (href) {
      const link = element('a', href);
      link.href = href;
      link.title = label === 'Articolo' ? 'Apri l’articolo della sorgente in una nuova scheda.'
        : 'Apri la pagina da cui Follow legge i link in una nuova scheda.';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      address.append(link);
    } else address.textContent = '—';
    links.append(element('dt', label), address);
  }
  row.append(heading, links);
  return row;
}

function episodeCode(seasonNumber, episodeNumber) {
  return 'S' + String(seasonNumber).padStart(2, '0') + 'E' + String(episodeNumber).padStart(2, '0');
}

function calendarState(episode, today) {
  if (episode?.available) return ['Disponibile', 'available'];
  if (episode?.date >= today) return ['Programmato', 'scheduled'];
  if (episode?.date) return ['Non disponibile', 'unknown'];
  return episode ? ['Senza data', 'unknown'] : ['—', null];
}

function calendarEpisodes(root, runs, present, today) {
  const rows = new Map();
  for (let number = 1; number <= root.expectedEpisodeCount; number++) rows.set(number, {});
  for (const episode of root.episodeSchedule || []) rows.set(episode.episodeNumber, {episode});
  for (const number of present) if (!rows.has(number)) rows.set(number, {});
  for (const run of runs) {
    for (const number of run.episodes || []) {
      rows.set(number, {...rows.get(number), run});
    }
  }
  return [...rows].sort(([left], [right]) => left - right).map(([number, record]) => ({
    number, ...record, confirmed: present.has(number), state: calendarState(record.episode, today)
  }));
}

function downloadCell(row) {
  const cell = element('td');
  cell.append(element('span', 'Scaricato', 'cell-label'));
  if (!row.run) { cell.classList.add('download-empty'); cell.append('—'); return cell; }
  const summary = element('span', null, 'run-summary');
  summary.append(element('strong', 'Run ' + row.run.runNumber), ' -- Workflow ' + row.run.workflowId);
  if (row.run.startedAt) summary.append(' -- Avvio ', time(row.run.startedAt, runDate));
  cell.append(summary);
  return cell;
}

function embyCell(root, row) {
  const cell = element('td', null, 'emby-cell');
  cell.append(element('span', 'Emby', 'cell-label'));
  const checked = Array.isArray(root.embyCoverage?.episodes);
  let result = ['—', 'Senza verifica Emby', 'unknown'];
  if (checked) result = row.confirmed ? ['✓', 'Presente in Emby', 'yes'] : ['✕', 'Assente in Emby all’ultima verifica', 'no'];
  const icon = element('span', result[0], 'emby-symbol emby-' + result[2]);
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', result[1]);
  icon.title = result[1];
  cell.append(icon);
  return cell;
}
function episodeRow(root, episode) {
  const row = element('tr');
  row.setAttribute('role', 'row');
  const name = element('th', episodeCode(root.seasonNumber, episode.number));
  name.scope = 'row';
  const date = element('td');
  date.append(element('span', 'Data JW', 'cell-label'), time(episode.episode?.date, dateOnly));
  const [label, tone] = episode.state;
  const state = element('td');
  state.append(element('span', label, tone ? `tv-badge ${tone}` : null));
  row.append(name, date, state, downloadCell(episode), embyCell(root, episode));
  return row;
}

function renderProgress(card, root, submitted, present) {
  const total = root.expectedEpisodeCount || 0;
  const badge = card.querySelector('.episode-progress');
  badge.textContent = submitted.length + ' / ' + (total || '—') + ' episodi';
  badge.title = 'Episodi unici assegnati ai run sul totale previsto per la stagione.';

  const bar = card.querySelector('.episode-bar');
  bar.hidden = !total;
  card.querySelector('.episode-legend').hidden = !total;
  if (!total) return;
  const confirmed = submitted.filter(number => present.has(number)).length;
  const parts = [
    ['confirmed', 'Confermati in Emby', confirmed],
    ['pending', 'Inviati, da confermare', submitted.length - confirmed],
    ['unsent', 'Da inviare', Math.max(0, total - submitted.length)]
  ];
  bar.replaceChildren(...parts.filter(([, , count]) => count > 0).map(([kind, , count]) => {
    const segment = element('span', null, 'segment-' + kind);
    segment.style.flexGrow = String(count);
    return segment;
  }));
  const description = parts.map(([, label, count]) => label + ': ' + count).join(' · ');
  bar.title = description;
  bar.setAttribute('aria-label', description);
}

function renderEpisodes(card, root, runs, submitted) {
  const present = new Set(root.embyCoverage?.episodes || []);
  renderProgress(card, root, submitted, present);
  const rows = calendarEpisodes(root, runs, present, italyDay.format(new Date()));
  const table = card.querySelector('.tv-table');
  table.hidden = rows.length === 0;
  card.querySelector('.calendar-empty').hidden = rows.length !== 0;
  table.tBodies[0].replaceChildren(...rows.map(row => episodeRow(root, row)));

  if (root.lastCalendarCheckAt) {
    const checked = card.querySelector('.calendar-check');
    checked.hidden = false;
    checked.replaceChildren('Ultima verifica · ', time(root.lastCalendarCheckAt));
  }
}

function renderActions(card, root) {
  const enabled = root.followEnabled;
  const active = enabled && root.status === 'active';
  const waiting = enabled && root.status === 'waiting_emby';
  card.querySelector('[data-action="check-sites"]').disabled = !active;
  card.querySelector('[data-action="check-emby"]').disabled = !waiting;
  card.querySelector('[data-action="update-calendar"]').disabled = !active && !waiting;
  card.querySelector('[data-action="resume"]').disabled = !enabled || root.status !== 'error';
  const toggle = card.querySelector('[data-action="toggle"]');
  toggle.textContent = enabled ? 'Disabilita' : 'Abilita';
  toggle.dataset.enabled = String(!enabled);
  toggle.title = enabled ? 'Sospende i controlli e conserva i run di questo follow.' : 'Riabilita i controlli di questo follow.';
}

function errorDetails(container, failure) {
  const {attempts, diagnostic} = failure.context || {};
  const message = diagnostic?.message || '';
  const occupied = diagnostic?.code === 'PROFILE_IN_USE' || failure.detail === 'browser_profile_in_use';
  const closed = /Target page, context or browser has been closed/i.test(message);
  let cause = message || 'Causa tecnica non registrata';
  if (occupied) cause = 'Il profilo Brave è già in uso.';
  else if (closed && diagnostic.stage === 'launch') cause = 'Brave si è chiuso all’avvio, prima di leggere la landing.';
  const heading = element('p');
  heading.append(element('strong', 'Causa tecnica'), document.createTextNode(' · ' + cause));
  const fields = element('dl', null, 'error-diagnostics');
  const stage = diagnostic?.stage === 'launch' ? 'Avvio di Brave' : diagnostic?.stage;
  const count = Number.isInteger(attempts) && attempts > 0 ? String(attempts) : '—';
  for (const [label, value] of [['Fase', stage], ['Tentativi effettivi', count], ['Codice', failure.detail]]) {
    if (!value) continue;
    const field = element('div');
    field.append(element('dt', label), element('dd', value));
    fields.append(field);
  }
  if (failure.at) {
    const field = element('div');
    const when = element('dd');
    when.append(time(failure.at));
    field.append(element('dt', 'Ultimo errore'), when);
    fields.append(field);
  }
  container.append(heading, fields);
  container.hidden = false;
}

function showCustomWait(form) {
  const custom = form.elements.siteWait.value === 'custom';
  form.querySelector('.custom-wait').hidden = !custom;
  form.elements.customDays.disabled = !custom;
}

function renderSiteWait(card, days) {
  const form = card.querySelector('.site-wait-form');
  const select = form.elements.siteWait;
  select.value = String(days);
  if (!select.value) {
    select.value = 'custom';
    form.elements.customDays.value = days;
  }
  showCustomWait(form);
}

function siteCheckFromUtc(day, clock) {
  const local = day + ' ' + clock;
  const guess = Date.parse(day + 'T' + clock + 'Z');
  if (!Number.isFinite(guess)) return null;
  const shift = Date.parse(italyLocalTime.format(guess).replace(' ', 'T') + 'Z') - guess;
  const instant = new Date(guess - shift);
  return italyLocalTime.format(instant) === local ? instant.toISOString() : null;
}

function renderSiteCheckFrom(card, at) {
  const form = card.querySelector('.site-check-from-form');
  const saved = at || '';
  if (form.dataset.savedAt === saved || form.matches(':focus-within')) return;
  form.dataset.savedAt = saved;
  const [day, clock] = saved ? italyLocalTime.format(new Date(saved)).split(' ')
    : ['', form.elements.clock.defaultValue];
  const input = form.elements.day;
  if (input._flatpickr) input._flatpickr.setDate(day, false);
  else input.value = day;
  form.elements.clock.value = clock;
  form.querySelector('button[value="clear"]').hidden = !saved;
}

function renderStatus(card, root) {
  const phase = root.displayStatus ?? (root.followEnabled ? root.status : 'disabled');
  const [label, tone, explanation] = states[phase] || [root.status, 'unknown', ''];
  const state = card.querySelector('.state');
  state.textContent = label;
  state.className = 'state tv-badge ' + tone;
  state.title = explanation;
  const headerDue = card.querySelector('.site-timeout-next');
  headerDue.hidden = phase !== 'site_timeout' || !root.nextSiteCheckAt;
  if (!headerDue.hidden) headerDue.replaceChildren('Siti · ', time(root.nextSiteCheckAt));

  const inEmby = root.status === 'waiting_emby';
  const due = inEmby ? root.nextEmbyCheckAt : root.status === 'active' ? root.nextSiteCheckAt : null;
  const next = card.querySelector('.next-check');
  next.hidden = !root.followEnabled || !due || !headerDue.hidden;
  if (!next.hidden) {
    next.replaceChildren(inEmby ? 'Scadenza controllo Emby · ' : 'Scadenza controllo siti · ', time(due));
    next.title = 'Scadenza del prossimo controllo automatico in ora italiana.';
  }
  renderSiteCheckFrom(card, root.siteCheckFromAt);
}

const coverageRequests = new Map();

async function loadCoverage(card, root, runs, submitted) {
  const key = JSON.stringify([root.rootWorkflowId, runs.at(-1)?.workflowId]);
  let request = coverageRequests.get(key);
  if (!request) {
    request = apiRequest('/follows/' + encodeURIComponent(root.rootWorkflowId) + '/emby-coverage');
    coverageRequests.set(key, request);
  }
  try {
    const embyCoverage = await request;
    if (card.isConnected) renderEpisodes(card, {...root, embyCoverage}, runs, submitted);
  } catch {
    if (coverageRequests.get(key) === request) coverageRequests.delete(key);
    showFeedback(card.querySelector('.emby-coverage-feedback'), 'Impossibile verificare la copertura Emby.', true);
  }
}

function render(root, open) {
  const card = template.content.firstElementChild.cloneNode(true);
  card.id = `follow-${root.rootWorkflowId}`;
  card.dataset.rootWorkflowId = root.rootWorkflowId;
  card.open = open ?? Boolean(root.lastError);
  card.querySelector('h2').textContent = `${root.title || 'Serie'} — Stagione ${root.seasonNumber}`;
  renderStatus(card, root);
  const siteCheckForm = card.querySelector('.site-check-from-form');
  window.flatpickr(siteCheckForm.elements.day, {
    locale: 'it', disableMobile: true, altInput: true, altFormat: 'd/m/Y', ariaDateFormat: 'j F Y',
    onReady: (_days, _value, picker) => picker.calendarContainer.classList.add('follow-date-calendar'),
    onChange: days => {
      const clock = siteCheckForm.elements.clock;
      if (days.length && !clock.value) clock.value = clock.defaultValue;
    }
  });
  if (root.lastError) errorDetails(card.querySelector('.follow-error'), root.lastError);
  const runs = [...(root.runs || [])].sort((a, b) => a.runNumber - b.runNumber);
  const submitted = [...new Set(runs.flatMap(run => run.episodes || []))].sort((a, b) => a - b);
  card.querySelector('.submitted-episodes dd').textContent = submitted
    .map(number => episodeCode(root.seasonNumber, number)).join(', ') || '—';
  const sources = (root.sources || []).map(sourceRow);
  card.querySelector('.sources').append(...(sources.length ? sources : [element('li', 'Nessuna sorgente')]));
  renderEpisodes(card, root, runs, submitted);
  if (runs.length && !Array.isArray(root.embyCoverage?.episodes)) void loadCoverage(card, root, runs, submitted);
  renderActions(card, root);
  renderSiteWait(card, root.siteWaitDays);
  return card;
}

const api = "/webui/api";
const mutationHeaders = {'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/json'};

async function apiRequest(path, options) {
  const response = await fetch(api + path, options);
  if (!response.ok) throw new Error(response.status === 409
    ? 'Follow già in esecuzione.' : 'Richiesta non riuscita (HTTP ' + response.status + ').');
  return response.status === 204 ? null : response.json();
}

async function load() {
  const roots = await apiRequest('/follows');
  const open = new Map([...list.children].map(card => [card.dataset.rootWorkflowId, card.open]));
  for (const input of list.querySelectorAll('.site-check-from-form [name="day"]')) input._flatpickr?.destroy();
  list.replaceChildren(...roots.map(root => render(root, open.get(root.rootWorkflowId))));
  feedback.hidden = roots.length !== 0;
  feedback.textContent = 'Nessun Follow registrato.';
}

async function refreshStatuses() {
  try {
    if (document.hidden) return;
    const roots = await apiRequest('/follows/statuses', {signal: AbortSignal.timeout(4500)});
    for (const root of roots) {
      const card = document.getElementById('follow-' + root.rootWorkflowId);
      if (card) renderStatus(card, root);
    }
  } catch {
    // Keep the last known state until the next refresh.
  } finally {
    setTimeout(refreshStatuses, 5000);
  }
}

function showFeedback(target, message, error = false) {
  target.classList.toggle('error', error);
  target.textContent = message;
  target.hidden = false;
}

list.addEventListener('change', event => {
  if (event.target.name === 'siteWait') showCustomWait(event.target.form);
});

list.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.matches('.site-wait-form')) return;
  event.preventDefault();
  const card = form.closest('.follow-card');
  const selected = form.elements.siteWait.value;
  const days = selected === 'custom' ? form.elements.customDays.valueAsNumber : Number(selected);
  const status = form.querySelector('.wait-feedback');
  if (!Number.isFinite(days) || days <= 0) {
    showFeedback(status, 'Inserisci un numero di giorni maggiore di zero.', true);
    return;
  }
  const save = form.querySelector('button');
  save.disabled = true;
  try {
    const id = encodeURIComponent(card.dataset.rootWorkflowId);
    await apiRequest('/follows/' + id + '/site-wait', {method: 'PATCH', headers: mutationHeaders,
      body: JSON.stringify({days})});
    await load();
    const updatedCard = document.getElementById(card.id);
    if (updatedCard) showFeedback(updatedCard.querySelector('.wait-feedback'), 'Attesa salvata.');
  } catch (error) {
    showFeedback(status, error.message, true);
  } finally {
    save.disabled = false;
  }
});

list.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.matches('.site-check-from-form')) return;
  event.preventDefault();
  const clearing = event.submitter?.value === 'clear';
  const at = clearing ? null : siteCheckFromUtc(form.elements.day.value, form.elements.clock.value);
  const feedback = form.querySelector('.site-check-from-feedback');
  if (!clearing && !at) {
    showFeedback(feedback, 'Scegli una data e un orario validi in Italia.', true);
    return;
  }
  const card = form.closest('.follow-card');
  const buttons = [...form.querySelectorAll('button')];
  buttons.forEach(button => { button.disabled = true; });
  try {
    const id = encodeURIComponent(card.dataset.rootWorkflowId);
    await apiRequest('/follows/' + id + '/site-check-from', {method: 'PATCH', headers: mutationHeaders,
      body: JSON.stringify({at})});
    await load();
    const updated = document.getElementById(card.id)?.querySelector('.site-check-from-feedback');
    if (updated) showFeedback(updated, clearing ? 'Data annullata.' : 'Data salvata.');
  } catch (error) {
    showFeedback(feedback, error.message, true);
  } finally { buttons.forEach(button => { button.disabled = false; }); }
});

list.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const card = button.closest('.follow-card');
  const action = button.dataset.action;
  if (action === 'resume') {
    const choices = card.querySelector('.resume-options');
    choices.hidden = !choices.hidden;
    button.setAttribute('aria-expanded', String(!choices.hidden));
    return;
  }
  const removing = action === 'remove';
  const toggling = action === 'toggle';
  if (removing && !window.confirm('Rimuovere dal database tutti i record di ' + card.querySelector('h2').textContent + ', inclusi tutti i run?')) return;

  const state = { 'resume-sites': 'active', 'resume-emby': 'waiting_emby' }[action];
  const suffix = removing || toggling ? '' : '/' + (state ? 'resume' : action);
  const path = '/follows/' + encodeURIComponent(card.dataset.rootWorkflowId) + suffix;
  const options = {method: removing ? 'DELETE' : toggling ? 'PATCH' : 'POST', headers: mutationHeaders};
  if (toggling) options.body = JSON.stringify({follow_enabled: button.dataset.enabled === 'true'});
  if (state) options.body = JSON.stringify({state});

  const controls = [...list.querySelectorAll('button:not(:disabled)')];
  controls.forEach(control => { control.disabled = true; });
  let message = 'Azione completata.';
  let failed = false;
  try {
    const data = await apiRequest(path, options);
    if (removing) message = 'Follow rimosso.';
    if (state && data?.result === state) {
      const next = state === 'active' ? 'Controlla siti ora' : 'Controlla Emby ora';
      message = 'Follow sbloccato. Usa «' + next + '» per avviare subito il controllo.';
    }
    if (data?.result === 'skipped') message = 'Azione non disponibile per lo stato attuale.';
    if (data?.result === 'error') {
      message = action === 'update-calendar' ? 'Aggiornamento JustWatch non riuscito.' : 'Azione non riuscita.';
      failed = true;
    }
    await load();
  } catch (error) {
    failed = true;
    message = error.message;
  } finally {
    controls.forEach(control => { control.disabled = false; });
    const updatedCard = document.getElementById(card.id);
    showFeedback(updatedCard?.querySelector('.action-feedback') || feedback, message, failed);
    if (updatedCard !== card && updatedCard?.open) updatedCard.querySelector('summary').focus();
  }
});

const logTime = new Intl.DateTimeFormat('it-IT', {timeZone: 'Europe/Rome',
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  second: '2-digit', fractionalSecondDigits: 3});
const logDialog = document.querySelector('#follow-log');
const logLevel = document.querySelector('#log-level');
const logSearch = document.querySelector('#log-search');
const logLines = document.querySelector('#log-lines');
const logFeedback = document.querySelector('#log-feedback');
let logEntries = [];
let currentLevel;

function setDisplayedLevel(level) {
  currentLevel = level;
  logLevel.value = level;
  logLevel.disabled = false;
}

function renderLog() {
  const filter = logSearch.value.trim().toLowerCase();
  const entries = logEntries.filter(entry => !filter || JSON.stringify(entry).toLowerCase().includes(filter));
  logLines.textContent = entries.map(({at, level, message, context}) => {
    const {output, ...details} = context || {};
    const description = Object.keys(details).length ? ' ' + JSON.stringify(details) : '';
    const header = logTime.format(new Date(at)) + '  ' + level + '  ' + message + description;
    const processOutput = (Array.isArray(output) ? output : []).map(line => '  ' + line.stream + '  ' + line.message);
    return [header, ...processOutput].join('\n');
  }).join('\n') || 'Nessuna riga.';
}

async function loadLog() {
  logEntries = [];
  logLines.textContent = 'Caricamento…';
  try {
    const {level, entries} = await apiRequest('/logs');
    setDisplayedLevel(level);
    logEntries = entries;
    renderLog();
  } catch { logLines.textContent = 'Impossibile leggere il log Follow.'; }
}

document.querySelector('#open-log').addEventListener('click', () => {
  logDialog.showModal();
  void loadLog();
});
document.querySelector('#refresh-log').addEventListener('click', loadLog);
logSearch.addEventListener('input', renderLog);
logLevel.addEventListener('change', async () => {
  logLevel.disabled = true;
  logFeedback.hidden = true;
  try {
    const result = await apiRequest('/log-level', {method: 'PATCH', headers: mutationHeaders,
      body: JSON.stringify({level: logLevel.value})});
    setDisplayedLevel(result.level);
  } catch {
    setDisplayedLevel(currentLevel);
    showFeedback(logFeedback, 'Impossibile cambiare il livello log.', true);
  }
});

apiRequest('/log-level').then(({level}) => setDisplayedLevel(level)).catch(() =>
  showFeedback(logFeedback, 'Impossibile leggere il livello log.', true));
load().then(() => setTimeout(refreshStatuses, 5000))
  .catch(() => showFeedback(feedback, 'Impossibile caricare i Follow.', true));
