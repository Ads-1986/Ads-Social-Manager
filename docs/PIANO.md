# Ads Social Manager: fattibilità e piano

Aggiornato al 28-12-2026. Uso previsto: solo interno. Dimensione: 15 clienti, quasi 80 profili social, un piano per cliente.

## 1. Conclusione

Il progetto è fattibile. Il codice non è la parte difficile: lo sono le autorizzazioni delle piattaforme, soprattutto TikTok e Pagine LinkedIn.

Scelta consigliata: **un'app nostra per calendario, approvazioni e integrazione con Claude, che all'inizio pubblica tramite un servizio con autorizzazioni già ottenute**. I collegamenti diretti alle piattaforme si aggiungono uno alla volta, dove convengono.

| Strada | Pro | Contro | Costo indicativo al mese |
|---|---|---|---|
| A. Vista Social con il suo connettore Claude | Pronta subito; il connettore crea e programma post | Nessun controllo sul prodotto; limiti di profili e utenti | Il piano da $449 copre 70 profili: per 80 serve un'aggiunta da quotare, più $29 per ogni profilo X |
| B. Postiz (open source) sul nostro server | Molte piattaforme, API e MCP inclusi | Approvazioni deboli; servono comunque le nostre app autorizzate; licenza AGPL | circa $20–40 di hosting (stima) |
| **C. App nostra + servizio di pubblicazione** | Flusso su misura, nessuna attesa per le review, fornitore sostituibile | Va sviluppata e mantenuta | circa $280 all'inizio, in calo con i collegamenti diretti; più X (sezione 5) |
| D. App nostra, tutto diretto | Nessun intermediario | TikTok probabilmente rifiutato; mesi di attesa per LinkedIn | circa $20–40, più X (stima) |

Se l'unico obiettivo fosse automatizzare il caricamento dei piani con Claude, la strada A basterebbe già. La C ha senso per avere flusso, dati e approvazioni sotto controllo. Per Loomly non risultano né API pubblica né MCP ufficiale.

## 2. Accesso alle piattaforme

"Diretto" significa con chiavi e app nostre.

| Piattaforma | Formati via API | Accesso diretto per uso interno | Strategia |
|---|---|---|---|
| Telegram (canali) | Testo, foto, video, album | **Sì, subito.** Bot amministratore del canale; file fino a 50 MB | Diretto dalla Fase 1 |
| Facebook (Pagine) | Post, foto, video, Reel, Storie | **Sì per le Pagine nostre.** Per quelle dei clienti prevedere App Review e verifica aziendale | Servizio, poi diretto |
| Instagram (Business/Creator) | Post, caroselli, Reel, Storie. Niente sticker | Come Facebook | Servizio, poi diretto |
| YouTube | Video, Shorts | **Probabile sì.** Il blocco "solo privato" risulta rimosso a novembre 2026, ma la documentazione è contraddittoria | Test reale, poi diretto |
| X | Testo, immagini, video | **Sì, a consumo:** $0,015 a post, $0,20 se contiene un link; i media potrebbero contare a parte | Servizio o diretto |
| LinkedIn (profili) | Testo, immagini, video, documento PDF | **Sì**, prodotto self-service | Servizio, poi diretto |
| LinkedIn (Pagine) | Come sopra | **Solo dopo approvazione**, riservata a organizzazioni registrate | Servizio; richiesta in parallelo |
| TikTok | Video, foto/carosello | **Quasi certamente no.** Le linee guida non accettano strumenti interni; senza audit i post restano privati | Servizio; ripiego: bozza da completare nell'app TikTok |
| Threads | Testo, immagini, video, caroselli | Sì per i tester dell'app; altrimenti review | Fase 3 |
| Pinterest, Google Business | Pin; post della scheda | Serve approvazione | Fase 3, se richiesti |

Conseguenze per il prodotto:

- Instagram non offre la programmazione nativa e per molte altre piattaforme non risulta: la coda di pubblicazione deve stare nella nostra app.
- Instagram richiede media raggiungibili da un URL pubblico: serve un archivio file con link temporanei.
- Ciò che l'API non consente (sticker nelle storie, per esempio) diventa un promemoria per la pubblicazione manuale.
- Alcuni accessi scadono (60 giorni per LinkedIn e Threads): servono rinnovo automatico e avvisi.

