# API HTTP di Follow

La WebUI e la sua API operatore sono pubblicate su `https://follow.redprimrose.mov`. L’API Bearer è disponibile sul percorso privato, con `http://127.0.0.1:3210` per i client sulla seedbox. Gli esempi usano ID di prova. I client operano via HTTP autenticato. Il backend è l’unico componente con accesso in scrittura a PostgreSQL. Anche la correzione degli episodi attesi, l’import e la rimozione passano dai rispettivi endpoint.

## Autenticazione

- `/api/follow/*` usa `Authorization: Bearer <token>`. Il token è condiviso con il client remoto.
- `/webui/api/*` usa Basic Auth con le credenziali dell’operatore. Le mutazioni richiedono anche `X-Requested-With: XMLHttpRequest`. Queste credenziali servono anche alla console di import.
- Usare `Content-Type: application/json` per i body JSON. Limiti di 256 KiB per il Bearer, di 32 KiB per l’API operatore e di 16 MiB per l’import storico. Le risposte dell’API operatore usano `Cache-Control: no-store`.

## API con Bearer

Il prefisso è `/api/follow`. Nelle rotte sotto `{root}` è il workflow del primo run.

| Metodo e percorso | Body | Risposta |
| --- | --- | --- |
| `POST /follows` | [Contratto del primo run](follow-registration.md) | `201` creata, `200` registrazione identica già presente. Stato con `created`. |
| `GET /follows` | — | `200`. Elenco degli stati. |
| `GET /follows/{root}` | — | `200`. Stato del Follow. |
| `PATCH /follows/{root}` | `{"follow_enabled":false}` | `200`. Stato aggiornato. |
| `DELETE /follows/{root}` | — | `204`. Elimina la radice e tutti i suoi run. |
| `POST /follows/{root}/check-sites` | — | `200`. `{rootWorkflowId,result}`. |
| `POST /follows/{root}/check-emby` | — | `200`. `{rootWorkflowId,result}`. |
| `POST /follows/{root}/update-calendar` | — | `200`. `{rootWorkflowId,result}`. |
| `POST /follows/{root}/resume` | `{"state":"active"}` oppure `{"state":"waiting_emby"}` | `200`. `{rootWorkflowId,result}`. |

Lo stato contiene `rootWorkflowId`, `followEnabled`, `status` e `lastError`. Gli stati sono `active`, `waiting_emby`, `error` e `completed`. `lastError` è `null` oppure un oggetto con `phase`, `detail`, `at` e, quando disponibile, `context`.

Credenziali assenti o errate danno `401 unauthorized`. Una radice assente dà `404 follow_not_found` per lettura, attivazione, disattivazione e cancellazione. Le azioni restituiscono `skipped` se la radice è assente o il suo stato non consente l’azione. Gli errori della registrazione e i conflitti sono descritti nel [contratto del primo run](follow-registration.md).

## API operatore con Basic Auth

Il prefisso è `/webui/api`.

