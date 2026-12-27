# Contratto di registrazione del primo run

Il client remoto registra una stagione in Follow dopo aver creato e avviato **il primo workflow**. Quel workflow diventa la radice del Follow e il modello per i run successivi. La registrazione salva i link già inviati al downloader, così i controlli successivi possono escluderli.

## Richiesta

```http
POST /api/follow/follows HTTP/1.1
Host: 127.0.0.1:3210
Authorization: Bearer <token-condiviso>
Content-Type: application/json
```

Usare `http://127.0.0.1:3210` dalla seedbox, oppure un percorso privato autorizzato verso Follow, con il Bearer fornito dall’operatore. Il dominio `https://follow.redprimrose.mov` serve la WebUI e la sua API operatore. Il corpo è JSON, fino a 256 KiB. Effettuare la registrazione dopo la risposta positiva di avvio del workflow, conservando il workflow ID, il timestamp e le selezioni effettive del primo run.

### Esempio

I valori seguenti sono illustrativi. In produzione inviare URL e selezioni realmente usati per il primo workflow.

```json
{
  "schemaVersion": 1,
  "rootWorkflowId": "0123456",
  "tmdbId": 12345,
  "seasonNumber": 2,
  "title": "Serie di esempio",
  "year": 2026,
  "submittedEpisodes": [1, 2],
  "startedAt": "2026-12-27T14:48:44.898Z",
  "selectedQualities": ["1080p"],
  "hosts": ["archives.example"],
  "rarLinks": [
    "https://archives.example/first-archive.part1.rar",
    "https://archives.example/second-archive.part1.rar"
  ],
  "versions": [
    {
      "quality": "1080p",
      "videoCodec": "HEVC/H.265",
      "packageName": "Serie di esempio - S02 - 1080p",
      "siteId": "hditaliabits",
      "sourceVariantKey": "hditaliabits:123456",
      "articleUrl": "https://hditaliabits.online/123456-example.html",
      "landingUrl": "https://hditaliabits.online/123456-example.html",
      "deliveryPath": {
        "type": "direct",
        "entryUrl": "https://hditaliabits.online/123456-example.html",
        "lastUnlockedUrl": "https://hditaliabits.online/123456-example.html"
      }
    }
  ]
}
```

### Dati del primo run

| Campo | Valore |
| --- | --- |
| `schemaVersion` | Obbligatorio. Numero `1`. |
| `rootWorkflowId` | Obbligatorio. ID del workflow avviato, come stringa di 1–128 caratteri in `A–Z a–z 0–9 . _ : -`. Conservare gli zeri iniziali. `.` e `..` sono riservati. |
| `tmdbId` | Obbligatorio. Intero positivo, ID TMDB della **serie**. |
| `seasonNumber` | Obbligatorio. Intero non negativo, numero della stagione TMDB. |
| `title` | Obbligatorio. Titolo della serie, da 1 a 500 caratteri. |
| `year` | Facoltativo. Intero positivo. |
| `collaborator` | Facoltativo. Stringa non vuota fino a 256 caratteri, oppure `null`. |
| `startedAt` | Obbligatorio. Timestamp di avvio del primo workflow. Usare ISO 8601 con fuso orario, preferibilmente UTC. |
| `submittedEpisodes` | Facoltativo. Se noto, inviare l’elenco non vuoto di tutti gli episodi effettivamente inviati. Interi non negativi, deduplicati e ordinati da Follow. Se ignoto, omettere il campo. |
| `selectedQualities` | Obbligatorio. `["1080p"]` oppure `["1080p","2160p"]`. |
| `hosts` | Obbligatorio. Lista non vuota dei nomi host dei file da considerare nei controlli futuri, senza schema o percorso. Il confronto usa il nome host esatto. |
| `rarLinks` | Obbligatorio. Lista non vuota dei link HTTP(S) effettivamente inviati nel primo run, unendo tutte le qualità. Usare gli URL completi senza credenziali nell’URL. Follow rimuove i frammenti e i duplicati. |
| `versions` | Obbligatorio. Una voce per qualità scelta, con nomi dei pacchetti distinti. |

### Sorgenti e varianti

Ogni elemento di `versions` richiede tutti i campi dell’esempio. `videoCodec` ammette `AVC/H.264` o `HEVC/H.265`. `packageName` è il nome del pacchetto della qualità selezionata e viene riutilizzato nei run successivi. `sourceVariantKey` è la chiave effettiva della variante nell’adapter della sorgente, da passare senza rigenerarla dal titolo o dalla risoluzione. Il valore nell’esempio indica un articolo HDItaliaBits senza selettore di varianti.

I valori di `siteId` supportati sono `titanhd`, `laforestaincantata`, `ddlitalia`, `oltreilparadiso`, `clubnews`, `ctrlhits`, `mondowarezz`, `lostplanet` e `hditaliabits`. `articleUrl` deve essere HTTPS e appartenere alla sorgente. `landingUrl` deve coincidere con `deliveryPath.lastUnlockedUrl`.

| Tipo | URL da trasmettere |
| --- | --- |
| `direct` | Articolo, landing e `deliveryPath.entryUrl` coincidono. |
| `lficrypt` | `entryUrl` sul dominio `lficrypt.org` o `www.lficrypt.org`. La landing è l’URL HTTPS effettivo riapribile dalla sorgente o dal collector. |
| `controlc` | `entryUrl` sul dominio `controlc.com`. La landing è l’URL HTTPS effettivo riapribile dalla sorgente o dal collector. |

### Risposta e gestione dei retry

Una nuova registrazione risponde `201 Created`:

```json
{
  "rootWorkflowId": "0123456",
  "followEnabled": true,
  "status": "waiting_emby",
  "lastError": null,
  "created": true
}
```

- Con `submittedEpisodes`, Follow entra in `waiting_emby` e fissa il primo controllo Emby a cinque minuti dall’avvio con la configurazione corrente. Senza il campo, la radice parte `active` e segue l’attesa configurata per i siti.
- In caso di timeout o errore transitorio, ritentare la **registrazione con lo stesso ID e lo stesso payload originale**. Il primo workflow esiste già. Una registrazione identica risponde `200 OK`, con `created: false` e lo stato attuale, senza aggiungere run.
- `409 registration_conflict` indica un ID già presente con dati diversi. Verificare lo stato con `GET /api/follow/follows/{rootWorkflowId}` e riconciliare il payload prima di ritentare.
- `400 invalid_registration` accompagna una richiesta semanticamente non valida con un campo `detail`. Il JSON malformato dà `400 invalid_request`. Credenziali errate danno `401 unauthorized`. Il limite del body dà `413 payload_too_large`.

Dopo la prima registrazione, Follow gestisce i run successivi, i controlli Emby e le notifiche. TMDB fornisce il totale di stagione e JustWatch alimenta il calendario. Per le azioni successive vedere il [riferimento API](api.md).
