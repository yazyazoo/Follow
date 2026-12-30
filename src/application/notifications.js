const generic = {
  phase: 'Elaborazione Follow',
  problem: 'TCS Follow si è fermato per un errore imprevisto.',
  action: 'Controlla il dettaglio tecnico e i log TCS, poi riconcilia il Follow manualmente.'
};

function normalizedText(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return text || fallback;
}

function encodedText(value, fallback, maximum) {
  const text = normalizedText(value, fallback);
  let encoded = '';
  for (const character of text) {
    const next = character === '&' ? '&amp;' : character === '<' ? '&lt;' : character === '>' ? '&gt;' : character;
    if (encoded.length + next.length > maximum - 1) return encoded + '…';
    encoded += next;
  }
  return encoded;
}

function seriesLine(root) {
  const title = encodedText(root?.registration?.title, 'Serie non disponibile', 800);
  const season = Number.isSafeInteger(root?.seasonNumber) && root.seasonNumber >= 0
    ? String(root.seasonNumber)
    : 'non disponibile';
  return `Serie: ${title} — Stagione ${season}`;
}

function qualitiesText(values, versions) {
  if (!Array.isArray(values)) return 'non disponibili';
  const qualities = [...new Set(values.filter(value => ['1080p', '2160p'].includes(value)))];
  if (!qualities.length) return 'non disponibili';
  const codecs = new Map((Array.isArray(versions) ? versions : []).flatMap(version =>
    qualities.includes(version?.quality) && typeof version?.videoCodec === 'string'
      ? [[version.quality, version.videoCodec === 'HEVC/H.265' ? 'HEVC'
        : version.videoCodec === 'AVC/H.264' ? 'H.264' : encodedText(version.videoCodec, '', 40)]] : []));
  return qualities.map(quality => codecs.get(quality) ? `${quality} ${codecs.get(quality)}` : quality).join(', ');
}

function integerText(value, minimum = 0) {
  return Number.isSafeInteger(value) && value >= minimum ? String(value) : 'non disponibili';
}

function episodeCode(season, episode) {
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}

function episodesLine(root) {
  const season = root?.seasonNumber;
  const values = root?.registration?.submittedEpisodes;
  if (!Number.isSafeInteger(season) || season < 0 || !Array.isArray(values)) return null;
  const episodes = [...new Set(values.filter(value => Number.isSafeInteger(value) && value > 0))]
    .sort((a, b) => a - b);
  if (!episodes.length) return null;
  const ranges = [];
  let start = episodes[0];
  let end = start;
  for (const episode of episodes.slice(1)) {
    if (episode === end + 1) {
      end = episode;
      continue;
    }
    ranges.push(start === end ? episodeCode(season, start)
      : `${episodeCode(season, start)}–${episodeCode(season, end)}`);
    start = end = episode;
  }
  ranges.push(start === end ? episodeCode(season, start)
    : `${episodeCode(season, start)}–${episodeCode(season, end)}`);
  return `Episodi: ${ranges.join(', ')}`;
}

function articleLines(root) {
  return [...new Set((root?.registration?.versions || [])
    .map(version => version?.articleUrl)
    .filter(url => typeof url === 'string' && url.length))]
    .map(url => `Articolo: ${encodedText(url, 'non disponibile', 1200)}`);
}

function landingLines(root) {
  return [...new Set((root?.registration?.versions || [])
    .map(version => version?.deliveryPath?.lastUnlockedUrl || version?.landingUrl)
    .filter(url => typeof url === 'string' && url.length))]
    .map(url => `Landing: ${encodedText(url, 'non disponibile', 1200)}`);
}

