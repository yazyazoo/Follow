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

## Configurazione operativa

- Conservare env, password amministrativa e credenziali siti in file protetti. Usare `FOLLOW_SITES_CREDENTIALS_HOST_FILE` per indicare il JSON reale. Il file viene montato in sola lettura. Su Linux il container Follow accede al profilo Brave e al JSON tramite l’utente `node`, UID 1000.
- Su Hetzner, l’override di rete potrà collegare `edge` alla rete Docker esterna `rp-proxy`. La rete `database` resta privata, con PostgreSQL e il servizio di migration. Tenere il bind HTTP di Follow su `0.0.0.0:3210` nel container.
- Mantenere `FOLLOW_AUTOMATION_ENABLED=false` per lasciare fermi siti e calendario. Emby continua a verificare i run in attesa.
- Per il trasferimento usare `FOLLOW_MAINTENANCE_MODE=true`. Il listener `FOLLOW_OPERATOR_PORT=3211` si raggiunge solo su loopback nel container. Le porte restano senza pubblicazione. Vedere [manutenzione e snapshot](api.md#manutenzione-e-trasferimento-nativo).
- Le migration in Compose creano lo schema. Il trasferimento dei record esistenti passa dall’API privata nativa. TaskFlow e JDownloader restano sulla seedbox.
