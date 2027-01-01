# Follow con Docker

Lo stack esegue Follow e Brave con un utente non root, più un PostgreSQL dedicato. Il servizio `migrate` applica le migration già versionate prima di avviare Follow. Si usa la stessa immagine Follow per entrambi, così il CLI di migration e il codice usano lo stesso lockfile.

Il Dockerfile fissa le versioni di Node e Brave. Brave viene installato dal repository APT ufficiale. Compose usa l’immagine ufficiale `postgres:19.0-bookworm`, con volume montato in `/var/lib/postgresql`. Consultare le fonti per aggiornare i pin. [Brave per Linux](https://brave.com/linux/) · [Immagine PostgreSQL](https://hub.docker.com/_/postgres)

## Prova locale

Da root del repository, con Docker Desktop in modalità container Linux:

```powershell
Copy-Item config/follow-docker.env.example config/follow-docker.env
[Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) |
  Set-Content -Encoding ascii -NoNewline config/follow-postgres-admin.secret
docker compose --env-file config/follow-docker.env config --quiet
docker compose --env-file config/follow-docker.env build follow
docker compose --env-file config/follow-docker.env up -d --no-build --wait
docker compose --env-file config/follow-docker.env ps -a
```

L’esempio usa un DB nuovo, l’account siti di esempio e indirizzi di test. `FOLLOW_DB_PASSWORD` è la password del ruolo applicativo. Per un ambiente operativo sostituirla con una stringa casuale URL-safe, per esempio 32 byte in esadecimale. `follow-postgres-admin.secret` contiene la password di bootstrap e viene montato solo nel container PostgreSQL. Il bootstrap crea il ruolo `follow_service`, proprietario del solo DB dedicato e privo di privilegi da superutente.

Il servizio `migrate` deve risultare `Exited (0)` e Follow `healthy`. Per leggere le collezioni via WebUI Basic Auth dall’interno del container:

```powershell
docker compose --env-file config/follow-docker.env exec -T follow node -e "const auth=Buffer.from(process.env.FOLLOW_WEB_USERNAME+':'+process.env.FOLLOW_WEB_PASSWORD).toString('base64');fetch('http://127.0.0.1:'+process.env.FOLLOW_SERVER_PORT+'/webui/api/follows',{headers:{authorization:'Basic '+auth}}).then(async r=>{console.log(r.status,await r.json());if(!r.ok)process.exitCode=1;}).catch(()=>process.exitCode=1)"
```

Per aprire la WebUI in un browser locale, aggiungere un file di override locale con questo contenuto e passarlo a Compose dopo `compose.yaml`:

```yaml
services:
  follow:
    ports:
      - "127.0.0.1:3210:3210"
```

Nello stack base nessuna porta host è pubblicata. Il DB e il profilo persistono nei volumi `postgres-data` e `brave-profile`. `docker compose down` ferma lo stack conservando i volumi.

Per usare credenziali siti diverse da quelle di esempio nella prova locale, impostare `FOLLOW_SITES_CREDENTIALS_HOST_FILE` con il percorso al JSON. Compose monta il file in sola lettura.

## Collaudo locale

Su Docker Desktop con `postgres:19.0-bookworm` sono stati verificati build, migration `001` e `002`, WebUI e API autenticate, avvio di Brave e persistenza dei due volumi dopo la ricreazione. Lo schema `follow_runs` coincide con quello già rilevato sulla seedbox. La suite completa ha superato 81 test sul database separato.

## Suite con PostgreSQL di test

Dopo il build, avviare solo PostgreSQL sotto un nome di progetto separato e nuovo. I test ricreano le tabelle e non devono usare il DB di un Follow in esecuzione.

```powershell
$testProject = 'follow-test-' + ([guid]::NewGuid().ToString('N').Substring(0, 8))
$composeTest = @('compose','--project-name',$testProject,'--env-file','config/follow-docker.env')
docker @composeTest up -d --wait postgres
docker @composeTest run --rm --no-deps -v "$($PWD.Path)/test:/app/test:ro" follow npm test
docker @composeTest down --volumes
```

Il comando di pulizia rimuove i soli volumi di quel progetto di test.

## Stack Portainer su Hetzner

Usare [`compose.portainer.yaml`](../compose.portainer.yaml) nello stack `follow-service` su Portainer, ambiente `local` (ID 3). L’immagine Follow deve essere già caricata sul Docker di Hetzner. In Portainer impostare `FOLLOW_IMAGE` con l’ID completo `sha256:…` dell’immagine verificata sul server, ottenibile con `docker image inspect --format '{{.Id}}' <tag>`. Lo stesso ID è usato da `follow` e `migrate`. PostgreSQL 19.0 usa il digest ufficiale fissato nel template.

- `FOLLOW_HOST_DIRECTORY` ha valore predefinito `/mnt/shared/applications/follow-service`. I percorsi di bind sono assoluti sul nodo Docker.
- `FOLLOW_DATABASE_SUBNET` ha valore predefinito `10.254.27.0/28`, la sottorete privata assegnata al database di Follow su Hetzner. Per una nuova installazione, verificare che la sottorete scelta sia libera.
- Solo `follow` è anche sulla rete esterna `rp-proxy`, con alias `follow-service` e porta interna `3210`. L’API operatore ascolta su `127.0.0.1:3211` nel container. Lo stack non pubblica porte host.
- `migrate` parte quando PostgreSQL è pronto. Follow parte dopo il completamento delle migration. I dati PostgreSQL e il profilo Brave persistono in volumi dedicati.

### File sul nodo Docker

Preparare i file sotto `FOLLOW_HOST_DIRECTORY` prima di creare o aggiornare lo stack. Conservare la directory radice e `config/` con permessi `0700`, di proprietà dell’utente di deploy.

| Percorso | Contenuto e permessi |
| --- | --- |
| `config/follow.env` | Env operativo dell’app, mode `0600`. Partire dall’[env di esempio](../config/follow-docker.env.example), sostituire i placeholder e omettere le tre variabili del solo Compose locale `FOLLOW_DB_PASSWORD`, `FOLLOW_POSTGRES_ADMIN_SECRET_FILE` e `FOLLOW_SITES_CREDENTIALS_HOST_FILE`. Tenere i percorsi Brave sotto `/var/lib/follow/brave` e `FOLLOW_SITES_CREDENTIALS_FILE=/run/follow/sites-credentials.json`. |
| `config/db.env` | Mode `0600`. Contiene solo `DATABASE_URL=postgres://follow_service:<password-url-safe>@postgres:5432/follow_service`. Montato su Follow e migration. |
| `config/sites-credentials.json` | Credenziali siti, mode `0600`, montate in sola lettura. I tre file letti da Follow devono appartenere all’UID `1000` del container. |
| `config/postgres-admin.secret` e `config/postgres-app.secret` | Una password per file, montati solo in PostgreSQL. Il secondo contiene la stessa password di `db.env`. I file hanno mode `0444` sotto `config/` protetta, così PostgreSQL può leggerli anche dopo il passaggio all’utente non root. |
| `bootstrap/10-follow-role.sh` e `bootstrap/10-follow-role.sql` | Copiare lo [script](../docker/postgres/10-follow-role.sh) e il [file SQL](../docker/postgres/10-follow-role.sql) dal repository, mode `0644`. L’entrypoint PostgreSQL carica lo script al primo avvio del volume per creare il ruolo applicativo. |

Per un primo avvio in manutenzione, impostare `FOLLOW_ENABLED=true`, `FOLLOW_SERVER_HOST=0.0.0.0`, `FOLLOW_SERVER_PORT=3210`, `FOLLOW_OPERATOR_PORT=3211`, `FOLLOW_MAINTENANCE_MODE=true` e `FOLLOW_AUTOMATION_ENABLED=false`. Con manutenzione disattivata e automazione ancora su `false`, il solo scheduler attivo è quello di Emby. L’operatore può usare l’API snapshot tramite una sessione nel container. [Manutenzione e snapshot](api.md#manutenzione-e-trasferimento-nativo)

Convalidare il template con le stesse variabili impostate in Portainer:

```sh
docker compose --project-name follow-service -f compose.portainer.yaml config --quiet
```

Dopo un deploy autorizzato, verificare che PostgreSQL e Follow siano `healthy`, che `migrate` sia uscito con codice `0` e che la WebUI risponda sulla rete privata. Nginx Proxy Manager è gestito a parte. L’host `follow.redprimrose.mov` instrada la WebUI e il POST esatto `/api/follow/follows` verso `follow-service:3210`. TaskFlow e JDownloader restano sulla seedbox.

### Test manuale degli scraper

Per abilitare **Test scraper** nella WebUI, montare un JSON dei campioni in sola lettura
sul container `follow`. Impostare `FOLLOW_SCRAPER_TEST_CASES_FILE` con il percorso
assoluto interno. Il file è un array di versioni con `siteId`, `quality`,
`sourceVariantKey`, `articleUrl` e `deliveryPath` come nel [contratto di
registrazione](follow-registration.md). Usare un articolo già leggibile per sito.

Il test legge i link con Brave sul server Follow e salta il «Ringrazia». Rimane un
test manuale e restituisce conteggi, fase ed eventuale stato HTTP.

Per abilitare **Invia a Gemini**, impostare `GEMINI_API_KEY` e `FOLLOW_GEMINI_MODEL`
nel file env protetto di Follow. Il pulsante si abilita su un esito di parsing con
link candidati individuati nell’articolo fuori dalla sezione selezionata. Gemini
riceve selettore, fase, conteggi e nomi dei contenitori DOM. La risposta è una
proposta mostrata in WebUI per la revisione dell’operatore.
