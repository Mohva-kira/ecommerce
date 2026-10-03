# Application Fintech - Transfert d'Argent

Application mobile Expo React Native pour le transfert d'argent depuis la France vers le Mobile Money au Mali (Orange Money, Moov Money, Wave).

## 🚀 Fonctionnalités

- **Authentification sécurisée** : Login, Register, OTP avec stockage sécurisé des tokens
- **Dashboard** : Affichage du solde avec animations, bénéficiaires favoris
- **Transfert d'argent** : Flow complet de transfert avec sélection d'opérateur, saisie montant, bénéficiaire, paiement par carte
- **Conversion temps réel** : EUR → FCFA avec taux de change et calcul automatique des frais (2%)
- **Historique** : Liste des transactions avec filtres par statut
- **Profil & KYC** : Vérification d'identité en 3 étapes (Identité, Adresse, Documents)

## 🛠️ Stack Technique

- **Expo React Native** (~52.0)
- **TypeScript**
- **NativeWind** (TailwindCSS)
- **Redux Toolkit** + **RTK Query**
- **React Navigation** (Expo Router)
- **React Hook Form** + **Zod** (validation)
- **Expo SecureStore** (stockage sécurisé)
- **React Native Reanimated** (animations)

## 📦 Installation

```bash
npm install
```

## 🏃 Démarrage

```bash
# Démarrer le serveur de développement
npm start

# Lancer sur Android
npm run android

# Lancer sur iOS
npm run ios
```

## 🧪 Mode Démo

L'application utilise des APIs mockées pour la démo :

- **Login** : Utilisez n'importe quel email/téléphone avec le mot de passe `password123`
- **OTP** : Utilisez le code `123456`
- **Taux de change** : Fixe à 1 EUR = 655 FCFA
- **Frais** : 2% du montant transféré
- **Transferts** : Simulés avec latence réaliste (1-3 secondes)

## 📁 Structure du Projet

```
src/
 ├─ app/                 # Expo Router (écrans)
 ├─ components/          # Composants UI réutilisables
 ├─ store/              # Redux Toolkit (slices + RTK Query)
 ├─ services/            # Services mock (API)
 ├─ hooks/               # Hooks personnalisés
 ├─ utils/               # Utilitaires (formatters, validators)
 ├─ types/               # Types TypeScript
 └─ constants/           # Constantes (couleurs, config)
```

## 🔐 Sécurité

- Tokens stockés dans Expo SecureStore
- Validation côté client avec Zod
- Pas de données sensibles en clair
- Architecture prête pour intégration backend réel

## 📱 Écrans

### Authentification
- Splash Screen
- Login
- Register
- OTP Verification

### Principal (Tabs)
- Dashboard/Home
- Transfert
- Historique
- Profil

### Transfert
- Sélection opérateur
- Saisie montant
- Saisie bénéficiaire
- Paiement carte
- Confirmation
- Succès

### KYC
- Identité
- Adresse
- Documents

## 🎨 Design

- Style fintech moderne avec palette africaine
- Gradients premium
- Animations fluides (Reanimated)
- Feedback haptique sur actions importantes
- UI/UX optimisée pour la diaspora

## 📝 Notes

Cette application est conçue pour une démo investisseurs/banque/régulateur. Les APIs sont mockées mais l'architecture est prête pour une intégration backend réelle.

## 📄 Licence

Private