function landingContextLines(root) {
  const versions = Array.isArray(root?.registration?.versions) ? root.registration.versions : [];
  const lines = [];
  const seen = new Set();
  for (const version of versions) {
    const site = normalizedText(version?.siteId, 'non disponibile');
    const landing = normalizedText(version?.deliveryPath?.lastUnlockedUrl, 'non disponibile');
    const key = `${site}\n${landing}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`Sorgente: ${encodedText(site, 'non disponibile', 300)}`,
      `Landing: ${encodedText(landing, 'non disponibile', 1200)}`);
  }
  return lines;
}

function failureContextLines(root, context) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) return landingContextLines(root);
  const lines = [];
  if (context.siteId) lines.push(`Sorgente: ${encodedText(context.siteId, 'non disponibile', 300)}`);
  if (context.articleUrl) lines.push(`Articolo: ${encodedText(context.articleUrl, 'non disponibile', 1200)}`);
  if (context.landingUrl) lines.push(`Landing: ${encodedText(context.landingUrl, 'non disponibile', 1200)}`);
  if (Number.isSafeInteger(context.attempts) && context.attempts > 0) lines.push(`Tentativi: ${context.attempts}`);
  return lines.length ? lines : landingContextLines(root);
}

function failureCopy(phase, detail) {
  if (detail === 'TaskFlow client is not configured') return {
    phase: 'Configurazione TaskFlow',
    problem: 'TCS non può autenticarsi o collegarsi a TaskFlow.',
    action: 'Controlla TASKFLOW_BASE_URL, TASKFLOW_ADMIN_TOKEN e accesso a TaskFlow.'
  };
  if (phase === 'registration') return {
    phase: 'Registrazione',
    problem: 'La registrazione salvata non è valida.',
    action: 'Controlla sorgenti e qualità in JSpider; se necessario elimina e ricrea il Follow.'
  };
  if (phase === 'landing') {
    if (detail === 'article_read_timeout') return {
      phase: 'Lettura dell’articolo',
      problem: 'Lettura articolo scaduta dopo 60 secondi.',
      action: 'Apri l’articolo e controlla se il sito risponde.'
    };
    if (detail === 'article_links_not_visible') return {
      phase: 'Lettura dell’articolo',
      problem: 'Articolo aperto, ma link non visibili.',
      action: 'Controlla login e sblocco già eseguito nel primo run.'
    };
    if (detail === 'collector_no_archives') return {
      phase: 'Lettura della landing',
      problem: 'Landing letta, ma senza archivi supportati.',
      action: 'Controlla che contenga link Filestore o Terabytez.'
    };
    if (detail === 'collector_not_found') return {
      phase: 'Lettura dell’articolo',
      problem: 'Landing LFiCrypt o ControlC non trovata.',
      action: 'Controlla il collegamento presente nell’articolo.'
    };
    const http = /^landing_http_(\d{3})$/.exec(detail);
    if (http) return {
      phase: 'Lettura della landing',
      problem: http[1] === '403' ? 'Accesso alla landing negato (HTTP 403).'
        : `La landing ha risposto HTTP ${http[1]}.`,
      action: 'Apri la landing dalla seedbox e verifica il blocco HTTP.'
    };
    if (detail === 'landing_redirected') return {
      phase: 'Lettura della landing',
      problem: 'La landing ha reindirizzato verso un indirizzo diverso.',
      action: "Apri la landing dalla seedbox e controlla l'indirizzo finale."
    };
    if (detail === 'landing_challenge') return {
      phase: 'Lettura della landing',
      problem: 'La landing ha mostrato una verifica o protezione anti-bot.',
      action: 'Apri la landing dalla seedbox e completa la verifica manuale.'
    };
    if (detail === 'landing_no_archives') return {
      phase: 'Lettura della landing',
      problem: 'La landing si è aperta ma non contiene link agli archivi.',
      action: 'Apri la landing e verifica se i link sono presenti o sono cambiati.'
    };
    if (detail === 'site_unavailable') return {
      phase: 'Accesso al sito',
      problem: 'Il sito sorgente non è configurato o abilitato per il Follow.',
      action: 'Controlla il file credenziali e lo stato enabled/compatible del sito.'
    };
    if (detail === 'login_rejected') return {
      phase: 'Accesso al sito',
      problem: 'Sessione scaduta: nuovo login fallito.',
      action: 'Aggiorna le credenziali del sito e verifica manualmente che il login funzioni.'
    };
    if (detail === 'login_required') return {
      phase: 'Accesso al sito',
      problem: 'Il sito richiede un nuovo accesso o una verifica manuale.',
      action: "Apri il sito con lo stesso account, completa l'eventuale verifica e controlla la sessione salvata."
    };
    if (detail === 'browser_not_configured') return {
      phase: 'Browser Follow',
      problem: 'Brave non è configurato per il lettore Follow.',
      action: 'Imposta FOLLOW_BROWSER_EXECUTABLE_PATH con il percorso assoluto del binario Brave.'
    };
    if (detail === 'browser_diagnostics_enabled') return {
      phase: 'Browser Follow',
      problem: 'La diagnostica Playwright impedisce di avviare il browser con credenziali.',
      action: 'Disattiva DEBUG_FILE, PWDEBUG e i namespace Playwright in DEBUG, poi riavvia TCS.'
    };
    if (detail === 'brave_required') return {
      phase: 'Browser Follow',
      problem: "L'eseguibile configurato non è Brave.",
      action: 'Correggi FOLLOW_BROWSER_EXECUTABLE_PATH e verifica il binario configurato.'
    };
    if (detail === 'browser_update_failed') return {
      phase: 'Browser Follow',
      problem: 'Brave privato non è disponibile o non ha superato il controllo di aggiornamento.',
      action: 'Controlla i log TCS e il runtime Brave privato; correggi il problema prima di riprovare manualmente.'
    };
    if (detail === 'browser_profile_in_use' || detail === 'browser_profile_release_timeout') return {
      phase: 'Browser Follow',
      problem: 'Il profilo Brave è rimasto occupato durante i tentativi.',
      action: 'Controlla nei log quale processo usa ancora il profilo e riprova dopo la sua chiusura.'
    };
    if (detail === 'landing_temporarily_unavailable') return {
      phase: 'Lettura della landing',
      problem: 'La landing o il sito sorgente è temporaneamente indisponibile.',
      action: 'Apri la landing manualmente e verifica che sito e collector siano raggiungibili.'
    };
    if (detail === 'Follow link assigned to multiple qualities') return {
      phase: 'Preparazione pacchetti',
      problem: 'Lo stesso archivio è stato assegnato a più qualità.',
      action: "Controlla le landing selezionate e l'associazione tra qualità e pacchetti."
    };
    if (detail === 'invalid_landing') return {
      phase: 'Lettura della landing',
      problem: 'La landing salvata non è più valida o consentita.',
      action: 'Controlla sorgente e URL del collector; ricrea il Follow se la landing è obsoleta.'
    };
    return {
      phase: 'Lettura della landing',
      problem: 'TCS non è riuscito a leggere o interpretare la landing salvata.',
      action: 'Apri la landing manualmente, controlla il dettaglio tecnico e verifica la sorgente selezionata.'
    };
  }
  if (phase === 'template') {
    if (detail === 'TaskFlow root template is invalid') return {
      phase: 'Template TaskFlow',
      problem: 'Il workflow radice non contiene un template valido.',
      action: 'Controlla in TaskFlow il workflow radice e il suo creation_payload.'
    };
    return {
      phase: 'Lettura template TaskFlow',
      problem: 'TCS non è riuscito a leggere il workflow radice da TaskFlow.',
      action: 'Controlla disponibilità di TaskFlow e workflow radice prima di intervenire sul Follow.'
    };
  }
  if (phase === 'submission') return {
    phase: 'Invio a JDownloader',
    problem: "L'integrazione JDownloader non è disponibile o ha rifiutato i pacchetti.",
    action: "Controlla l'integrazione abilitata, la connessione a JDownloader e i pacchetti inviati."
  };
  if (phase === 'create') return {
    phase: 'Creazione workflow',
    problem: 'TaskFlow non ha confermato la creazione del workflow figlio.',
    action: 'Controlla TaskFlow e verifica se il workflow figlio esiste prima di ripetere manualmente.'
  };
  if (phase === 'start') return {
    phase: 'Avvio workflow',
    problem: "TaskFlow non ha confermato l'avvio del workflow figlio.",
    action: 'Controlla lo stato reale del workflow figlio prima di ripetere manualmente.'
  };
  if (phase === 'record') return {
    phase: 'Registrazione esecuzione',
    problem: 'Le operazioni esterne sono terminate, ma TCS non ha registrato il run.',
    action: 'Controlla workflow e pacchetti, poi riconcilia follow_runs senza ripetere Create o Start.'
  };
  if (phase === 'justwatch') return {
    phase: 'Controllo JustWatch',
    problem: 'JustWatch non ha restituito dati validi per la stagione seguita.',
    action: 'Controlla raggiungibilità di JustWatch e identità TMDB della serie.'
  };
  if (phase === 'emby') return {
    phase: 'Controllo Emby',
    problem: 'Emby non è configurato, non risponde o ha restituito dati non validi.',
    action: 'Controlla configurazione, connettività e metadati della stagione in Emby.'
  };
  if (phase === 'follow' && detail.startsWith('emby_')) return {
    phase: 'Verifica finale Emby',
    problem: 'Emby non è configurato, non risponde o ha restituito dati non validi.',
    action: 'Controlla configurazione, connettività e metadati della stagione in Emby.'
  };
  return generic;
}

function diagnosticLines(diagnostic) {
  if (!diagnostic || typeof diagnostic !== 'object' || Array.isArray(diagnostic)) return [];
  const stage = normalizedText(diagnostic.stage, 'non disponibile');
  const code = normalizedText(diagnostic.code, '');
  const rawMessage = normalizedText(diagnostic.message, 'nessun dettaglio');
  let cause = rawMessage.split(/\b(?:Browser logs|Call log):/i, 1)[0].trim();
  if (/Target page, context or browser has been closed/i.test(rawMessage)) {
    cause = 'Brave si è chiuso durante l’avvio.';
  } else if (/ProcessSingleton|profile.*(?:in use|locked)/i.test(rawMessage)) {
    cause = 'Il profilo Brave è già in uso.';
  } else if (/\btimeout|timed out/i.test(rawMessage)) {
    cause = `Tempo scaduto durante: ${stage}.`;
  } else {
    cause = cause.replace(/^(?:Error:\s*)?(?:browserType\.[^:]+:\s*)?/i, '').trim();
  }
  return [
    `Fase tecnica: ${encodedText(stage, 'non disponibile', 300)}`,
    `Causa: ${encodedText(cause, 'Errore senza dettaglio', 300)}`,
    ...(Number.isInteger(diagnostic.httpStatus) ? [`Risposta HTTP: ${diagnostic.httpStatus}`] : []),
    ...(code ? [`Codice: ${encodedText(code, '', 120)}`] : [])
  ];
}

function formatFollowFailure({root, phase, detail, context, diagnostic}) {
  const technicalDetail = normalizedText(detail, 'Errore senza dettaglio');
  const normalizedPhase = typeof phase === 'string' ? phase : '';
  const copy = failureCopy(normalizedPhase, technicalDetail);
  const workflow = encodedText(root?.rootWorkflowId, 'non disponibile', 640);
  return [
    '🔴 Follow bloccato',
    '',
    seriesLine(root),
    `Workflow: ${workflow}`,
    `Fase: ${copy.phase}`,
    ...(normalizedPhase === 'landing' ? failureContextLines(root, context) : []),
    `Problema: ${copy.problem}`,
    `Errore: ${encodedText(technicalDetail, 'Errore senza dettaglio', 1400)}`,
    ...diagnosticLines(diagnostic),
    `Azione: ${copy.action}`
  ].join('\n');
}

function formatFollowActivated({root}) {
  const episodes = episodesLine(root);
  return [
    '🟢 Follow attivato',
    '',
    seriesLine(root),
    'Run: 1',
    ...(episodes ? [episodes] : []),
    `Versioni: ${qualitiesText(root?.registration?.selectedQualities, root?.registration?.versions)}`,
    ...articleLines(root),
    ...landingLines(root),
    `Workflow radice: ${encodedText(root?.rootWorkflowId, 'non disponibile', 640)}`,
    'Stato: registrazione ricevuta; in attesa della verifica Emby'
  ].join('\n');
}

function formatFollowRunStarted({root, run, packages}) {
  return [
    '🔵 Nuovo run Follow avviato',
    '',
    seriesLine(root),
    `Run: ${integerText(run?.runNumber, 1)}`,
    `Versioni: ${qualitiesText(Array.isArray(packages) ? packages.map(item => item?.quality) : null,
      root?.registration?.versions)}`,
    ...articleLines(root),
    ...landingLines(root),
    `Workflow: ${encodedText(run?.workflowId, 'non disponibile', 640)}`,
    `Nuovi archivi: ${Array.isArray(run?.rarLinks) ? run.rarLinks.length : 'non disponibili'}`,
    'Stato: workflow avviato; in attesa della verifica Emby'
  ].join('\n');
}

function formatFollowCompleted({root, expectedEpisodes, qualities}) {
  const total = integerText(expectedEpisodes);
  return [
    '✅ Follow completato',
    '',
    seriesLine(root),
    `Episodi verificati in Emby: ${total} su ${total} previsti da TMDB`,
    `Qualità complete: ${qualitiesText(qualities, root?.registration?.versions)}`,
    'Stato: stagione completata; Follow conservato nello storico'
  ].join('\n');
}

module.exports = {describeFollowFailure: failureCopy, formatFollowActivated, formatFollowCompleted,
  formatFollowFailure, formatFollowRunStarted};
