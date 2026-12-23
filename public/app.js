function text(value) { return value == null || value === '' ? '—' : String(value); }
function item(label, value) { const row = document.createElement('div');
  const dt = document.createElement('dt'); dt.textContent = label;
  const dd = document.createElement('dd'); dd.textContent = text(value); row.append(dt, dd); return row; }
function list(target, values, format) {
  target.replaceChildren(...(values.length ? values.map(value => {
    const li = document.createElement('li'); li.textContent = format(value); return li;
  }) : [Object.assign(document.createElement('li'), {textContent: '—'})]));
}
async function load() {
  const response = await fetch('/webui/api/follows', {headers: {accept: 'application/json'}});
  if (!response.ok) throw new Error('Impossibile caricare i Follow');
  const roots = await response.json();
  const main = document.querySelector('#follows');
  const template = document.querySelector('#follow-template');
  main.replaceChildren(...roots.map(root => {
    const card = template.content.firstElementChild.cloneNode(true);
    card.dataset.rootWorkflowId = root.rootWorkflowId;
    card.querySelector('h2').textContent = `${root.title} — Stagione ${root.seasonNumber}`;
    card.querySelector('.state').textContent = root.status;
    card.querySelector('dl').append(item('Workflow radice', root.rootWorkflowId),
      item('Prossimo controllo siti', root.nextSiteCheckAt),
      item('Prossimo controllo Emby', root.nextEmbyCheckAt),
      item('Copertura Emby', root.embyCoverage?.episodes?.join(', ')));
    list(card.querySelector('.sources'), root.sources,
      source => `${source.quality} ${source.videoCodec || ''} — ${source.siteId}`);
    list(card.querySelector('.runs'), root.runs, run => {
      const episodes = (run.episodes || []).map(number => `E${String(number).padStart(2, '0')}`);
      return `Run ${run.runNumber} — workflow ${run.workflowId} — ${run.rarCount} RAR`
        + (episodes.length ? ` — ${episodes.join(', ')}` : '');
    });
    list(card.querySelector('.calendar'), root.episodeSchedule,
      episode => `E${episode.episodeNumber} — ${episode.date || 'data non disponibile'}${episode.available ? ' — disponibile' : ''}`);
    if (root.lastError) { const error = card.querySelector('.error'); error.hidden = false;
      error.textContent = `${root.lastError.phase}: ${root.lastError.detail}`; }
    const toggle = card.querySelector('[data-action="toggle"]');
    toggle.textContent = root.followEnabled ? 'Disabilita' : 'Abilita';
    toggle.dataset.enabled = String(!root.followEnabled);
    return card;
  }));
}
document.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const card = button.closest('article');
  const id = encodeURIComponent(card.dataset.rootWorkflowId);
  const action = button.dataset.action;
  button.disabled = true;
  try {
    const options = {method: action === 'toggle' ? 'PATCH' : 'POST',
      headers: {'x-requested-with': 'XMLHttpRequest', 'content-type': 'application/json'}};
    if (action === 'toggle') options.body = JSON.stringify({follow_enabled: button.dataset.enabled === 'true'});
    if (action === 'resume') options.body = JSON.stringify({state: button.dataset.state});
    const suffix = action === 'toggle' ? '' : `/${action}`;
    const response = await fetch(`/webui/api/follows/${id}${suffix}`, options);
    if (!response.ok) throw new Error(response.status === 409 ? 'Follow già in esecuzione' : 'Azione non riuscita');
    await load();
  } catch (error) { window.alert(error.message); }
  finally { button.disabled = false; }
});
load().catch(error => { document.querySelector('#follows').textContent = error.message; });
