# Cutover futuro

Il cutover richiede un piano separato basato sul database osservato quel giorno. Non esiste e non va
costruito ora un importatore generico.

Sequenza prevista:

1. Fermare il vecchio scheduler Follow, lasciando invariato il resto di TCS.
2. Esportare dal vecchio database soltanto le radici Follow abilitate e tutti i relativi run.
3. Importare quelle righe nella tabella `follow_runs` del database dedicato.
4. Confrontare conteggio radici, conteggio run e insieme dei `rar_links` tra origine e destinazione.
5. Avviare il nuovo servizio Follow e verificare API, WebUI, timer e log senza azioni TaskFlow.
6. Cambiare in JSpider soltanto URL e Bearer token della destinazione Follow.
7. Inviare una registrazione controllata e verificare la risposta idempotente.

In caso di errore si arresta il nuovo servizio e interviene l’operatore. Non sono previste
riconciliazioni automatiche, recovery da crash o polling TaskFlow dopo `Start`.
