(() => {
  const dialog = document.querySelector('#scraper-tests');
  const start = dialog.querySelector('#run-scraper-tests');
  const summary = dialog.querySelector('#scraper-test-feedback');
  const rows = dialog.querySelector('#scraper-test-results');
  const send = dialog.querySelector('#send-scraper-gemini');
  const pick = dialog.querySelector('#scraper-gemini-site');
  const geminiFeedback = dialog.querySelector('#scraper-gemini-feedback');
  const output = dialog.querySelector('#scraper-gemini-output');
  let poll;

  function render(status) {
    clearTimeout(poll);
    start.disabled = !status.configured || status.running;
    const message = !status.configured ? 'Campioni per i test ancora da configurare.'
      : status.error ? 'Impossibile completare il test. Controlla il file dei campioni.'
        : status.running ? 'Test in corso su Follow…'
          : status.results.length ? 'Test completato.' : '';
    showFeedback(summary, message, Boolean(status.error));
    rows.replaceChildren(...status.results.map(row => {
      const item = element('li');
      const detail = row.status === 'passed' ? row.links + ' link letti'
        : [row.stage, row.code, row.httpStatus && 'HTTP ' + row.httpStatus].filter(Boolean).join(' · ');
      const labels = {passed: 'OK', failed: 'Da verificare', skipped: 'Saltato'};
      const tones = {passed: 'available', failed: 'error', skipped: 'unknown'};
      item.append(element('strong', row.siteId), element('span', labels[row.status], 'tv-badge ' + tones[row.status]),
        element('span', detail, 'scraper-detail'));
      return item;
    }));
    const eligible = status.results.filter(row => row.canSendToGemini);
    const previousSite = pick.value;
    pick.replaceChildren(...eligible.map(row => {
      const option = element('option', row.siteId);
      option.value = row.siteId;
      return option;
    }));
    if (eligible.some(row => row.siteId === previousSite)) pick.value = previousSite;
    pick.hidden = eligible.length < 2;
    send.disabled = status.running || !eligible.length;
    send.title = !status.geminiConfigured ? 'Configura la chiave e il modello Gemini.'
      : eligible.length ? 'Invia a Gemini la diagnostica del parser per una proposta di correzione.'
        : 'Serve un errore di parsing con link candidati nel contenuto dell’articolo.';
    if (status.running && dialog.open) poll = setTimeout(loadStatus, 1500);
  }

  async function loadStatus() {
    try {
      render(await apiRequest('/scraper-tests'));
    } catch (error) {
      showFeedback(summary, error.message, true);
    }
  }

  document.querySelector('#open-scraper-tests').addEventListener('click', () => {
    dialog.showModal();
    void loadStatus();
  });
  dialog.addEventListener('close', () => clearTimeout(poll));
  start.addEventListener('click', async () => {
    start.disabled = true;
    output.hidden = true;
    geminiFeedback.hidden = true;
    try {
      render(await apiRequest('/scraper-tests', {method: 'POST', headers: mutationHeaders}));
    } catch (error) {
      await loadStatus();
      showFeedback(summary, error.message, true);
    }
  });
  send.addEventListener('click', async () => {
    const site = pick.value;
    if (!site || send.disabled) return;
    send.disabled = true;
    start.disabled = true;
    pick.disabled = true;
    output.hidden = true;
    showFeedback(geminiFeedback, 'Gemini sta preparando una proposta…');
    try {
      const result = await apiRequest('/scraper-tests/' + encodeURIComponent(site) + '/gemini',
        {method: 'POST', headers: mutationHeaders});
      output.textContent = result.suggestion;
      output.hidden = false;
      showFeedback(geminiFeedback, 'Proposta per ' + site + ' da rivedere.');
    } catch (error) {
      showFeedback(geminiFeedback, error.message, true);
    } finally {
      pick.disabled = false;
      await loadStatus();
    }
  });
})();