| Metodo e percorso | Body | Risposta |
| --- | --- | --- |
| `GET /follows` | — | `200`. Dati di tutte le schede Follow. |
| `GET /follows/statuses` | — | `200`. Stati e scadenze delle schede, per aggiornare i badge senza interrogare Emby. |
| `GET /follows/{root}/emby-coverage` | — | `200`. `{episodes}` nelle qualità selezionate. Lettura Emby senza modifiche al run. `502` se Emby non risponde correttamente. |
| `PATCH /follows/{root}` | `{"follow_enabled":false}` | `200`. `{rootWorkflowId,followEnabled}`. |
| `PATCH /follows/{root}/site-wait` | `{"days":7}` | `200`. `{siteWaitDays}`. Accetta un numero positivo anche frazionario. |
| `PATCH /follows/{root}/site-check-from` | `{"at":"2026-12-30T16:30:00.000Z"}` oppure `{"at":null}` | `200`. `{siteCheckFromAt}`. Imposta o rimuove la data straordinaria in formato UTC. |
| `PATCH /follows/{root}/runs/{workflowId}/expected-episodes` | `{"episodes":[2,3]}` | `200`. `{rootWorkflowId,workflowId,expectedRunEpisodes}`. |
| `DELETE /follows/{root}` | — | `204`. Elimina la radice e tutti i suoi run. |
| `POST /follows/{root}/check-sites` | — | `200`. `{result}`. |
| `POST /follows/{root}/check-emby` | — | `200`. `{result}`. |
| `POST /follows/{root}/update-calendar` | — | `200`. `{result}`. |
| `POST /follows/{root}/resume` | `{"state":"active"}` oppure `{"state":"waiting_emby"}` | `200`. `{result}`. |
| `GET /scraper-tests` | — | `200`. Stato del test manuale e ultimi esiti per sito. |
| `POST /scraper-tests` | — | `202`. Avvia il test manuale dei campioni configurati. `409` se occupato, `503` se mancano i campioni. |
| `POST /scraper-tests/{siteId}/gemini` | — | `200`. Restituisce una proposta per un esito di parsing con evidenze. `422` se mancano le evidenze, `503` se Gemini non è configurato. |
| `GET /logs` | — | `200`. `{level,entries}`. Il servizio oscura le credenziali nei log. |
| `GET /log-level` | — | `200`. `{level}`. |
| `PATCH /log-level` | `{"level":"debug"}` | `200`. `{level}`. Valori `error`, `warn`, `info`, `debug`. Vale per il processo in esecuzione. |
| `POST /imports/legacy-follows` | `{"rows":[...]}` | `201`. Contatori `{rows,roots,children}`. |

Le schede includono l’identità della stagione, stato, scadenze dei controlli, `siteWaitDays`, `siteCheckFromAt`, `embyCoverage`, `expectedRunEpisodes`, `expectedEpisodeCount`, `lastError`, `episodeSchedule`, `lastCalendarCheckAt`, `sources` e `runs`. Ogni run espone `runNumber`, `workflowId`, `rarCount`, `episodes` e `startedAt`. Gli episodi ricavati dai nomi degli archivi in `runs[].episodes` sono informazioni per la WebUI.

La data straordinaria sostituisce l’attesa dopo l’ultimo run. Se la scansione non trova link nuovi, resta in vigore la frequenza dei controlli siti. Il primo nuovo run registrato ripristina l’attesa ordinaria della stagione. La WebUI interpreta giorno e ora in `Europe/Rome`.

Per impostare gli **episodi attesi**, usare l’ID dell’ultimo workflow sotto la sua radice. Vale anche per il run 1, con `workflowId` uguale a `root`. La stagione deve essere abilitata e in `waiting_emby`. `episodes` è una lista non vuota di interi non negativi, che il backend ordina e deduplica. L’operazione aggiorna solo gli attesi e conserva la scadenza Emby. Il controllo successivo resta in attesa finché Emby li conferma tutti. In caso di successo della stagione il servizio conserva i run e invia la notifica di completamento.

Per l’**import storico**, usare il [comando di cutover](cutover.md). `rows` contiene le righe originali dell’export, con ID, workflow, sequenza, link, registrazione, stato, timer, dati JustWatch e timestamp. Il server valida la sequenza, importa in una transazione e accetta solo un database Follow vuoto. `409 follow_import_target_not_empty` indica che il database contiene già record.

Una richiesta Basic senza credenziali valide dà `401` e richiede Basic Auth. Header di mutazione mancante dà `403 follow_request_forbidden`. Errori di body o valori danno `400`, con codici come `invalid_request`, `invalid_site_wait_days`, `invalid_expected_episodes` e `invalid_log_level`. `404 follow_not_found` indica una radice assente. Un ID del run non valido dà `404 follow_run_not_found`. Gli episodi attesi danno `409 follow_run_not_current` se l’ID non è quello dell’ultimo run della radice, oppure `409 follow_not_waiting_emby` se il Follow è disattivato o ha un altro stato.

## Manutenzione e trasferimento nativo

