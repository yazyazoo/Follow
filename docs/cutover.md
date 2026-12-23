# Cutover futuro

Il cutover richiede il piano approvato basato sul database osservato quel giorno. Lo script di import
è one-shot per lo schema osservato: non è un importatore generico.

Sequenza prevista:

1. Congelare le registrazioni JSpider.
2. Impostare a `false` i due switch del vecchio Follow e riavviare soltanto `traktcs`; il breve fermo
   di TCS richiede autorizzazione esplicita.
3. Verificare il vecchio scheduler fermo, quindi rileggere tutte le righe `follow_runs`.
4. Applicare la migration del database dedicato e verificare che `follow_runs` sia vuota.
5. Caricare in `SOURCE_DATABASE_URL` il database TCS e in `DATABASE_URL` il database Follow,
   quindi eseguire `npm run db:import:tcs`. Lo script rifiuta un target non vuoto e importa in una
   sola transazione tutte le radici e tutti i run.
6. Confrontare numero di righe e radici, ID, workflow ID, numerazione run, registration, timestamp e
   insieme completo dei `rar_links`. I campi JustWatch (`last_jw_check_at`, `next_jw_check_at`,
   `pending_episodes`, `expected_episode_count`, `episode_schedule`) sono conservati a scopo
   informativo. Il vecchio stato `waiting` diventa `active`, perché nel nuovo Follow indica che la
   radice deve continuare il monitoraggio siti; i timer landing diventano timer siti.
7. Avviare `follow-service` con automazione disabilitata e verificare API, WebUI, timer e log.
8. Cambiare insieme URL e Bearer token JSpider.
9. Registrare una radice già importata e verificare `200` con `created=false`.
10. Solo dopo tutti i gate, abilitare automazione e `autostart` di `follow-service`.

In caso di errore si arresta il nuovo servizio e interviene l’operatore. Non sono previste
riconciliazioni automatiche, recovery da crash o polling TaskFlow dopo `Start`.
