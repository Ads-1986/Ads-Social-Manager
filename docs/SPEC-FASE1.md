# Specifica Fase 1

Dimensione di riferimento: 15 brand, 80 profili, 15 piani al mese (circa 500–1500 post). Interfaccia in italiano. Per obiettivi e contesto vedi `PIANO.md`.

## Stack
- Node 22, TypeScript strict, Next.js (App Router), Tailwind, PostgreSQL, Drizzle con migrazioni versionate, Zod, Vitest, Playwright.
- Un solo repository e una sola immagine Docker, due processi: `npm run start` (web) e `npm run worker`. Per contenere i costi, `npm run start:all` li avvia nello stesso contenitore con spegnimento ordinato di entrambi; è la modalità predefinita del deploy. Contenere l'uso di memoria e riportare quella misurata a riposo.
- Logica in `src/core` (senza dipendenze da Next), usata identica da UI, MCP e worker. Nessuna regola di business nei route handler o nei tool MCP.
- Media: interfaccia `Storage` con implementazione locale (sviluppo) e S3 compatibile (produzione).

## Modello dati
- `users`, sessioni; ruolo globale `admin` | `member`. `brand_members(user, brand, role: editor | approver)`. Un `member` vede solo i propri brand.
- `brands`: nome, slug, fuso (predefinito Europe/Rome), colore, archiviato.
- `social_accounts`: brand, piattaforma, nome, id esterno, `provider` (`simulated` | `telegram` | `assisted`), credenziali cifrate, stato, scadenza.
- `media`: brand, nome originale, chiave storage, tipo MIME rilevato dal contenuto, dimensioni, durata, byte, sha256.
- `plans`: brand, titolo, periodo, `external_ref` unico per brand.
- `posts`: brand, plan, titolo, testo comune, formato (`post` | `carousel` | `video` | `reel` | `story`), `scheduled_at` (UTC), stato, `external_ref` unico per brand, `version`, creato da, origine (`ui` | `mcp`).
- `post_media`: ordine. `post_targets`: post, account, testo specifico, opzioni, stato, id e URL pubblicati, errore.
- `publish_jobs`: uno per target (vincolo unico), `run_at`, tentativi, lease.
- `audit_log`: chi, cosa, quando, origine.

## Stati
`draft` → `in_review` → `approved` → `publishing` → `published` | `partially_published` | `failed`. In più `changes_requested` e `cancelled`.

Regole vincolanti:
1. Solo un `approver` del brand o un `admin` approva, solo dalla UI. **Nessun tool MCP approva, pubblica o cambia ruoli.**
2. Modificare contenuto, media, data o target di un post approvato lo riporta a `in_review` e cancella i job, nella stessa transazione. L'approvazione vale per una `version` precisa.
3. Un post con errori di validazione non si può approvare. Gli avvisi non bloccano.
4. I job nascono all'approvazione, nella stessa transazione. Non si approva un post con data passata.