### Autorizzazioni da avviare

| Richiesta | Tempo stimato | Serve |
|---|---|---|
| Meta: app Business e verifica aziendale | 2–6 settimane (stima) | Dati societari, sito, informativa privacy |
| LinkedIn: Community Management API | 1–3 mesi (stima) | Società registrata, Pagina aziendale, video dimostrativo |
| Google: verifica dell'app | Fino a 10 giorni per la verifica OAuth | Progetto Google Cloud, dominio |
| X: account sviluppatore | Presumibilmente immediato | Credito prepagato |
| Telegram: bot | Immediato | Bot aggiunto come amministratore |

Le richieste vanno presentate dal titolare degli account. Le password dei social non servono mai: ogni profilo si collega con il login ufficiale della piattaforma.

## 3. Funzioni

| Area | Fase 1 | Fase 2 | Fase 3 |
|---|---|---|---|
| Pianificazione | Calendario mese/settimana, bozze, code, fuso orario | Importazione in blocco da Excel/CSV/Google Sheets | Orari consigliati |
| Composer | Testo comune con varianti per piattaforma, controllo dei limiti | Anteprime per piattaforma, hashtag salvati | Editor immagini leggero |
| Formati | Post, carosello, video, reel, storia | Primo commento, copertine | Promemoria per pubblicazione manuale |
| Team | Brand separati, ruoli, approvazione che blocca la pubblicazione | Commenti, storico versioni | Link di approvazione per clienti |
| Media | Caricamento e libreria per brand | Tag, ricerca, conversione video | Collegamento a Google Drive |
| Claude | Creazione e modifica bozze, importazione di un piano intero | Controllo qualità del piano, report | Suggerimenti basati sui risultati |
| Risultati | Esito di ogni pubblicazione, errori, nuovo tentativo | Metriche principali | Report PDF, inbox commenti |

Fuori ambito finché non emerge un bisogno concreto: social listening, analisi dei concorrenti, recensioni, link in bio, advocacy. Pesano molto e non servono al flusso dei piani.

## 4. Integrazione con Claude

L'app espone un server MCP protetto da login, da aggiungere a Claude come connettore personalizzato. Si usa dall'abbonamento Claude esistente, senza costi API aggiuntivi dell'app.

Flusso previsto:

1. Il piano viene prodotto in chat con Claude.
2. Claude legge brand, profili collegati e limiti di ogni piattaforma.
3. Claude carica l'intero piano come **bozze**, con testi per piattaforma, date e media.
4. L'app segnala errori: formato, durata, testo troppo lungo, media mancante, date sovrapposte.
5. Una persona approva nell'app. Solo a quel punto la coda pubblica.

Claude non può approvare né pubblicare da solo. Caricare lo stesso piano due volte aggiorna le bozze e non le duplica.

## 5. Ambiente e architettura

Ambiente scelto: **Railway**.

- Ha un connettore Claude ufficiale, quindi configurazione, deploy e log si gestiscono da qui.
- Tiene insieme sito, processo sempre attivo per la coda e database. Vercel e Supabase richiederebbero due servizi e gestiscono peggio i video lunghi.
- L'accesso si limita agli utenti invitati.

```
Browser del team ──┐
                   ├─> App web + API + MCP ──> PostgreSQL (post, coda, approvazioni)
Claude (MCP) ──────┘            │
                                └──────────> Archivio media (compatibile S3)
Worker sempre attivo <── coda in PostgreSQL
   ├─> adattatore Telegram (diretto)
   ├─> adattatore servizio di pubblicazione
   └─> adattatori diretti Meta, YouTube, LinkedIn, X (progressivi)
```

Tecnologie: TypeScript, Next.js, PostgreSQL anche per la coda (nessun Redis), FFmpeg nel worker. Ogni piattaforma sta dietro la stessa interfaccia, così cambiare fornitore non tocca il resto.

Requisiti di sicurezza e affidabilità: token cifrati nel database, accesso solo su invito, registro delle azioni, nessuna doppia pubblicazione in caso di riavvio, backup giornaliero, avviso quando un post fallisce o un accesso scade.

