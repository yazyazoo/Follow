# Follow

Servizio autonomo che controlla periodicamente le sorgenti di una stagione, sottrae i RAR già usati,
avvia un workflow TaskFlow e attende la conferma in Emby. JustWatch alimenta soltanto il calendario
informativo della WebUI.

## Sviluppo

Richiede Node.js 24, npm 11 e PostgreSQL. Installare con `npm ci`, creare il database dedicato,
compilare `config/tcs-follow.env` e `config/tcs-follow-sites.credentials.json` dagli esempi, quindi:

```text
npm run db:migrate
npm test
npm start
```

I file reali in `config/` sono ignorati da Git. Copiarli privatamente senza stamparne il contenuto.
`FOLLOW_WEB_PASSWORD` contiene il token usato come password Basic Auth della WebUI. L’API JSpider usa
invece `JSPIDER_FOLLOW_API_TOKEN` come Bearer token.

Il browser usa Brave, un profilo persistente e cookie per account. Eseguibile, runtime e profilo sono
configurati nell’env; il profilo non va ricreato tra i tentativi e non si cancellano i lock alla cieca.

La verifica reale read-only richiede parametri espliciti e non invia Telegram:

```text
npm run smoke:real -- --workflow ID --tmdb ID --season N --title "Titolo"
```

Per struttura del deploy e cutover vedere [docs/deploy.md](docs/deploy.md) e
[docs/cutover.md](docs/cutover.md).

## Produzione

Sulla seedbox l'applicazione si chiama `follow-service` e resta distinta da `traktcs`. La WebUI e
l'API sono servite dallo stesso processo sulla porta locale `127.0.0.1:3210`: `/` e
`/webui/api/*` usano Basic Auth, mentre `/api/follow/*` usa il Bearer token di JSpider.

I template di launcher e Supervisor sono in `deploy/`. La prima installazione usa
`autostart=false`: copiare sorgente e template non autorizza l'avvio, la migration o il cutover.