## Coda
- Worker con `SELECT ... FOR UPDATE SKIP LOCKED`, lease con rinnovo, spegnimento ordinato.
- Mai pubblicare due volte. Prima della chiamata esterna il target passa a `sending` con commit. Se il processo cade in `sending` e l'adattatore non può verificare l'esito, il target va in `needs_check` per controllo umano, senza nuovo invio.
- Nuovo tentativo con attesa crescente (massimo 4) solo per errori certamente avvenuti prima della pubblicazione (429, rete prima dell'invio). Errori permanenti: `failed`, con pulsante per riprovare.
- Un target fallito non blocca gli altri.
- Post scaduti da oltre 60 minuti perché il worker era fermo: `needs_check`, non pubblicati in ritardo in automatico.

## Adattatori
Interfaccia `Publisher`: `capabilities`, `publish(target, idempotencyKey)`, `checkStatus?`.
- `simulated`: esiti configurabili (ok, errore permanente, temporaneo, timeout ambiguo). È il predefinito: nessun invio reale senza un account reale collegato.
- `telegram`: Bot API; testo, foto, video, album. Token cifrato, mai nei log.
- `assisted` (pubblicazione assistita), predefinito per ogni account reale senza collegamento diretto. All'ora prevista il target passa a `awaiting_manual` e compare in "Da pubblicare", ordinato per scadenza e filtrabile per brand e piattaforma. La scheda è pensata per il telefono: copia testo, scarica o condividi i media nell'ordine giusto, apri la piattaforma, segna come pubblicato con URL facoltativo, oppure salta con motivo. Chi e quando vanno nel registro.
- Avvisi per `assisted`: conteggio nell'app e messaggio Telegram facoltativo a una chat per brand, tramite lo stesso bot. Nessun servizio a pagamento.
- Un post con target misti è `published` solo quando anche quelli manuali sono segnati. La regola dei 60 minuti non vale per `assisted`: resta in elenco come in ritardo.
- Nessun servizio di pubblicazione a pagamento, nemmeno come scheletro.

## Validazione
Tabella unica `src/core/platform-rules.ts`: per piattaforma e formato, lunghezza testo, numero e tipo di media, durata, dimensioni, proporzioni. Ogni regola ha un campo fonte e `verified: boolean`. Una regola non verificata produce un avviso, non un errore. Piattaforme: facebook, instagram, threads, youtube, tiktok, x, linkedin, telegram.

## Interfaccia
- Accesso su invito (nessuna registrazione aperta); primo admin da comando CLI.
- Panoramica: per i 15 brand, stato del piano del mese, post da approvare, falliti, accessi in scadenza.
- Calendario mese/settimana con filtri per brand, piattaforma, stato; trascinamento per cambiare data.
- Composer: account, testo comune e varianti, media ordinabili, data, validazione in tempo reale.
- Approvazioni: elenco per brand, approvazione multipla, richiesta modifiche con nota.
- Media: caricamento e libreria per brand. Account: gestione e stato. Utenti e ruoli (admin).
- Accessibile da tastiera, usabile da 375 px, tema chiaro e scuro.

## Server MCP
`/api/mcp`, Streamable HTTP, SDK ufficiale. OAuth 2.1 con PKCE e registrazione client compatibile con i connettori personalizzati di Claude; il token agisce con i permessi dell'utente che accede. Tool:
- lettura: `list_brands`, `list_accounts`, `get_platform_rules`, `list_posts`, `get_post`, `list_media`, `get_plan_status`
- scrittura: `import_plan` (fino a 200 post, prova a vuoto disponibile, tutto o niente, esito riga per riga, idempotente tramite `external_ref`), `update_post`, `submit_for_review`, `cancel_post`, `create_media_upload` (URL di caricamento a scadenza breve)

I media nel piano si indicano per id o per nome file, all'interno del brand. Un nome ambiguo è un errore.
Le date senza fuso si interpretano nel fuso del brand; gli orari inesistenti o doppi del cambio ora danno errore.
Un nuovo `import_plan` non tocca post pubblicati o in pubblicazione; per quelli approvati vale la regola 2.

## Sicurezza
Controllo del brand in ogni funzione di `src/core`, con test. Credenziali con AES-256-GCM e chiave da variabile d'ambiente. Nessun download da URL arbitrari. Limite di tentativi al login. URL dei media firmati e a scadenza. Nessun segreto nel repository; `.env.example` con soli nomi. Avvio negato in produzione se manca un segreto.

## Messa online
Dockerfile, `railway.json` se utile, `/api/health`, migrazioni prima dell'avvio, `README.md` con avvio locale, variabili e deploy.

## Accettazione
1. `npm run lint`, `typecheck`, `test`, `build` verdi; i test di core girano su un PostgreSQL vero.
2. Test su: isolamento tra brand, regola 2, approvazioni concorrenti, due worker insieme senza doppi invii, caduta in `sending`, import ripetuto, cambio ora legale.
3. Test end-to-end: piano importato via MCP con OAuth → approvato nella UI → pubblicato dal simulatore → visibile come pubblicato.
4. Dati dimostrativi: 15 brand fittizi e 80 account simulati, con nomi inventati.
