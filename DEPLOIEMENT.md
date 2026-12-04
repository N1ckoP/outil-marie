# Déploiement en ligne (multi-utilisateurs)

Version en ligne actuelle : <https://projet-kim.web.app> (projet Firebase `projet-kim`).

L'application peut fonctionner de deux façons, choisies **au moment du build** :

| Mode | Quand | Données |
| --- | --- | --- |
| Local | aucune variable `VITE_FIREBASE_*` | IndexedDB du navigateur (comme avant) |
| En ligne | `VITE_FIREBASE_PROJECT_ID` défini | Firestore (partagé, temps réel), connexion obligatoire |

En ligne, chaque activité est un document Firestore distinct : deux personnes qui modifient
deux activités différentes en même temps ne s'écrasent pas, et chaque écran se met à jour
automatiquement quand une collègue enregistre une modification. Si deux personnes modifient
**la même** activité, la dernière sauvegarde l'emporte (un avertissement s'affiche si l'activité
est ouverte).

Pièces jointes (soumission, contrat, formulaire, dossier de pièces justificatives) : en ligne, elles
sont copiées dans **Supabase Storage** pour que toute l'équipe puisse les ouvrir (Firebase Storage
exige le forfait payant Blaze). Sans Supabase configuré, les liens de fichiers restent locaux à
chaque ordinateur.

## 1. Firebase (une seule fois)

1. Créer un projet sur <https://console.firebase.google.com>.
2. **Firestore Database** → Créer → mode production → région **`northamerica-northeast1`
   (Montréal)** — garde les renseignements personnels au Québec (Loi 25).
3. **Authentication** → Méthode de connexion → activer **Adresse courriel/Mot de passe**.
4. Paramètres du projet → Vos applications → ajouter une application **Web** → copier
   `apiKey`, `authDomain`, `projectId`, `appId` dans `.env.local` (voir `.env.example`).
5. Mettre le `projectId` dans `.firebaserc`.
6. Déployer les règles de sécurité et le site :
   ```bash
   npm install -g firebase-tools
   firebase login
   npm run build
   firebase deploy          # hosting + firestore.rules
   ```

## 2. Supabase (pièces jointes, une seule fois)

1. Créer un projet sur <https://supabase.com> — région **Canada (ca-central-1)**.
2. Authentication → Sign In / Providers → **Third-Party Auth** → ajouter **Firebase** avec le
   `projectId` Firebase.
3. SQL Editor → coller `supabase/storage.sql`, remplacer `REMPLACER-PAR-ID-PROJET-FIREBASE`
   (2 endroits), exécuter.
4. Project settings → API → copier l'URL et la clé `anon` dans `.env.local`
   (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).

## 3. Ajouter une personne à l'équipe

Il n'y a pas d'inscription libre : un compte qui n'a pas de rôle ne voit rien (les règles Firestore
et Supabase le refusent côté serveur, pas seulement dans l'interface).

1. Firebase → Authentication → Utilisateurs → **Ajouter un utilisateur** (courriel + mot de passe
   temporaire ; la personne peut ensuite utiliser « Mot de passe oublié »). Copier son **UID**.
2. Firestore → collection `users` → document dont l'ID est l'**UID** → champ
   `role` (texte) = `full_access` (tout) ou `dashboard_only` (lecture du tableau de bord seulement).
   Un compte `dashboard_only` ne voit que la section Tableau de bord, sans pouvoir modifier.
3. Supabase → SQL Editor :
   ```sql
   insert into public.allowed_users (email, can_write) values ('prenom.nom@cegepjonquiere.ca', true);
   -- can_write = false pour un compte dashboard_only
   ```

Retirer l'accès : supprimer le document `users/{uid}` **et** la ligne `allowed_users`, puis
désactiver le compte dans Authentication.

## 4. Migrer les données existantes

1. Dans l'ancienne version locale : **Sauvegarde** (Alt+6) → exporter la sauvegarde JSON.
2. Dans la version en ligne, connectée avec un compte `full_access` : **Sauvegarde** →
   restaurer ce fichier JSON. Toutes les activités et la configuration sont envoyées dans Firestore.
3. Les fichiers liés dans l'ancienne version (handles locaux) ne suivent pas : les relier une
   fois depuis l'activité pour qu'ils soient copiés dans Supabase.

## 5. Déploiement automatique (GitHub Actions)

`.github/workflows/deploy-firebase.yml` teste, construit et déploie à chaque push sur `main`.
Secrets du dépôt à créer (Settings → Secrets → Actions) : `VITE_FIREBASE_API_KEY`,
`VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`,
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, et `FIREBASE_SERVICE_ACCOUNT` (JSON d'un compte de
service, généré par `firebase init hosting:github`). Les clés `VITE_*` ne sont pas secrètes au sens
strict (elles finissent dans le JavaScript public) ; la sécurité repose sur les règles ci-dessus.

## Loi 25

L'hébergement infonuagique change l'analyse de `loi25.txt` (« si un hébergement cloud est ajouté
plus tard, une EFVP serait requise ») : faire l'**EFVP avant la mise en production**. Les régions
choisies (Montréal / Canada) évitent le transfert hors Québec/Canada des renseignements
personnels des clients ; Firebase et Supabase chiffrent les données au repos. À noter dans
l'EFVP : Firebase Authentication (courriels des employées seulement) n'offre pas de choix de
région.