### Costi ricorrenti

| Voce | $/mese | Note |
|---|---|---|
| Railway Pro | 20 | Include $20 di consumo; l'eccedenza si paga |
| Servizio di pubblicazione | circa 258 | Zernio con 80 account: 2 gratis, 8 a $6, 70 a $3. Listino riportato da terzi |
| X | circa 1,50 / 20 | 100 post senza link / con link, media esclusi |
| Meta, LinkedIn, YouTube, Telegram | 0 | Nessun canone risultante |

Totale con 80 account: circa $280 al mese più X. Ogni account passato al collegamento diretto fa risparmiare circa $3 al mese. Se metà dei profili fosse Facebook e Instagram, spostarli su Meta porterebbe il totale a circa $160.

La revisione Meta è quindi la richiesta più importante: i profili sono quasi tutti di clienti e la sola autorizzazione per uso proprio non basta.

I profili si collegano a scaglioni: si parte con 2 account gratuiti per le prove, poi un cliente pilota, poi gli altri.

## 6. Fasi

| Fase | Contenuto | Si chiude quando |
|---|---|---|
| 0. Verifiche | Prova del servizio: TikTok pubblico, Pagina LinkedIn, storia Instagram, carosello. Avvio richieste Meta e LinkedIn | I quattro post di prova sono visibili da un account esterno |
| 1. Prima versione | Calendario, composer, approvazioni, media, coda, Telegram, servizio, MCP, deploy | Un piano reale di un brand passa da Claude all'approvazione alla pubblicazione |
| 2. Uso quotidiano | Importazione, anteprime, commenti, metriche, primi collegamenti diretti | Un mese completo gestito senza Vista Social o Loomly |
| 3. Estensioni | Report, approvazione clienti, inbox, altre piattaforme | Da decidere in base all'uso reale |

La Fase 1 può iniziare subito in locale, con un pubblicatore simulato. Le verifiche della Fase 0 servono prima di pubblicare davvero.

## 7. Rischi

| Rischio | Contromisura |
|---|---|
| Il servizio di pubblicazione cambia prezzi o chiude | Dati e coda restano nostri; adattatore sostituibile |
| TikTok non funziona nemmeno tramite il servizio | Bozza inviata all'app TikTok e completata a mano |
| LinkedIn rifiuta la richiesta | Le Pagine restano sul servizio |
| Le API cambiano | Manutenzione continua: è il vero costo di un'app propria |
| Post errato su un profilo cliente | Approvazione obbligatoria e registro delle azioni |

## 8. Affidabilità delle informazioni

Le pagine ufficiali di Meta, Google, TikTok e dei fornitori non erano raggiungibili dall'ambiente di lavoro. I dati vengono da estratti di ricerca, salvo quelli su Postiz, letti nel suo repository. **Prezzi e regole vanno riconfermati prima di pagare o firmare qualcosa.** Punti da provare per primi: TikTok e Telegram tramite il servizio, upload pubblico su YouTube, Pagine dei clienti su Meta.

Fonti principali:

- Meta: [livelli di accesso](https://developers.facebook.com/docs/graph-api/overview/access-levels), [pubblicazione Instagram](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [tech provider](https://developers.facebook.com/docs/development/release/tech-providers)
- LinkedIn: [Community Management](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review), [Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin)
- TikTok: [linee guida](https://developers.tiktok.com/docs/en/content-sharing-guidelines)
- YouTube: [cronologia revisioni](https://developers.google.com/youtube/data/revision_history), [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert)
- X: [prezzi API](https://docs.x.com/x-api/getting-started/pricing)
- Telegram: [Bot API](https://core.telegram.org/bots/api)
- Vista Social: [MCP](https://support.vistasocial.com/hc/en-us/articles/40393513382043), [prezzi](https://vistasocial.com/pricing)
- Postiz: [repository](https://github.com/gitroomhq/postiz-app), [approvazioni](https://github.com/gitroomhq/postiz-docs/blob/main/general/approvals.mdx)
- Zernio: [prezzi riportati da terzi](https://verifier.org/social-media-api-providers/zernio)
- Railway: [prezzi](https://railway.com/pricing), [MCP](https://docs.railway.com/ai/remote-mcp-server)
