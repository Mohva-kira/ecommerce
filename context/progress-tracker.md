# Progress Tracker

Update this file after every meaningful implementation change.

## Current Phase

- Phase 1 : Construction du monorepo (Vague 0 terminee, Vague 1 en cours)

## Current Goal

Livrer les trois applications du monorepo (`apps/server`, `apps/mobile`, `apps/admin`)
sur le contrat fige de `packages/shared`, demarrables en local via Docker Compose avec
des adapters fournisseurs stub deterministes.

## Completed

- Specification fonctionnelle et perimetre : `context/project-overview.md` defini.
- Architecture technique, flux transactionnels et invariants : `context/architecture.md` valide.
- Standards de code, typage strict et conventions d'API : `context/code-standards.md` etabli.
- Regles de workflow et contexte UI : `ai-workflow-rules.md` et `ui-context.md` etablis.
- **Unit 00 — Mise a jour des specifications** : ajout du back-office web (frontieres
  `apps/admin/*`, modele d'auth administrateur, roles Postgres `app_migrator` / `app_runtime`,
  theme admin clair dense), report du leg PISP en phase 2, consignation des questions ouvertes.
- **Unit 01 — Initialisation du monorepo** : npm workspaces + Turborepo, `docker-compose.yml`
  (Postgres 16, Redis 7, MinIO), `.env.example` valide par zod cote serveur, `packages/config`
  (tsconfig base / node / react, ESLint base interdisant `any` et l'arithmetique flottante sur
  les montants, Prettier). L'ancienne application Expo plate est archivee sous `_legacy/`.
- **Unit 02 — `packages/shared`, le contrat** : parite EUR/XOF en rationnel exact BigInt
  (fichier protege), helpers de conversion et de formatage sans flottant, les 20 etats de la
  machine a etats avec les ensembles terminaux et comptant au plafond, enums de corridor / KYC /
  ledger / conformite / fournisseurs / RBAC, registre des codes d'erreur, enveloppe de reponse
  unifiee, DTOs zod (auth, devis, beneficiaire, transfert, KYC). 29 tests verts, lint et
  typecheck sans warning.

- **Unit 03 — `apps/server` (code complet, partiellement verifie)** : schema Prisma + 7 migrations
  (dont `admin_approvals`), grand livre immuable et journaux J1-J5, FSM a 20 etats, conformite
  (verdict, plafond avec verrou consultatif, screening fail-closed), adapters Stripe / Orange Money /
  stubs (etat dans Redis), files BullMQ + DLQ, API utilisateur `/v1`, API admin `/admin/v1` complete
  (auth TOTP, KYC, AML, transactions + timeline, ledger, ops/DLQ, tresorerie, audit, administrateurs,
  double controle par approbations), seed de dev. Typecheck, lint et 140 tests unitaires verts.
  **Non encore execute** : tests d'integration et e2e (Docker indisponible au moment de la derniere
  session) ; l'application n'a donc pas encore demarre contre une vraie base.
- Les types de l'API admin vivent desormais dans `@corridor/shared` (`src/admin/`).

## In Progress

- **Unit 03b — verification du serveur** : demarrer l'API et le worker contre Postgres/Redis,
  tests d'integration (immuabilite du ledger, idempotence concurrente, plafond) et e2e des 5 criteres.
- **Unit 04 — `apps/mobile`** : reconstruction conforme au design system Glassmorphic.
- **Unit 05 — `apps/admin`** : back-office Vite + React + TanStack Router.

## Next Up

- **Unit 06 — Integration** : cablage mobile <-> server <-> admin contre les adapters stub,
  scenarios de bout en bout des 5 criteres de succes, suppression de `_legacy/`.

## Open Questions

