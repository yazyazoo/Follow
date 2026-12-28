# Deploy seedbox di `follow-service`

Il deploy è diviso in preparazione ferma e attivazione. Copiare sorgente e definizione Supervisor non
autorizza avvio, migration, import, tunnel o cutover.

## Layout

- sorgente: `/mnt/shared/customprograms/follow-service`;
- launcher: `/mnt/shared/Personal/bin/follow-service`;
- Supervisor: `/mnt/shared/Personal/config/services/follow-service.conf`;
- env: `/mnt/shared/Personal/config/follow-service.env`;
- credenziali siti: `/mnt/shared/Personal/config/follow-service-sites.credentials.json`;
- Brave: `/mnt/shared/Personal/runtime/follow-service/brave`;
- log: `/mnt/shared/Personal/logs/follow-service.log`;
- database/ruolo: `follow_service`;
- bind: `127.0.0.1:3210`.

I template versionati sono `deploy/follow-service` e `deploy/follow-service.conf`. L'installazione
iniziale conserva `autostart=false` e non deve eseguire `start`.

## Preparazione ferma

1. Distribuire un clone pulito allo SHA approvato ed eseguire `npm ci`.
2. Installare launcher e config Supervisor dai template, mantenendo proprietario `redprimerose` e
   permessi restrittivi. Non registrare o avviare il programma finché env e DB non sono pronti.
3. Creare separatamente database e ruolo `follow_service`, quindi applicare la migration caricando
   l'env esterno. Non usare alla cieca `npm run db:migrate`, che legge l'env interno della repo.
4. Copiare privatamente env e credenziali senza stamparli. In produzione usare
   `FOLLOW_ENABLED=true`, `FOLLOW_AUTOMATION_ENABLED=false` fino al cutover. Questo switch
   disattiva siti e calendario automatici. Emby continua a verificare i run in attesa.
   Per congelare anche Emby e le mutazioni operative durante il trasferimento usare la [modalità manutenzione](api.md#manutenzione-e-trasferimento-nativo).
5. Preparare runtime e profilo Brave dedicati. Non cancellare lock Chromium e non copiare un profilo
   mentre il vecchio Follow lo usa.
6. Registrare `follow-service` soltanto con `autostart=false`; uno smoke successivo richiede
   autorizzazione esplicita.

Non eseguire `npm test` con il `DATABASE_URL` di produzione: i test PostgreSQL eliminano le tabelle
`follow_runs` e `pgmigrations`. I test reali non devono inviare Telegram o chiamare TaskFlow senza
approvazione.

La WebUI e l'API condividono `127.0.0.1:3210`. `/` e `/webui/api/*` sono protetti da Basic Auth.
Le scritture e le cancellazioni operative passano dalle [API autenticate](api.md).
`/api/follow/*` usa Bearer. Prima di distribuire l’attesa per stagione, applicare la migration
`002-follow-site-wait` al database dedicato. L’attesa predefinita è di 7 giorni
dall’ultimo run. `FOLLOW_SITE_WAIT_DAYS` imposta il default per le stagioni senza un valore
personalizzato. Scaduta l’attesa, i controlli automatici proseguono alla cadenza impostata in
`FOLLOW_SITE_SCAN_INTERVAL_HOURS` (6 ore).
