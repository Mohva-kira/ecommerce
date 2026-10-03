# Corridor Transfer (Europe -> UEMOA)

## Overview

Corridor Transfer est une application mobile de transfert d'argent transfrontalier (cross-border) conçue pour la diaspora ouest-africaine résidant en Europe souhaitant envoyer des fonds instantanément vers des comptes Mobile Money (Orange Money et partenaires régionaux) dans la zone UEMOA. L'application résout les frictions traditionnelles d'onboarding lourd, d'interfaces formulaires rigides et de frais de change opaques en proposant une expérience interactive « Agent-First » en langage naturel et Glassmorphic, couplée à une stricte parité fixe EUR/XOF (1 EUR = 655,957 FCFA) et un moteur transactionnel asynchrone sécurisé garantissant l'intégrité des fonds et la conformité conjointe DSP2 / RGPD / BCEAO.

## Goals

1. **Latence de bout en bout < 60 secondes** : Garantir un dénouement transactionnel complet (du débit CB Pay-In au crédit effectif du wallet Pay-Out) en moins d'une minute pour 95 % des transactions nominales.
2. **Zéro double-débit et zéro double-crédit** : Atteindre 100 % d'idempotence transactionnelle sur le cycle de vie grâce à des clés uniques UUIDv7 et un protocole 2-Phase Commit distribué.
3. **Conformité réglementaire totale (DSP2, AML-CFT, BCEAO)** : Automatiser le screening anti-blanchiment/sanctions et respecter le plafonnement allégé BCEAO de 200 000 FCFA/mois au Niveau 1 tout en bloquant toute transaction non conforme.
4. **Fluidité du parcours conversationnel** : Réduire le temps moyen d'initiation d'un transfert à moins de 30 secondes pour un utilisateur récurrent via des composants UI contextuels (pills de montant, cartes contacts).

## Core User Flow

1. **Authentification & Session** : L'utilisateur ouvre l'application et s'authentifie par biométrie locale ou OTP SMS.
2. **Initiation conversationnelle** : L'assistant virtuel accueille l'utilisateur et lui demande le montant souhaité en affichant des suggestions rapides (pills : 50 €, 100 €, 250 € ou saisie libre).
3. **Conversion & Devis en temps réel** : Dès sélection du montant, le système affiche la conversion instantanée à la parité fixe légale (1 EUR = 655,957 FCFA) ainsi que les frais de service transparents.
4. **Sélection du Bénéficiaire** : L'assistant sollicite le destinataire en affichant la liste des contacts récents (cartes rapides) ou un champ d'ajout pour un nouveau numéro international (+225, +221, etc.).
5. **Vérification de Conformité & KYC** : Le système vérifie en tâche de fond les seuils de tiering de l'émetteur (Niveau 1 <= 200 000 FCFA/mois ou demande de step-up Niveau 2) et effectue le screening des listes de sanctions.
6. **Récapitulatif Glassmorphic** : L'interface affiche une cartouche récapitulative détaillée (montant débité en EUR, montant net reçu en FCFA, opérateur de réception, frais, délai estimé).
7. **Confirmation & Step-up Sécurisé** : L'utilisateur appuie sur « Confirmer et Payer », validant l'opération via FaceID/Fingerprint (ou code PIN de secours) et complétant le challenge 3D Secure côté Pay-In si exigé.
8. **Orchestration Pay-In & Pay-Out** : Le backend réserve les fonds côté Europe (Stripe / PISP), ordonne le décaissement instantané sur le wallet Orange Money via le compte de préfinancement local, puis capture définitivement le Pay-In.
9. **Notification & Reçu** : L'écran conversationnel bascule sur un état de succès avec confirmation visuelle, référence de transaction unique, et notification push/SMS envoyée à l'expéditeur et au bénéficiaire.

## Features

### Expérience Utilisateur & Agent Conversationnel

- **Interface Agent-First** : Assistant virtuel contextuel guidant l'envoi pas-à-pas en langage naturel.
- **Design System Glassmorphic** : Surfaces translucides en flou dynamique (`backdrop-filter: blur(16px)`), bordures subtiles lumineuses et ombres diffuses.
- **Composants d'Action Rapide** : Pills de sélection de montants préconfigurés, carrousels de contacts récents, et skeleton loaders pendant les résolutions d'API.
- **Authentification Step-up & Biométrie** : Validation locale des transferts par FaceID / Empreinte digitale avec fallback code PIN 4 chiffres.

### Moteur de Transfert & Conformité