Consignees avant implementation, conformement a `ai-workflow-rules.md` ("Handling Missing
Requirements"). Chaque point a une valeur par defaut **configurable** afin de ne pas bloquer
le developpement ; aucune n'est une decision d'ingenierie definitive.

### Conformite reglementaire

1. **Fenetre du plafond BCEAO — contradiction interne aux specs.** `architecture.md`
   invariant #4 dit « cumul glissant mensuel », `project-overview.md` dit « 200 000 FCFA/mois ».
   Les deux regles diffuent materiellement : 200 000 le 20 janvier puis 200 000 le 1er fevrier
   est bloque par la premiere et autorise par la seconde. **Defaut retenu : `ROLLING_30D`**
   (lecture la plus stricte, et `architecture.md` est le document normatif), commutable par
   `COMPLIANCE_CEILING_WINDOW`. `COMPLIANCE_TZ=UTC` — une regle en mois calendaire n'a pas de
   sens sans fuseau fixe. A trancher par le responsable conformite contre le texte de
   l'instruction BCEAO.
2. **Assiette du plafond.** Le plafond est libelle en XOF mais le debit est en EUR : porte-t-il
   sur le principal converti ou sur le brut frais inclus ? Ecart d'environ 3 % de l'allocation
   effective a la limite. **Defaut : `payoutXofUnits` (principal).**
3. **Valeur du plafond Tier 2.** Les specs disent « plafonds superieurs » sans jamais nommer de
   montant, ce qui rend la branche Tier 2 non implementable en dur. **Defaut :
   `TIER_2_CEILING_XOF=5000000`, a sourcer dans l'instruction BCEAO avant lancement.**
4. **Bareme de frais.** « Frais transparents » sans montant, palier ni minimum. Bloque le moteur
   de devis, donc tout le parcours. **Defaut : table `FeeRule` versionnee en base**, les valeurs
   peuvent donc arriver tardivement sans changement de code.
5. **Retention AML contre droit a l'effacement RGPD.** Une demande d'effacement qui supprimerait
   les preuves de screening constitue elle-meme un manquement. **Defaut : marqueur de
   conservation legale** — effacement des champs de profil, conservation pseudonymisee de
   `AmlScreening`, `AuditLog` et du grand livre sous base legale documentee.
6. **Sourcing des listes de sanctions.** « API Screening Sanctions » sans fournisseur ni SLA de
   rafraichissement. Le replica local en a besoin d'une source et d'une licence. **Defaut :
   rafraichissement maximal 24 h, avec alerte si le replica est perime.**
7. **Modele de licence et emetteur de reference** (EMI, agent d'EMI, ou etablissement de
   paiement ; quel Etat membre ?). Determine si Stripe peut etre utilise de cette facon, si le
   cantonnement des fonds clients s'applique, et donc si `USER_LIABILITY` doit etre adosse a un
   compte de cantonnement segregue. **Doit etre tranche avant la production.**

### Arithmetique et comptabilite

8. **Sens de l'arrondi et destinataire du residu.** Non specifie, alors que cela contredit
   directement « parite rigoureuse » du critere de succes #3 : un envoi de 50 EUR credite
   32 797 FCFA au lieu de 32 797,85. **Defaut : `floor`, residu accumule en rationnel exact puis
   balaye quotidiennement vers une ligne de revenu `FX_ROUNDING` auditable et divulguee sur le
   recu** — c'est precisement ce qu'un regulateur demandera au titre de l'invariant #5.
9. **Politique de remboursement des frais en cas de compensation.** Si le Pay-Out echoue apres
   capture, les frais sont-ils rembourses ? Determine le journal J5 et l'exposition au droit de
   la consommation. **Defaut : remboursement du brut, frais inclus — le service n'a pas ete
   rendu.**

### Moteur transactionnel

10. **SLA de resolution de `PAYOUT_UNKNOWN` et sort de l'autorisation en suspens.** Le critere
    de succes #5 promet une annulation sous 15 s, mais un decaissement indetermine ne doit
    surtout **pas** etre annule, et une autorisation carte expire sous environ 7 jours. Les deux
    exigences sont en conflit. **Defaut : jamais d'annulation automatique depuis `UNKNOWN` ;
    escalade ferme a T+5 min ; le SLA de 15 s ne s'applique qu'aux `PAYOUT_REJECTED`
    deterministes.**
11. **Comportement en cas d'epuisement du float.** L'ordre impose par l'invariant #2 autorise la
    carte avant de savoir si le float couvre le decaissement. **Defaut : reservation de float
    pre-flight avant autorisation, sinon `SERVICE_TEMPORARILY_UNAVAILABLE`.** Lie a la question
    historique sur le dimensionnement du float.
12. **Dimensionnement initial et cadence de reapprovisionnement du compte de prefinancement
    local (float FCFA)** aupres de la banque partenaire. *(question ouverte d'origine)*
13. **Frais operateur et montants minimum / maximum de wallet.** Non modelises. Un payout se
    fait rejeter chez l'operateur pour un montant hors limites, apres que la carte a ete
    autorisee. **Defaut : limites par operateur en configuration, validees au moment du devis.**
14. **Fenetre d'abandon 3DS / timeout d'autorisation.** Non specifiee : des transactions
    resteraient bloquees indefiniment en `AWAITING_PAYIN_AUTH`, holds de plafond jamais liberes.
    **Defaut : balayage a 15 minutes vers `PAYIN_FAILED`.**
15. **Duree de validite d'un devis** et comportement si le bareme change entre devis et
    confirmation. Sans cela le critere #3 est inopposable. **Defaut : TTL 15 min, `expiresAt`
    porte par le devis, re-devis obligatoire ensuite.**
16. **Ordre et retard de livraison des webhooks** (confirmation de payout arrivant avant
    l'enregistrement du dispatch, evenements Stripe desordonnes). **Defaut : persistance du
    webhook avant traitement, re-enfilement borne, transitions idempotentes et tolerantes aux
    arrivees tardives.**
17. **Verification du nom du beneficiaire.** Les operateurs renvoient souvent le nom du
    detenteur du wallet ; les specs ne disent pas si une divergence bloque. Vecteur de fraude et
    d'erreur de destinataire significatif, et desormais exige par certains regulateurs
    (confirmation of payee). **Defaut : afficher le nom renvoye par l'operateur dans le
    recapitulatif avant confirmation, lorsque le fournisseur expose une recherche de nom.**

### Integration et architecture

18. **API Orange Money Partner directe contre agregateur local (Hub2 ou Bizao)** pour le
    lancement en Cote d'Ivoire et au Senegal. *(question ouverte d'origine)* Les formats de
    webhook, les semantiques d'idempotence et les vocabulaires de statut diffuent assez pour
    qu'une mauvaise abstraction fuie. **Mitigation : le port `PayOutProvider` et son routeur
    par `pays:operateur` rendent le choix reversible sans reecriture.**
19. **Leg PISP / Open Banking.** Liste In Scope mais depourvu d'etats, de fournisseur et de
    modele d'autorisation. Un paiement PISP est irrevocable : il n'y a ni autorisation ni
    capture, donc le 2-Phase Commit de l'invariant #2 y est **structurellement impossible**.
    **Defaut : carte uniquement en phase 1 ; PISP comme `PayInProvider` distinct a machine a
    etats reduite en phase 2.** Acte dans `project-overview.md`.

## Architecture Decisions

- **Idempotence native via UUIDv7** : Generation systematique de la cle des l'initiation du flux
  conversationnel pour garantir l'unicite et le tri chronologique des transactions sans collision.
- **Protocole 2-Phase Commit Financier** : Reservation (Authorize) du Pay-In Stripe avant
  declenchement du Pay-Out Orange Money, avec capture definitive post-denouement.
- **Ledger Immuable en Partie Double** : Enregistrement append-only strict, sans possibilite
  d'`UPDATE` ni de `DELETE` en base.
- **Parite EUR/XOF codee en dur (655,957)** : Constante financiere immuable, exprimee en
  **rationnel exact BigInt** (655957 / 1000) et non en flottant — le double le plus proche de
  655.957 vaut 655.95699999999999363, ce qui ferait deriver les gros montants.
- **Immuabilite du grand livre defendue en trois couches** : triggers Postgres au niveau
  `STATEMENT` (qui attrapent aussi `TRUNCATE`, contrairement au niveau `ROW`), revocation des
  privileges `UPDATE`/`DELETE`/`TRUNCATE` sur le role applicatif `app_runtime` (qui, n'etant pas
  proprietaire des tables, ne peut pas desactiver les triggers), et extension du client Prisma
  pour un echec lisible en developpement. Ne reposer que sur une seule couche est la facon dont
  cet invariant s'erode silencieusement.
- **`(txId, kind)` unique sur les journaux comptables** : cette seule contrainte rend chaque
  transition monetaire idempotente au niveau du grand livre, independamment de BullMQ — un worker
  rejoue ne peut physiquement pas double-poster.
- **Contrainte d'equilibre differee (`INITIALLY DEFERRED`)** : debits = credits par journal
  **et par devise**, verifiee au COMMIT. Differee par necessite : les lignes sont inserees une
  par une, l'egalite n'est vraie qu'a la validation.
- **Deux livres de devises relies par un compte de pont `FX_CLEARING`** : un journal ne mélange
  jamais deux devises de facon a exiger un taux pour s'equilibrer. Les legs EUR et XOF d'une
  conversion sont deux journaux equilibres separes, lies par `txId` et `kind`.
- **`PAYOUT_UNKNOWN` et `CAPTURE_FAILED` comme etats de premiere classe** : replier un
  decaissement indetermine sur un rejet est exactement ce qui cree les pertes de fonds — on
  annule l'autorisation, puis l'operateur regle le decaissement quand meme.
- **`UNKNOWN` comme valeur de retour, pas comme exception** : une exception se fait attraper
  generiquement et se relit comme un echec, la ou une union discriminee force l'appelant a
  traiter l'indetermination.
- **Redis est une optimisation, Postgres est la verite** sur l'idempotence : si Redis devient
  indisponible, l'index unique `(scope, key)` garantit seul l'exactement-une-fois. On perd de la
  latence, pas la correction. L'inverse signifierait qu'une eviction Redis provoque un double
  debit carte.
- **Controle de conformite bloquant synchrone contre un replica local de listes de sanctions** :
  l'invariant #4 exige que le screening precede tout debit, tandis que `project-overview.md` le
  decrit comme asynchrone. Resolution : le controle **gatant** est synchrone contre le replica
  local indexe ; l'enrichissement via l'API externe est asynchrone apres reponse et ne peut que
  **degrader** une transaction, jamais debloquer un transfert refuse. Une API de screening
  injoignable donne `ERROR`, traite comme `POTENTIAL_MATCH` — fail-closed.
- **Adapters stub livres dans `src`, pas dans `test`**, deterministes et scenarises par suffixe
  de MSISDN. C'est ce qui rend le critere de succes #5 testable de bout en bout et donne a
  `apps/mobile` un backend entierement hors-ligne.
- **Cles de signature JWT separees pour les utilisateurs et les administrateurs**, avec des
  `aud` distincts : un jeton utilisateur vole echoue a la verification de signature, et non sur
  un controle de role qu'un developpeur pourrait oublier.
- **Frontieres de modules appliquees mecaniquement** (ESLint `no-restricted-imports` +
  dependency-cruiser) : sans cela, la « separation stricte des contextes » de
  `code-standards.md` reste un voeu plutot qu'une propriete verifiable.

## Session Notes

- Les six fichiers de `context/` sont a jour et font autorite.
- Le code mobile issu du template `ecommerce` presentait trois ecarts bloquants aux specs
  (taux 655 au lieu de 655,957 ; regex telephone `+223` Mali au lieu des corridors `+225` / `+221` ;
  services entierement mockes). Decision prise de reconstruire `apps/mobile` de zero plutot que de
  corriger ; l'ancien code est archive sous `_legacy/` comme reference et sera supprime en Unit 06.
- `packages/shared` est le contrat fige dont dependent les trois applications. Toute evolution de
  DTO ou d'enum s'y fait d'abord, jamais dans une application.
