# Architecture Context

## Stack

| Layer | Technology | Role |
| --- | --- | --- |
| Mobile Frontend | React Native + Expo (TypeScript) | Application mobile cross-platform (iOS/Android), UI Glassmorphic, gestion du cycle de vie conversationnel et biométrie native |
| UI & Styling | NativeWind (Tailwind CSS) + custom blur shaders | Système de design Glassmorphic (blur dynamique, surfaces translucides, ombres portées et micro-interactions) |
| Backend API & BFF | NestJS (Node.js + TypeScript) | Passerelle d'orchestration, API Gateway, validation DTO, gestion des machines à états finis et dispatch d'événements |
| Database & ORM | PostgreSQL + Prisma ORM | Stockage relationnel transactionnel strict avec isolation ACID, historique comptable immuable et contraintes d'intégrité |
| Cache & Message Queue | Redis + BullMQ | Gestion de l'idempotence distribuée, mise en file d'attente asynchrone des ordres PayOut, retries exponentiels et Dead Letter Queue (DLQ) |
| Pay-In Provider (EU) | Stripe API (Card Payments & PISP) | Acquiring CB (Visa/Mastercard), Apple Pay, Google Pay, gestion 3D Secure conforme DSP2/PCI-DSS et virements Open Banking |
| Pay-Out Provider (UEMOA) | Orange Money API & Hub2 / Bizao Gateway | Dénouement instantané sur wallet mobile (Cash-In) et routage interopérable (PI-SPI / GIM-UEMOA) |
| Compliance & Screening | Module AML interne + API Screening Sanctions | Filtrage automatisé des listes de sanctions (ONU, OFAC, UE, BCEAO) et contrôle des seuils de tiering réglementaire |
| Web Admin (Back-office) | Vite + React + TanStack Router + TanStack Query | Back-office de conformite et de tresorerie : revue KYC Tier 2, arbitrage des alertes AML, recherche de transactions, inspection du grand livre, rejeu de la DLQ et monitoring du float |
| Monorepo Tooling | npm workspaces + Turborepo | Orchestration des builds, tests et lint avec cache partage entre `apps/*` et `packages/*` |
| Local Infrastructure | Docker Compose (Postgres 16, Redis 7, MinIO) | Environnement de developpement reproductible ; MinIO porte les pieces KYC (les octets ne transitent jamais en base) |
| Local Storage (Mobile) | Expo SecureStore & MMKV | Persistance chiffrée des tokens d'authentification (SecureStore) et cache réactif offline des états locaux (MMKV) |

## System Boundaries

- `apps/mobile/src/screens` — Écrans principaux de l'application (vue conversationnelle, onboarding, profil, historique des transferts).
- `apps/mobile/src/components` — Composants réutilisables d'interface utilisateur (cartes glassmorphic, pills de montants, carrousels de contacts, modales de confirmation).
- `apps/mobile/src/services` — Clients HTTP vers le backend BFF, interfaçage avec les API matérielles natives (biométrie, haptique, SecureStore).
- `apps/server/src/modules/auth` — Gestion des sessions émetteurs, vérification OTP, émission et rotation des tokens JWT.
- `apps/server/src/modules/compliance` — Logique de vérification KYC (Tier 1 / Tier 2), screening LBC/FT et calcul du cumul mensuel des plafonds BCEAO.
- `apps/server/src/modules/payment-in` — Intégration des fournisseurs européens d'acquisition (Stripe, PISP Open Banking), capture et annulation (void).
- `apps/server/src/modules/payment-out` — Connecteurs d'API vers Orange Money et agrégateurs locaux (Hub2, Bizao), interrogation de statut et réconciliation de liquidité.
- `apps/server/src/modules/transaction-engine` — Cœur transactionnel : machine à états finis, contrôle d'idempotence, orchestration du 2-Phase Commit et coordination des files BullMQ.
- `apps/server/src/modules/ledger` — Grand livre comptable en partie double : enregistrement immuable des écritures de débit, crédit, commissions et soldes de préfinancement.
- `packages/shared` — Types TypeScript partagés, DTOs de contrat d'API, constantes réglementaires (parité fixe EUR/XOF = 655,957) et énumérations d'états.
- `apps/admin/src/routes` — Routes typées du back-office (file de revue KYC, alertes AML, recherche de transactions, grand livre, operations/DLQ, tresorerie, audit).
- `apps/admin/src/features` — Modules fonctionnels du back-office, un par domaine metier, consommant exclusivement `/admin/v1/*`.
- `apps/server/src/modules/admin` — Controleurs `/admin/v1/*` : revue KYC, arbitrage AML, recherche et reconciliation de transactions, inspection du ledger, rejeu DLQ, tresorerie, gestion des administrateurs, audit.
- `apps/server/src/modules/reconciliation` — Balayage des transactions indeterminees, rapprochement ledger/fournisseur et captures de solde de float.
- `packages/config` — Configurations TypeScript, ESLint et Prettier partagees par l'ensemble du monorepo.

## Storage Model

