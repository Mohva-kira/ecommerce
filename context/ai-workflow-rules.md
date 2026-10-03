# AI Workflow Rules

## Approach

Construire ce projet de façon strictement incrémentale en suivant un flux guidé par les spécifications (Spec-Driven Development)[cite: 5]. Les fichiers présents dans `context/` font autorité sur ce qui doit être développé, comment le construire et l'état d'avancement réel du projet[cite: 5]. L'implémentation doit impérativement se conformer à ces spécifications sans jamais déduire, spéculer ou inventer de comportements non documentés[cite: 5].

## Scoping Rules

- Travailler exclusivement sur une seule unité de travail (`Unit NN`) à la fois[cite: 5].
- Privilégier les incréments restreints et vérifiables plutôt que des refactorisations spéculatives ou massives[cite: 5].
- Ne jamais croiser plusieurs frontières de responsabilités système au sein d'une seule étape d'implémentation (ex: ne pas modifier l'UI mobile et le schéma de base de données backend dans la même unité)[cite: 5].
- Tout changement de code doit répondre directement à l'objectif de l'unité active sans déborder sur les fonctionnalités adjacentes.

## When to Split Work

Diviser immédiatement une unité ou étape de travail si elle associe[cite: 5] :
- Des modifications d'UI/UX mobile et de la logique de file asynchrone (BullMQ / Redis)[cite: 5].
- Des modifications de schéma de données (Prisma) avec des intégrations d'APIs externes (Stripe ou Orange Money)[cite: 5].
- Des mutations financières critiques (Pay-In/Pay-Out) et des règles d'affichage d'écran.
- Tout comportement ou règle de gestion dont la définition n'est pas explicite dans les fichiers de contexte[cite: 5].

Si une modification ne peut pas être testée et validée de bout en bout en quelques minutes, le périmètre est trop large : scinder immédiatement l'unité[cite: 5].

## Handling Missing Requirements

- Ne jamais concevoir de logique produit, de taux de change variable ou de comportement financier non spécifié dans les fichiers de contexte[cite: 5].
- Si une spécification est ambiguë, la consigner et la clarifier dans le fichier de contexte pertinent avant d'écrire la moindre ligne de code[cite: 5].
- Si une exigence ou un cas limite manque (ex: gestion d'un timeout webhook Orange Money non documenté), l'enregistrer obligatoirement sous la section `Open Questions` de `progress-tracker.md` avant de poursuivre[cite: 5].

## Protected Files

Ne jamais modifier les fichiers suivants sans consigne explicite formulée dans la spec active[cite: 5] :
- `prisma/migrations/*` : migrations de base de données déjà générées et appliquées.
- `packages/shared/src/constants/currency.ts` : constante de parité fixe EUR/XOF (655,957).
- Fichiers de configuration de bas niveau (`tsconfig.json`, configuration SSL, intercepteurs globaux d'idempotence).
- Fichiers générés automatiquement par les outils de build ou de types.

## Keeping Docs in Sync

Mettre à jour immédiatement le fichier de contexte approprié dès qu'une implémentation modifie[cite: 5] :
- L'architecture système ou les frontières de dossiers (`context/architecture.md`)[cite: 5].
- Les modèles de stockage, schémas de données ou règles de cache (`context/architecture.md`)[cite: 5].
- Les conventions TypeScript, schémas DTO ou règles de code (`context/code-standards.md`)[cite: 5].
- Le périmètre fonctionnel in-scope ou out-of-scope (`context/project-overview.md`)[cite: 5].
- L'avancement des phases et les décisions actées (`context/progress-tracker.md`)[cite: 4, 5].

## Before Moving to the Next Unit

1. L'unité courante s'exécute et fonctionne de bout en bout dans son périmètre strict[cite: 5].
2. Aucun invariant financier ou architectural documenté dans `architecture.md` n'a été enfreint (idempotence UUIDv7, append-only ledger, vérification KYC/AML préalable)[cite: 5].
3. La checklist de vérification de la spec d'unité est entièrement validée.
4. Le fichier `progress-tracker.md` a été mis à jour (déplacement de l'unité dans `Completed` et mise à jour de `Next Up`)[cite: 5].
5. Les commandes `npm run build` et `npm run test` s'exécutent avec succès sans erreur ni warning TypeScript bloquant[cite: 5].