- **Calculateur de Taux Fixe & Frais** : Application stricte de la parité 1 EUR = 655,957 FCFA sans marge de change cachée et ventilation explicite des frais de service.
- **Tiering KYC Progressif** :
  - *Niveau 1* : Onboarding allégé (OTP téléphone, nom, date de naissance) plafonné à 200 000 FCFA/mois selon les seuils d'inclusion financière BCEAO.
  - *Niveau 2* : Enrôlement complet (pièce d'identité CNI/Passeport/Titre de séjour + liveness check vidéo/selfie) pour déblocage des plafonds supérieurs.
- **Screening LBC/FT Automatisé** : Vérification asynchrone des sanctions internationales (ONU, OFAC, UE) et des alertes BCEAO avant validation du transfert.

### Orchestration de Paiement & Ledger

- **Passerelle Pay-In Multi-Fournisseurs** : Encaissement par carte bancaire (Visa/Mastercard, Apple Pay, Google Pay via Stripe) et initiation de virement instantané européen DSP2 (Open Banking PISP).
- **Passerelle Pay-Out Local** : Intégration directe aux API Orange Money Partner et agrégateurs locaux (Hub2, Bizao) pour le crédit instantané du wallet destinataire, avec compatibilité interopérable PI-SPI / GIM-UEMOA.
- **Moteur Transactionnel à Double-Partie (Ledger)** : Journalisation comptable immuable de chaque débit/crédit (`RESERVED`, `CAPTURED`, `DISBURSED`, `REFUNDED`).
- **Gestion des Échecs & DLQ** : Reversement automatique (void/refund Stripe) en cas de rejet Pay-Out avec mise en file d'attente d'exception (Dead Letter Queue Redis/BullMQ).

### Back-Office de Conformite et de Tresorerie (Web Admin)

- **File de Revue KYC Tier 2** : Consultation des pieces d'identite via URL presignee de courte duree (chaque consultation etant auditee), approbation ou rejet motive, et relevement de palier justifie.
- **Arbitrage des Alertes LBC/FT** : Traitement des correspondances potentielles de listes de sanctions, avec detail du score, des listes touchees et de la version de liste utilisee.
- **Recherche et Reconciliation de Transactions** : Recherche multi-criteres et vue chronologique unifiee par transaction (historique d'etats, ecritures comptables, webhooks recus, jobs de file), resolution manuelle des transactions indeterminees et remboursement sous double controle.
- **Inspection du Grand Livre** : Soldes par compte, ecritures detaillees, balance generale par devise et exposition du pont de change EUR/XOF.
- **Operations et File d'Exception (DLQ)** : Inspection et rejeu des jobs en echec, profondeur des files, mise en pause et reprise.
- **Monitoring du Float de Prefinancement** : Comparaison du solde declare par le fournisseur au solde comptable, delta, jours de couverture au rythme de consommation courant, et enregistrement des reapprovisionnements.

## Scope

### In Scope

- Application mobile cross-platform (React Native / Expo).
- Back-office web de conformite et de tresorerie (Vite + React + TanStack Router), avec referentiel d'administrateurs et RBAC distincts de l'authentification utilisateur.
- Backend d'orchestration d'API (BFF NestJS) avec architecture modulaire PayIn, PayOut, Ledger et Compliance.
- Intégration Pay-In Stripe (Carte bancaire & 3D Secure).
  - *Phase 2* : le leg d'initiation de virement instantane DSP2 (Open Banking PISP) est reporte. Un paiement PISP est irrevocable : il n'existe ni autorisation ni capture, donc le protocole 2-Phase Commit de l'invariant #2 ne s'y applique pas et il demande un modele de compensation distinct (remboursement aval uniquement). Il sera implemente comme un `PayInProvider` separe a machine a etats reduite.
- Intégration Pay-Out Orange Money (Côte d'Ivoire, Sénégal) via API partenaire directe ou agrégateur local certifié.
- Gestion du calcul de parité fixe EUR/XOF (655,957) et des frais de commission.
- Mécanisme d'idempotence strict par transaction (UUIDv7).
- Système de gestion de KYC Tier 1 (OTP + vérification identité allégée) et Tier 2 (fourniture de pièces d'identité).
- Module de gestion des notifications (Push, SMS, reçus in-app).

### Out of Scope

- Corridors inverses (départ Afrique vers Europe).
- Transferts de cryptomonnaies ou intégration de stablecoins.
- Distribution d'espèces physiques en agence sans wallet (Cash Pickup / Guichet physique).
- Comptes multi-devises avec conservation de solde long terme pour l'utilisateur (l'application agit comme transitaire sans tenue de compte de dépôt client).
- Cartes de débit physiques ou virtuelles rattachées à l'application pour les utilisateurs.
- Intégration d'autres devises d'Afrique centrale (CEMAC / XAF) pour cette phase initiale.

## Success Criteria

1. Un utilisateur résidant en Europe peut installer l'application, s'authentifier par OTP et compléter une transaction de 50 € vers un numéro Orange Money en Côte d'Ivoire en moins de 60 secondes.
2. Chaque transaction initiée génère une clé d'idempotence unique UUIDv7 garantissant qu'aucun clic répété ou coupure réseau ne provoque de double débit bancaire ou de double versement mobile.
3. Le montant crédité en FCFA sur le compte mobile du destinataire respecte rigoureusement la parité officielle 1 EUR = 655,957 FCFA, et les frais de service prélevés correspondent fidèlement au montant validé lors de la simulation.
4. Toute tentative de dépassement du plafond de 200 000 FCFA mensuel par un utilisateur de Niveau 1 bloque immédiatement la transaction et déclenche le flux de collecte de pièces KYC Niveau 2.
5. En cas de simulation de rejet ou indisponibilité de l'API de Pay-Out opérateur, l'autorisation bancaire Stripe est automatiquement annulée (void) ou remboursée sous 15 secondes sans perte de fonds pour l'utilisateur.