- **PostgreSQL (Database Relationnelle)** :
  - Identités utilisateurs, statuts KYC et profils bénéficiaires.
  - Transactions principales avec références de suivi externes (Stripe PaymentIntent ID, Mobile Money Reference).
  - Écritures comptables en double-partie (Ledger entries) avec contraintes d'unicité et horodatage immuable.
  - Journal d'audit et logs d'exécution réglementaires LBC/FT.
- **Redis (Cache & Fast Storage)** :
  - Clés d'idempotence actives avec verrou distribué (`Redlock`) et TTL d'expiration.
  - Files d'attente BullMQ pour les tâches asynchrones de PayOut, vérifications de webhooks et gestion de la DLQ.
  - Cache des soldes estimés du compte de préfinancement local pour monitoring temps réel.
- **Expo SecureStore (Stockage Mobile Sécurisé)** :
  - Stockage des refresh tokens JWT, des clés biométriques et des préférences de sécurité locale du device.

## Auth and Access Model

- **Authentification Utilisateur** : Chaque utilisateur est identifié par son numéro de téléphone validé par OTP SMS. Les sessions API sont sécurisées par une paire Access Token (courte durée, JWT) / Refresh Token chiffré.
- **Authentification Step-up** : Toute mutation critique (déclenchement d'un transfert d'argent, modification des plafonds, ajout d'un bénéficiaire) requiert un défi biométrique local (FaceID / Fingerprint) ou le code PIN de sécurité de l'application avant l'envoi de la commande signée.
- **Authentification Administrateur (Back-office)** : Les administrateurs constituent un referentiel d'identites **distinct** (`AdminUser`), authentifie par email + mot de passe (argon2id) + TOTP obligatoire.
  - Les jetons admin sont signes avec une **paire de cles differente** de celle des jetons utilisateurs et portent `aud: "corridor:admin"`. Un jeton utilisateur vole est donc structurellement incapable d'atteindre une route `/admin/v1/*` : la verification echoue a la signature, et non sur un controle de role qu'un developpeur pourrait oublier d'appliquer.
  - Le refresh admin est un cookie `httpOnly` / `Secure` / `SameSite=Strict` adosse a une ligne `AdminSession` revocable cote serveur, avec expiration sur inactivite de 15 minutes.
  - Le controle d'acces est un RBAC a **refus par defaut** : un controleur depourvu de declaration de role explicite est rejete. Les ajustements de grand livre et les remboursements exigent un double controle (deux approbateurs distincts).
  - Toute lecture de piece KYC et tout export de grand livre sont journalises dans `AuditLog`.
- **Separation des Roles de Base de Donnees** : Deux roles Postgres distincts. `app_migrator` est proprietaire du schema et n'est utilise que par `prisma migrate`. `app_runtime` porte la connexion applicative et ne possede **ni** `UPDATE`, `DELETE` ou `TRUNCATE` sur `ledger_entries`, `ledger_transactions` et `audit_logs` : n'etant pas proprietaire des tables, il ne peut pas non plus desactiver les triggers d'immuabilite. C'est cette couche qui fait tenir l'invariant #3 face a un bug applicatif comme a une credential compromise.
- **Contrôle d'Accès & Propriété des Ressources** :
  - Un utilisateur ne peut requêter ou modifier que les transactions, bénéficiaires et justificatifs KYC dont il est le propriétaire direct (`sender_id = req.user.id`).
  - Les contrôles d'autorisation sont appliqués systématiquement au niveau des Guards NestJS en amont de toute couche de service.
  - Les endpoints de webhooks (Stripe, Orange Money, Hub2) valident obligatoirement les signatures cryptographiques (`HMAC-SHA256`) des fournisseurs avant tout traitement.

## Invariants

1. **Idempotence Absolue & Unicité Transactionnelle** : Chaque requête d'initiation ou d'exécution de paiement doit obligatoirement inclure un header `Idempotency-Key` (UUIDv7). Aucune écriture transactionnelle ne peut être exécutée deux fois avec la même clé.
2. **Ordre Strict du 2-Phase Commit Financier** : Les fonds européens de Pay-In doivent être autorisés/réservés (`RESERVED`) avec succès AVANT que l'ordre de décaissement Pay-Out ne soit envoyé au wallet local. La capture définitive du Pay-In ne s'opère qu'après confirmation formelle ou ordonnancement garanti du décaissement.
3. **Immuabilité Intégrale du Grand Livre (Ledger)** : Aucune ligne du grand livre comptable ne peut faire l'objet d'un `UPDATE` ou d'un `DELETE`. Toute régularisation, annulation ou échec donne obligatoirement lieu à une nouvelle écriture compensatoire en partie double (`REVERSAL` / `REFUND`).
4. **Vérification de Conformité Préalable au Débit** : Aucun débit de carte ou ordre de paiement ne peut être initié sans validation préalable des contrôles de screening LBC/FT et vérification que le cumul glissant mensuel de l'expéditeur ne dépasse pas son plafond de Tiering BCEAO autorisé.
5. **Parité Fixe Non Altérable** : La parité 1 EUR = 655,957 FCFA est codée comme une constante immuable du domaine financier. Le système interdit toute surcharge ou dérive arbitraire de taux de change lors des calculs de devis.