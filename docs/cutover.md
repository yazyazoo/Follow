# Cutover e import storico

Usare questo flusso per trasferire uno storico dal vecchio servizio a un database Follow vuoto. L’import usa l’API operatore autenticata. Il comando legge il database sorgente in sola lettura e invia le righe al servizio Follow.

1. Sospendere le registrazioni del client remoto prima di acquisire lo storico. Verificare lo stato del vecchio scheduler e concordare eventuali interventi sul vecchio servizio.
2. Preparare schema e credenziali del nuovo servizio secondo il [deploy](deploy.md).
3. Avviare il nuovo servizio con scansione automatica dei siti e calendario disattivati e verificare che la WebUI risponda.
4. Impostare nel terminale `SOURCE_DATABASE_URL` con accesso in lettura allo storico, `FOLLOW_API_URL` con l’origine del nuovo servizio e `FOLLOW_WEB_USERNAME` e `FOLLOW_WEB_PASSWORD` con le credenziali operatore. Usare un’origine HTTPS oppure HTTP su loopback. Eseguire `npm run db:import:tcs`.
5. Verificare i contatori di righe, radici e run e confrontare workflow ID, timestamp, selezioni e copertura con lo storico. I dati JustWatch sono conservati per il calendario. Lo stato storico `waiting` diventa `active` e il timer landing diventa timer siti.
6. Configurare il client remoto con l’origine privata e il Bearer di Follow. Per i nuovi workflow usare il [contratto del primo run](follow-registration.md). Per una radice già importata, usare l’endpoint GET per verificarne lo stato.
7. Riattivare la registrazione dal client remoto e, quando autorizzata, la scansione automatica dei siti.

Il servizio accetta l’import in una sola transazione su un database Follow vuoto. Un errore richiede di verificare lo stato prima di un nuovo invio. Le credenziali di scrittura del database Follow rimangono nel servizio.
