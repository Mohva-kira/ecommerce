# Code Standards

## General

- **Principe de responsabilité unique** : Chaque contrôleur, service, composant ou use-case remplit une seule fonction clairement délimitée.
- **Résolution à la source** : Corriger systématiquement les causes fondamentales des bugs sans superposer de correctifs temporaires ou de hacks défensifs.
- **Séparation stricte des contextes** : Ne jamais mélanger la logique métier financière, les protocoles réseau et l'affichage d'interface au sein d'un même module.
- **Fail-Safe & Prévisibilité financière** : En cas de doute ou d'anomalie réseau, le système doit basculer vers un état sûr (annulation/mise en attente) sans jamais supposer la réussite d'un décaissement non vérifié.

## TypeScript

- **Strict Mode obligatoire** : Le mode strict de TypeScript (`strict: true`) est activé sur l'ensemble du monorepo sans exception.
- **Bannissement du type `any`** : Interdiction totale d'utiliser `any` ; utiliser des types stricts, des unions discriminées ou `unknown` combiné avec un narrowed type.
- **Validation stricte aux frontières** : Toutes les entrées externes (payloads d'API, réponses de passerelles de paiement, webhooks) doivent être validées via `zod` ou `class-validator` avant traitement métier.
- **Typage des montants financiers** : Interdiction d'utiliser des types flottants imprécis pour les calculs de centimes ou de FCFA ; utiliser des entiers (centimes d'euros, unités FCFA entières) ou des bibliothèques arithmétiques de précision (`bignumber.js` / `decimal.js`).

## NestJS (Backend BFF & Core Engine)

- **Architecture en couches étanches** : Respecter le flux `Controller -> Service -> Repository/Ledger` sans court-circuit direct.
- **Idempotence déclarative** : Tout endpoint de mutation financière doit appliquer un intercepteur ou garde d'idempotence (`@UseGuards(IdempotencyGuard)`).
- **Gestion centralisée des exceptions** : Utiliser des filtres d'exception personnalisés (`RpcExceptionFilter`, `HttpExceptionFilter`) pour mapper précisément les codes d'erreur réglementaires ou techniques.
- **Découplage asynchrone** : Les opérations lentes (appels d'API tierces, webhooks, envois de notifications) doivent être systématiquement déléguées aux processeurs de file BullMQ plutôt qu'exécutées dans le cycle requête/réponse.

## React Native & Expo (Mobile Frontend)

- **Composants atomiques et typés** : Exposer des props strictement typées (`interface Props`) pour chaque composant UI avec gestion explicite des états de chargement (`isLoading`) et d'erreur (`hasError`).
- **Isolation de la logique métier** : Déporter la gestion des flux conversationnels et d'état dans des hooks personnalisés (`useTransferFlow`, `useKycTier`) séparés des composants de rendu.
- **Gestion des interactions matérielles** : Encapsuler les appels de biométrie (`expo-local-authentication`) et de stockage sécurisé (`expo-secure-store`) dans des wrappers abstraits avec fallbacks prévus (ex: code PIN).
- **Performance de rendu** : Mémoriser les calculs lourds de devis ou de listes de contacts via `useMemo` et `useCallback` pour garantir 60 FPS constants lors des animations glassmorphic.

## Styling

- **Design Tokens exclusifs** : Utiliser impérativement les tokens de couleur et d'espacement définis dans `ui-context.md` (via NativeWind/Tailwind) ; aucune valeur hexadécimale brute en dur dans le code.
- **Cohérence Glassmorphic** : Appliquer les classes et shaders de translucidité (`backdrop-blur-md`, `bg-white/10`, `border-white/20`) définis dans le design system.
- **Échelle d'arrondis et d'ombres** : Respecter rigoureusement les tokens de `border-radius` (ex: `rounded-2xl`, `rounded-full`) et les configurations d'élévation d'ombre.

## API Routes & Endpoints

- **Validation des DTOs en entrée** : Chaque route HTTP POST/PUT valide son corps de requête à l'aide de DTOs NestJS stricts avec `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`.
- **Contrôle d'autorisation systématique** : Vérification du porteur de token JWT et validation de la propriété des données avant toute lecture ou mutation (`sender_id === req.user.id`).
- **Format de réponse unifié** : Renvoyer des structures JSON standardisées contenant un indicateur de statut, les données utiles et les métadonnées d'exécution :
  ```json
  {
    "success": true,
    "data": { ... },
    "error": null,
    "meta": { "timestamp": "...", "idempotencyKey": "..." }
  }