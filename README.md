# Ads-Social-Manager

Strumento interno per pianificare, approvare e pubblicare i contenuti social di più brand, con un
server MCP per importare i piani editoriali da Claude. Contesto in `docs/PIANO.md`, specifica in
`docs/SPEC-FASE1.md`.

Modalità di pubblicazione per account:

- **Simulata**: non esce nulla, serve per provare il flusso.
- **Telegram**: invio con un bot (provato solo contro un server finto locale).
- **Assistita**: all'orario il post compare in «Da pubblicare», con testo e media pronti; lo pubblica una persona.

## Avvio locale

Servono Node 22, PostgreSQL e, per leggere durata e dimensioni dei video, `ffprobe` (pacchetto ffmpeg).

```bash
npm ci
cp .env.example .env          # compila i valori, vedi sotto
npm run db:migrate
npm run seed                  # facoltativo: 15 brand e 80 account simulati, inventati
npm run cli -- create-admin tu@esempio.it "Nome Cognome"
npm run dev                   # web
npm run dev:worker            # in un secondo terminale
```

`create-admin` stampa un indirizzo da aprire per impostare la password. Gli altri utenti si invitano
dalla pagina «Utenti»; il collegamento va copiato e consegnato a mano (l'app non spedisce email).
Ripetere l'invito per un'email esistente serve a reimpostare la password.

Come in produzione: `npm run build`, poi `set -a; . ./.env; set +a; npm run start:all`
(`npm start` e `npm run start:all` non leggono `.env` da soli).

Segreti da generare una volta sola e conservare: `openssl rand -base64 32` per `BETTER_AUTH_SECRET`
e, separatamente, per `CREDENTIALS_KEY`. Cambiando `CREDENTIALS_KEY` le credenziali salvate non si
leggono più.

## Variabili

| Nome | Obbligatoria | Significato |
| --- | --- | --- |
| `DATABASE_URL` | sì | Connessione PostgreSQL |
| `APP_URL` | sì | Indirizzo pubblico dell'app; `https` in produzione (salvo localhost) |
| `BETTER_AUTH_SECRET` | sì | Almeno 32 caratteri; firma sessioni e URL dei media |
| `CREDENTIALS_KEY` | sì | 32 byte in base64; cifra le credenziali degli account |
| `STORAGE_DRIVER` | no | `local` (predefinito) o `s3` |
| `MEDIA_DIR` | no | Cartella dei media con `local` (predefinita `.data/media`) |
| `ALLOW_LOCAL_STORAGE` | in produzione con `local` | `true` per confermare che `MEDIA_DIR` è su un disco persistente |
| `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | con `s3` | Archivio compatibile S3 |
| `S3_REGION`, `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | no | Regione (predefinita `auto`), endpoint, stile dei percorsi |
| `MAX_UPLOAD_MB` | no | Dimensione massima di un file (500) |
| `TELEGRAM_BOT_TOKEN` | no | Bot per gli avvisi di pubblicazione assistita; senza, si usa quello dell'account Telegram del brand |
| `CLIENT_IP_HEADER`, `TRUSTED_PROXIES` | consigliate dietro un proxy | Come ricavare l'IP di chi accede |
| `PORT`, `BIND_HOST` | no | Porta (3000) e interfaccia di ascolto |
| `WEB_NODE_OPTIONS`, `WORKER_NODE_OPTIONS` | no | Limiti di memoria (384 e 192 MB di heap) |
| `SEED_DEMO` | no | `true` per permettere i dati dimostrativi in produzione |
| `TEST_DATABASE_URL` | solo per i test | Database di appoggio; l'utente deve poter creare database |

## Deploy

L'immagine del `Dockerfile` contiene web e worker: all'avvio applica le migrazioni, poi lancia
entrambi (`scripts/start-all.sh`). Se uno dei due cade si chiude il contenitore, che va riavviato dal
gestore. `/api/health` risponde quando web e database funzionano (non controlla il worker).

Traccia per Railway (`railway.json` è incluso; i passi nel pannello **non sono stati provati**):

1. Creare un progetto con un servizio PostgreSQL e un servizio da questo repository.
2. Impostare `DATABASE_URL`, `APP_URL` (il dominio assegnato), `BETTER_AUTH_SECRET`, `CREDENTIALS_KEY`.
3. Media: preferire un bucket compatibile S3. In alternativa un volume montato su `/app/.data/media`
   con `ALLOW_LOCAL_STORAGE=true`; il processo gira come utente `node` (uid 1000), che deve poter
   scrivere sul volume.
4. Dalla shell del servizio: `node dist/admin.mjs create-admin tu@esempio.it "Nome Cognome"`.

Una sola istanza è sufficiente. Più worker sono sicuri (i job sono assegnati con `SKIP LOCKED`).

### Limite ai tentativi di accesso

Il limite è di 8 tentativi al minuto. Finché l'app non sa qual è l'IP del client, il contatore è
**unico per tutti**: chiunque può esaurirlo e bloccare gli accessi per un minuto. Dietro un proxy
impostare `CLIENT_IP_HEADER` con l'intestazione che il proprio provider garantisce di sovrascrivere,
oppure `TRUSTED_PROXIES`.

## Collegare Claude (MCP)

Server MCP in `APP_URL/api/mcp` (Streamable HTTP, OAuth 2.1 con PKCE e registrazione dinamica).
In Claude si aggiunge come connettore personalizzato con quell'indirizzo; si apre la pagina di accesso
dell'app e si conferma. Il connettore agisce con i permessi di chi ha fatto l'accesso e non può
approvare, pubblicare né cambiare ruoli. La compatibilità è provata con il client ufficiale
dell'SDK MCP, non ancora con Claude.

Strumenti: `list_brands`, `list_accounts`, `get_platform_rules`, `list_posts`, `get_post`,
`list_media`, `get_plan_status`, `import_plan`, `update_post`, `submit_for_review`, `cancel_post`,
`create_media_upload`. Per i file: `create_media_upload` restituisce un indirizzo monouso a cui fare
`PUT` del contenuto.

## Controlli

```bash
export TEST_DATABASE_URL=postgres://utente@127.0.0.1:5432/asm_test   # database esistente
npm run lint && npm run typecheck && npm test && npm run build
npm run test:e2e              # dopo la build; ricrea il database asm_e2e
```

L'end-to-end usa Chromium di Playwright (se esiste `/opt/pw-browsers/chromium` usa quello).

## Limiti delle piattaforme

Stanno in `src/core/platform-rules.ts`, ognuno con fonte e indicazione `verified`. Sono considerati
verificati solo quelli di Telegram e YouTube, ricavati dai testi inclusi nelle librerie ufficiali o
di uso comune su npm, non dalla documentazione online. Gli altri vanno controllati.

## Struttura

`src/core` logica (senza dipendenze da Next), `src/app` e `src/components` interfaccia, `src/mcp`
server MCP, `src/worker` pubblicazione, `src/cli` comandi, `drizzle` migrazioni.
