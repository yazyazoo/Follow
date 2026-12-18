# Preparazione deploy

Questo documento prepara il deploy ma non lo autorizza.

1. Creare un database e un utente PostgreSQL dedicati a Follow.
2. Copiare privatamente `config/tcs-follow.env` e `config/tcs-follow-sites.credentials.json` nella
   directory del servizio. Non usare comandi che ne stampino i valori.
3. Verificare permessi restrittivi sui due file e sulla directory del profilo Brave.
4. Installare dipendenze con `npm ci` ed eseguire `npm run db:migrate` contro il database Follow.
5. Verificare che i percorsi Brave dell’env esistano e che il profilo persistente sia scrivibile dal
   solo utente del servizio.
6. Eseguire `npm test` e lo smoke read-only documentato nel README.
7. Solo dopo autorizzazione, avviare `npm start` tramite il gestore di servizi scelto.

Il processo espone API Bearer e WebUI Basic Auth. I segreti restano nell’env ignorato; log e messaggi
non devono includerli. Il monitoraggio siti resta ogni 6 ore. L’ottimizzazione tramite data JustWatch
o 6,5 giorni dall’ultimo run è fuori da questo deploy.