`FOLLOW_MAINTENANCE_MODE=true` congela Follow dall’avvio del processo. Le API di lettura e la WebUI restano consultabili. Registrazione, import legacy e azioni operative rispondono `503 follow_maintenance`. Siti, calendario ed Emby restano sospesi finché la modalità è attiva. Per cambiare modalità, arrestare ordinatamente Follow e attendere che abbia completato i controlli, le richieste e le notifiche già avviati prima di riavviarlo con la nuova configurazione.

`FOLLOW_OPERATOR_PORT=3211` abilita un listener separato, vincolato a `127.0.0.1` dell’host o del container. Le rotte di snapshot richiedono Basic Auth con le credenziali operatore. Il listener applicativo risponde `404` a entrambi i metodi, anche se la richiesta contiene credenziali valide. Usare il percorso privato via SSH o un comando all’interno del container Follow.

| Metodo e percorso privato | Risposta |
| --- | --- |
| `GET /operator/api/follow/snapshot` | `200`. Snapshot nativo JSON con `schemaVersion`, `nextId` e tutte le righe di `follow_runs`. Disponibile anche fuori manutenzione per gli export periodici. |
| `POST /operator/api/follow/snapshot` | `201`. Contatori `{rows,roots,children}`. Accetta il file JSON originale, con `X-Requested-With: XMLHttpRequest` e `Content-Type: application/json`. Richiede un DB vuoto con le migration correnti e Follow in manutenzione. |

Il limite dello snapshot è 16 MiB. Il file contiene lo storico operativo e va tenuto in un percorso protetto. Inviare i byte originali dell’export per conservare i valori JSON numerici e i timestamp alla precisione del database. L’import conserva gli ID e il prossimo identificativo e conclude tutto in una transazione. Lo schema è gestito dalle migration. Gli snapshot precedenti senza `site_check_from_at` restano importabili.

| Risposta import | Significato |
| --- | --- |
| `400 invalid_follow_snapshot` | JSON o formato non valido, oppure dati incompatibili con i vincoli del database. |
| `401` | Basic Auth mancante o errata. |
| `403 follow_request_forbidden` | Header di mutazione mancante. |
| `409 follow_maintenance_required` | Il destinatario è operativo. |
| `409 follow_snapshot_target_not_empty` | Nel database di destinazione sono già presenti record. |
| `413 payload_too_large` | Snapshot oltre il limite. |
| `415 unsupported_media_type` | Il body richiede `application/json` con codifica supportata. |

### Copia dello storico

Congelare la sorgente e la destinazione durante il trasferimento. Usare una directory protetta fuori dal repository e inserire la password Basic al prompt.

```bash
umask 077
curl --fail --user operator \
  --output follow.snapshot.json http://127.0.0.1:3211/operator/api/follow/snapshot
```

Per l’import, sul destinatario in manutenzione:

```bash
curl --fail-with-body --user operator \
  --header 'Content-Type: application/json' \
  --header 'X-Requested-With: XMLHttpRequest' \
  --data-binary @follow.snapshot.json http://127.0.0.1:3211/operator/api/follow/snapshot
```

Confrontare l’export della destinazione con quello sorgente prima di riaprire le operazioni. Tenere privati file e percorso di trasferimento.

## Azioni comuni

| Azione | Valori di `result` con HTTP 200 | Effetto |
| --- | --- | --- |
| `check-sites` | `waiting`, `started`, `skipped`, `error` | Controlla ora le sorgenti. Se trova nuovi archivi per tutte le qualità richieste, può avviare un run reale. |
| `check-emby` | `waiting`, `active`, `completed`, `skipped`, `error` | Controlla ora Emby quando il Follow è in attesa. `completed` chiude la stagione e può inviare Telegram. |
| `update-calendar` | `updated`, `skipped`, `error` | Aggiorna il calendario informativo JustWatch. |
| `resume` | `active`, `waiting_emby`, `skipped` | Sblocca una radice abilitata in `error`, per ripartire dai siti o da Emby. |

`409 follow_busy` indica che è già in corso un’operazione sulla radice. `413 payload_too_large` segnala che l’input supera il limite della rotta. `500 internal_error` rappresenta un errore interno. Una cancellazione riguarda sempre il solo Follow selezionato e il suo storico nel database.
