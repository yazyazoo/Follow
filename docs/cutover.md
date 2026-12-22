# Cutover futuro

Il cutover richiede il piano approvato basato sul database osservato quel giorno. Lo script di import
è one-shot per lo schema osservato: non è un importatore generico.

Sequenza prevista:

1. Congelare le registrazioni JSpider.
2. Impostare a `false` i due switch del vecchio Follow e riavviare soltanto `traktcs`; il breve fermo
   di TCS richiede autorizzazione esplicita.
3. Verificare il vecchio scheduler fermo, quindi esportare soltanto le radici abilitate e i loro run.
4. Importare quelle righe nella tabella `follow_runs` del database dedicato.
5. Confrontare radici, righe, workflow ID, registration e insieme dei `rar_links`.
6. Avviare `follow-service` con automazione disabilitata e verificare API, WebUI, timer e log.
7. Cambiare insieme URL e Bearer token JSpider.
8. Registrare una radice già importata e verificare `200` con `created=false`.
9. Solo dopo tutti i gate, abilitare automazione e `autostart` di `follow-service`.

In caso di errore si arresta il nuovo servizio e interviene l’operatore. Non sono previste
riconciliazioni automatiche, recovery da crash o polling TaskFlow dopo `Start`.
