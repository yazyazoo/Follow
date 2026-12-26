const dateOnly = new Intl.DateTimeFormat('it-IT', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
const runDate = new Intl.DateTimeFormat('it-IT', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Rome'});
const dateTime = new Intl.DateTimeFormat('it-IT', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Rome'});
const italyDay = new Intl.DateTimeFormat('en-CA', {year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Rome'});
const list = document.querySelector('#follows');
const feedback = document.querySelector('#feedback');
const template = document.querySelector('#follow-template');
const states = {
  active: ['Attivo', 'available'],
  waiting_emby: ['Attesa Emby', 'scheduled'],
  completed: ['Completato', 'available'],
  error: ['In errore', 'error'],
  disabled: ['Disattivato', 'unknown']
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
  row.append(element('strong', source.siteId || 'Sorgente'));
  const variant = [source.quality, source.videoCodec].filter(Boolean).join(' · ');
  if (variant) row.append(element('span', variant, 'source-meta'));
  const article = safeLink(source.articleUrl);
  const landing = safeLink(source.landingUrl);
  const links = article && article === landing
    ? [['Articolo e landing', article]]
    : [['Articolo', article], ['Landing', landing]];
  const group = element('span', null, 'source-links');
  for (const [label, href] of links) {
    if (!href) continue;
    const link = element('a', label);
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    group.append(link);
  }
  if (group.childElementCount) row.append(group);
  return row;
}

function runId(root, run) {
  return `run-${root.rootWorkflowId}-${run.runNumber}`;
}

function runRow(root, run) {
  const row = element('li');
  row.id = runId(root, run);
  row.append(element('strong', `Run ${run.runNumber}`),
    element('span', `${run.workflowId === root.rootWorkflowId ? 'Workflow radice' : 'Workflow'} ${run.workflowId}`, 'run-meta'),
    element('span', `${run.rarCount} RAR`, 'run-meta'));
  if (!run.episodes?.length && run.startedAt) row.append(time(run.startedAt, runDate));
  return row;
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

function downloadCell(root, row) {
  const cell = element('td');
  if (row.run) {
    const link = element('a', `Run ${row.run.runNumber}`);
    link.href = `#${encodeURIComponent(runId(root, row.run))}`;
    cell.append(link);
    if (row.run.startedAt) {
      const start = element('span', 'Avvio ', 'download-meta');
      start.append(time(row.run.startedAt, runDate));
      cell.append(start);
    }
  }
  if (row.confirmed) cell.append(element('span', 'In Emby', 'download-meta download-confirmed'));
  if (!cell.childNodes.length) cell.textContent = '—';
  return cell;
}

function episodeRow(root, episode) {
  const row = element('tr');
  const season = String(root.seasonNumber).padStart(2, '0');
  const number = String(episode.number).padStart(2, '0');
  const name = element('th', `S${season}E${number}`);
  name.scope = 'row';
  const date = element('td');
  date.append(time(episode.episode?.date, dateOnly));
  const [label, tone] = episode.state;
  const state = element('td');
  state.append(element('span', label, tone ? `tv-badge ${tone}` : null));
  row.append(name, date, state, downloadCell(root, episode));
  return row;
}

function renderCalendar(card, root, runs) {
  const present = new Set(root.embyCoverage?.episodes || []);
  const rows = calendarEpisodes(root, runs, present, italyDay.format(new Date()));
  const table = card.querySelector('.tv-table');
  table.hidden = rows.length === 0;
  card.querySelector('.calendar-empty').hidden = rows.length !== 0;
  table.tBodies[0].append(...rows.map(row => episodeRow(root, row)));

  if (root.lastCalendarCheckAt) {
    const checked = card.querySelector('.calendar-check');
    checked.hidden = false;
    checked.append('Ultima verifica · ', time(root.lastCalendarCheckAt));
  }

  if (!rows.length) return;
  const available = rows.filter(row => row.state[1] === 'available').length;
  const scheduled = rows.filter(row => row.state[1] === 'scheduled').length;
  card.querySelector('.tv-stats').hidden = false;
  card.querySelector('.episode-count').textContent = rows.length;
  card.querySelector('.available-count').textContent = available;
  card.querySelector('.scheduled-count').textContent = scheduled;
  card.querySelector('.tv-progress').hidden = !available && !scheduled;
  for (const [selector, count] of [['.tv-progress-released', available], ['.tv-progress-upcoming', scheduled]]) {
    const segment = card.querySelector(selector);
    segment.hidden = count === 0;
    segment.style.width = `${count / rows.length * 100}%`;
  }
}

function renderActions(card, root) {
  const enabled = root.followEnabled;
  const active = enabled && root.status === 'active';
  const waiting = enabled && root.status === 'waiting_emby';
  const actions = card.querySelectorAll('button[data-action]');
  for (const button of actions) {
    switch (button.dataset.action) {
      case 'check-sites': button.hidden = !active; break;
      case 'check-emby': button.hidden = !waiting; break;
      case 'update-calendar': button.hidden = !active && !waiting; break;
      case 'resume': button.hidden = !enabled || root.status !== 'error'; break;
      case 'toggle':
        button.textContent = enabled ? 'Disabilita' : 'Abilita';
        button.dataset.enabled = String(!enabled);
        break;
    }
  }
}

function render(root, open) {
  const card = template.content.firstElementChild.cloneNode(true);
  card.id = `follow-${root.rootWorkflowId}`;
  card.dataset.rootWorkflowId = root.rootWorkflowId;
  card.open = open ?? Boolean(root.lastError);
  card.querySelector('h2').textContent = `${root.title || 'Serie'} — Stagione ${root.seasonNumber}`;
  const [label, tone] = states[root.followEnabled ? root.status : 'disabled'] || [root.status, 'unknown'];
  const state = card.querySelector('.state');
  state.textContent = label;
  state.classList.add(tone);
  if (root.lastError) {
    const error = card.querySelector('.follow-error');
    error.hidden = false;
    error.textContent = [root.lastError.phase, root.lastError.detail].filter(Boolean).join(' · ');
  }
  const inEmby = root.status === 'waiting_emby';
  const due = inEmby ? root.nextEmbyCheckAt : root.status === 'active' ? root.nextSiteCheckAt : null;
  if (root.followEnabled && due) {
    const next = card.querySelector('.next-check');
    next.hidden = false;
    next.append(inEmby ? 'Scadenza controllo Emby · ' : 'Scadenza controllo siti · ', time(due));
  }
  const runs = [...(root.runs || [])].sort((a, b) => a.runNumber - b.runNumber);
  const sources = (root.sources || []).map(sourceRow);
  card.querySelector('.sources').append(...(sources.length ? sources : [element('li', 'Nessuna sorgente')]));
  card.querySelector('.runs').append(...(runs.length ? runs.map(run => runRow(root, run)) : [element('li', 'Nessun run')]));
  renderCalendar(card, root, runs);
  renderActions(card, root);
  return card;
}

async function load() {
  const response = await fetch('/webui/api/follows', {headers: {accept: 'application/json'}});
  if (!response.ok) throw new Error('Impossibile caricare i Follow');
  const roots = await response.json();
  const open = new Map([...list.children].map(card => [card.dataset.rootWorkflowId, card.open]));
  list.replaceChildren(...roots.map(root => render(root, open.get(root.rootWorkflowId))));
  feedback.hidden = roots.length !== 0;
  feedback.textContent = 'Nessun Follow registrato.';
}

list.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const card = button.closest('.follow-card');
  const id = encodeURIComponent(card.dataset.rootWorkflowId);
  const {action, state, enabled} = button.dataset;
  const toggle = action === 'toggle';
  const options = {
    method: toggle ? 'PATCH' : 'POST',
    headers: {'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/json'}
  };
  if (toggle) options.body = JSON.stringify({follow_enabled: enabled === 'true'});
  if (action === 'resume') options.body = JSON.stringify({state});

  list.querySelectorAll('button').forEach(control => { control.disabled = true; });
  let message = 'Azione completata.';
  let failed = false;
  try {
    const suffix = toggle ? '' : `/${action}`;
    const response = await fetch(`/webui/api/follows/${id}${suffix}`, options);
    if (!response.ok) throw new Error(response.status === 409 ? 'Follow già in esecuzione.' : 'Azione non riuscita.');
    const {result} = await response.json();
    if (result === 'skipped') message = 'Azione non disponibile per lo stato attuale.';
    if (result === 'error') {
      message = action === 'update-calendar' ? 'Aggiornamento JustWatch non riuscito.' : 'Azione non riuscita.';
      failed = true;
    }
    await load();
  } catch (error) {
    message = error.message;
    failed = true;
  } finally {
    list.querySelectorAll('button').forEach(control => { control.disabled = false; });
    const updatedCard = document.getElementById(card.id);
    if (updatedCard) {
      const status = updatedCard.querySelector('.action-feedback');
      status.hidden = false;
      status.classList.toggle('error', failed);
      status.textContent = message;
      if (updatedCard !== card && updatedCard.open) {
        const controls = [...updatedCard.querySelectorAll('button')];
        const control = controls.find(candidate =>
          !candidate.hidden && candidate.dataset.action === action && candidate.dataset.state === state);
        (control || updatedCard.querySelector('summary')).focus();
      }
    }
  }
});

load().catch(error => { feedback.textContent = error.message; });
