# UI Context

## Theme

Le design system adopte une interface moderne à dominante sombre (Dark Modern / FinTech Luxury), sublimée par une esthétique **Glassmorphism** riche et immersive. Le fond utilise des dégradés sombres profonds avec des touches subtiles de bleu nuit et d'ambre, sur lesquels viennent flotter des cartouches translucides en flou dynamique (`backdrop-filter: blur(16px)` ou `BlurView` natif), avec des contours lumineux très fins et des ombres douces et diffuses.

## Colors

Les couleurs sont structurées sous forme de tokens sémantiques. L'ensemble des composants React Native / NativeWind doit exclusivement consommer ces tokens sans valeurs hexadécimales brutes en dur dans le JSX[cite: 6].

| Role | Token / Variable | Hex Value | Description / Usage |
| --- | --- | --- | --- |
| Page background | `--bg-base` | `#0B0F19` | Arrière-plan principal de l'application (bleu nuit profond)[cite: 6] |
| Surface Translucent | `--bg-glass-surface` | `rgba(255, 255, 255, 0.08)` | Fond des cartouches glassmorphic et panneaux interactifs[cite: 6] |
| Surface Active/Raised | `--bg-glass-elevated` | `rgba(255, 255, 255, 0.14)` | État actif/survol des cartes, modales et bottom-sheets[cite: 6] |
| Primary text | `--text-primary` | `#F8FAFC` | Titres, montants en devises et texte principal à fort contraste[cite: 6] |
| Muted text | `--text-muted` | `#94A3B8` | Libellés secondaires, timestamps, frais détaillés et placeholders[cite: 6] |
| Primary accent | `--accent-primary` | `#FF6600` | Orange chaleureux (rappel identitaire Orange Money et action principale d'envoi)[cite: 6] |
| Accent glow | `--accent-glow` | `rgba(255, 102, 0, 0.25)` | Lueur subtile autour des boutons principaux et cartes actives |
| Border Default | `--border-glass` | `rgba(255, 255, 255, 0.15)` | Bordure translucide subtile (1px) délimitant les surfaces en verre[cite: 6] |
| Border Highlight | `--border-highlight` | `rgba(255, 255, 255, 0.35)` | Bordure supérieure lumineuse pour simuler la réfraction de la lumière |
| Error | `--state-error` | `#EF4444` | Échec de paiement, rejet de conformité et alertes d'erreur[cite: 6] |
| Success | `--state-success` | `#10B981` | Validation de transfert, confirmation biométrique et statut décaissé[cite: 6] |

## Typography

| Role | Font / Family | Variable / Class | Description |
| --- | --- | --- | --- |
| Display & Headings | Inter SemiBold / Bold | `--font-display` / `font-bold` | Chiffres de montants, titres de sections et cartouches de confirmation[cite: 6] |
| UI & Body text | Inter Regular / Medium | `--font-body` / `font-normal` | Bulles conversationnelles de l'agent, libellés de contacts et détails de frais[cite: 6] |
| Monetary & Code | JetBrains Mono / Space Mono | `--font-mono` | Clés d'idempotence, identifiants de transactions et taux fixes (655,957)[cite: 6] |

## Border Radius

| Context | Tailwind Class | Value | Usage |
| --- | --- | --- | --- |
| Pills & Badges | `rounded-full` | `9999px` | Suggestions rapides de montants (50 €, 100 €), tags de statut (Succès)[cite: 6] |
| Cards & Containers | `rounded-2xl` | `16px` | Cartouches glassmorphic, cartes contacts récents, bulles d'agent[cite: 6] |
| Modals & Sheets | `rounded-3xl` | `24px` | Bottom-sheet de validation biométrique, modale 3D Secure[cite: 6] |
| Inputs & Buttons | `rounded-xl` | `12px` | Bouton principal « Confirmer et Payer », champs de saisie manuelle |

## Component Library

- **Stack UI** : NativeWind (Tailwind CSS v3+) couplé avec `@react-native-community/blur` / `expo-blur`.
- **Composants d'Action Rapide** : Pills de sélection rapide pré-calibrés avec retour haptique au toucher (`expo-haptics`).
- **Modales et Sheets** : `@gorhom/bottom-sheet` avec fond translucide flouté pour l'étape de validation sécurisée (FaceID / PIN).
- **Skeleton Loaders** : Composants shimmer translucides animés affichés durant l'évaluation de conformité et l'interrogation de devis.

## Layout Patterns

- **Écran Conversationnel Principal** : Vue verticale à défilement inversé ou guidé par le flux de messages, centrée sur le dialogue entre l'agent et l'expéditeur[cite: 6].
- **Bottom Action Bar** : Barre d'action inférieure flottante contenant les suggestions rapides (pills de montants) et la zone d'entrée de saisie.
- **Glassmorphic Summary Card** : Cartouche récapitulative flottante apparaissant dans le flux de discussion avec bordure lumineuse dégradée et séparation nette des postes de frais[cite: 6].
- **Step-up Bottom Sheet** : Volet contextuel remontant depuis le bas de l'écran, assombrissant l'arrière-plan avec un flou prononcé pour l'autorisation FaceID/PIN[cite: 6].

## Icons

- **Bibliothèque** : Lucide Icons (`lucide-react-native`)[cite: 6].
- **Style** : Icônes vectorielles filaires légères (stroke width: 1.75px à 2px)[cite: 6].
- **Tailles standards** :
  - `w-4 h-4` (16px) : icônes intégrées dans les textes, badges et devises[cite: 6].
  - `w-5 h-5` (20px) : boutons de sélection, cartes contacts et boutons d'action rapide[cite: 6].
  - `w-6 h-6` (24px) : icônes d'en-tête, validation biométrique et état de succès[cite: 6].

---

## Admin Web (Back-Office)

Le back-office ne reprend **pas** l'esthetique Glassmorphic de l'application mobile. Un fond translucide floute rend illisible un tableau de 500 transactions et nuit a la vitesse de lecture d'un analyste conformite. Le back-office adopte donc un theme **clair et dense**, derive des memes couleurs semantiques pour garder la coherence de marque.

### Theme Admin

| Role | Token | Hex / Value | Usage |
| --- | --- | --- | --- |
| Page background | `--admin-bg` | `#F8FAFC` | Fond principal des pages de back-office |
| Surface | `--admin-surface` | `#FFFFFF` | Cartes, tableaux, panneaux lateraux |
| Surface muted | `--admin-surface-muted` | `#F1F5F9` | En-tetes de tableau, lignes alternees, barres d'outils |
| Border | `--admin-border` | `#E2E8F0` | Separateurs de lignes et contours de champs (1px) |
| Primary text | `--admin-text` | `#0B0F19` | Reprend `--bg-base` du mobile : la couleur de fond mobile devient la couleur de texte admin |
| Muted text | `--admin-text-muted` | `#64748B` | Libelles de colonnes, horodatages, metadonnees |
| Accent | `--accent-primary` | `#FF6600` | Identique au mobile : action principale, onglet actif |
| Error / Success | `--state-error` / `--state-success` | `#EF4444` / `#10B981` | Identiques au mobile, pour que les statuts se lisent pareil des deux cotes |
| Warning | `--state-warning` | `#F59E0B` | Transactions indeterminees, float sous le seuil d'alerte, alertes AML a arbitrer |

### Conventions Admin

- **Densite** : lignes de tableau a `h-10` maximum, `text-sm`, padding horizontal `px-3`. Priorite a la quantite d'information visible sans defilement.
- **Rayons** : `rounded-md` (6px) pour les cartes, champs et boutons. Les `rounded-2xl`/`rounded-3xl` du mobile ne s'appliquent pas.
- **Typographie** : Inter pour l'interface ; **JetBrains Mono obligatoire** pour tout identifiant technique (UUIDv7, cle d'idempotence, reference d'operateur, PaymentIntent ID) et pour toute colonne de montant, afin que les chiffres s'alignent verticalement et soient comparables d'un coup d'oeil.
- **Montants** : alignes a droite, en police monospace, devise explicite en libelle de colonne. Les debits et credits du grand livre s'affichent en deux colonnes distinctes, jamais en une seule colonne signee.
- **Statuts** : badge par etat de la machine a etats. `PAYOUT_UNKNOWN`, `RECONCILIATION_REQUIRED` et `CAPTURE_FAILED` se distinguent visuellement des echecs ordinaires (teinte `--state-warning`, pas `--state-error`) : ce ne sont pas des echecs mais des situations indeterminees qui exigent une action humaine.
- **Actions destructrices ou financieres** : tout remboursement et tout ajustement de grand livre passe par une modale de confirmation exigeant une justification saisie, conformement au double controle.
- **Icones** : Lucide (`lucide-react`), `w-4 h-4` par defaut dans les tableaux, `w-5 h-5` dans la navigation.

