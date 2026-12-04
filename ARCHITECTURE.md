# Architecture

Ce document complète le [README.md](README.md) (usage) avec une vue
développeur : où vivent les données, comment l'app est structurée, et où en
est la migration vers React. Il sert de point de départ pour le transfert du
projet à l'équipe étudiante (version en ligne avec Firebase).

## 1. Couche de données (`src/state/`)

Toutes les données persistantes de l'app tiennent dans **un seul objet**,
`appState` ([store.ts](src/state/store.ts)) :

```
appState = {
  settings: { rooms, salaries, services, accounts, departments,
              global_tasks, schedulable_tasks, tax_rates, theme,
              last_backup_date, backup_reminder_days },
  activities: Activity[],
  favorites: string[],
  selected_year, selected_quarters
}
```

- `appState` est exporté comme un `let` mutable ; toute mutation est suivie
  d'un appel à `notifyAppStateChange()` (ou passe par `saveDatabase()` /
  `saveDatabaseOrRollback()` dans [state.ts](src/state/state.ts), qui le fait
  pour vous). `useAppState()` est le hook React qui s'abonne à ces
  changements (`useSyncExternalStore`).
- La persistance physique se fait entièrement dans
  [db.ts](src/state/db.ts) : tout l'objet `appState` est sérialisé et
  rangé dans IndexedDB sous une seule clé (`getAppStateFromDb` /
  `saveAppStateToDb`). Quelques stores IndexedDB séparés existent pour des
  données qui ne doivent pas être écrasées par une restauration JSON
  (historique de versions d'activité, décisions de rapprochement,
  sauvegardes de sécurité automatiques).
- **Accès aux données** : plutôt que de lire/écrire `appState.activities`
  ou `appState.settings.xxx` directement, le code passe par deux
  "repositories" :
  - [activities-repository.ts](src/state/activities-repository.ts) — seul
    point d'accès à `appState.activities` (get/add/update/replace/remove).
  - [settings-repository.ts](src/state/settings-repository.ts) — même rôle
    pour chaque sous-collection de `appState.settings` (salles, salaires,
    services, comptes, départements, tâches, taux de taxes, thème, dates de
    sauvegarde...).
  - Les trois derniers champs de premier niveau (`favorites`,
    `selected_year`, `selected_quarters`) passent par de simples paires
    get/set exportées directement par [state.ts](src/state/state.ts)
    (`getFavorites`/`setFavorites`, `getSelectedYear`/`setSelectedYear`,
    `getSelectedQuarters`/`setSelectedQuarters`) plutôt que par un
    repository dédié — trop petits pour justifier leur propre fichier.

  Ce ne sont **pas** des couches d'abstraction génériques — ce sont de
  simples fonctions qui lisent/écrivent le même objet en mémoire. Mais parce
  que tout le reste du code passe par elles, **le jour où IndexedDB est
  remplacé par Firestore, les seuls fichiers à toucher sont `db.ts` (et la
  boucle de chargement/sauvegarde dans `state.ts`)** — aucun écran, aucun
  composant n'a besoin de changer.

  Quelques accès directs à `appState.activities`/`appState.settings`/
  `appState` au complet subsistent volontairement dans `state.ts`,
  `services/backup/restore-apply.ts` et les endroits qui sérialisent tout
  l'état (export JSON, écriture auto-backup, diff de restauration) : ce
  sont les points d'entrée du chargement initial, de la migration de
  schéma et de la restauration JSON complète — un accès "en bloc" à tout
  l'état, pas une lecture/écriture ponctuelle qu'un écran ferait. Tout le
  reste du code (écrans, services d'export, rapprochement) passe
  maintenant par les repositories ou les accesseurs ci-dessus — plus aucun
  fichier hors de ce petit noyau n'importe `appState` pour lire ou écrire
  un champ précis.

### Mode en ligne (fait)

`db.ts` délègue à [cloud.ts](src/state/cloud.ts) quand `VITE_FIREBASE_PROJECT_ID`
est défini : `app/settings` + un document par activité, écriture des seuls
documents modifiés, écoute temps réel qui rappelle `refreshFromRemoteChange()`.
Connexion et rôle (`users/{uid}`) : `main.tsx`, `LoginScreen.tsx`,
`permissions.ts`. Pièces jointes : [cloud-files.ts](src/state/cloud-files.ts)
(Supabase Storage, objets qui imitent les handles File System Access utilisés
par `file-links/` et `supporting-docs/`). Les sauvegardes de sécurité restent
locales (IndexedDB). Mise en place : [DEPLOIEMENT.md](DEPLOIEMENT.md). La section
ci-dessous décrit la préparation d'origine.

### Pour l'équipe Firebase (historique)

Le remplacement d'IndexedDB par Firestore demandera presque certainement de
sortir d'un modèle "un seul blob" vers un document par activité, un document
(ou une collection) par type de paramètre, etc. — `CURRENT_SCHEMA_VERSION`
dans [store.ts](src/state/store.ts) existe déjà pour anticiper ça. Le travail
se concentrera sur :
1. Remplacer le contenu de `db.ts` (les fonctions `getAppStateFromDb` /
   `saveAppStateToDb` / etc.) par des appels Firestore.
2. Adapter `activities-repository.ts` / `settings-repository.ts` si le
   découpage en documents distincts change leur signature (ex. passer d'un
   `get()` synchrone à une lecture asynchrone/temps réel).
3. Ajouter l'authentification (actuellement `src/state/permissions.ts`
   simule un seul rôle "full_access" — pas de vrai login).

## 2. Migration React — ce qui est vivant, ce qui ne l'est pas

**Le code n'est pas entièrement React.** Le projet est en migration
progressive (vocabulaire déjà utilisé dans les commentaires du code :
"Phase 2" = module TS typé mais toujours DOM-vanille, "Phase 4" = conversion
en composant React) :

- `src/components/**/*.tsx` — vues/composants React (Dashboard, Activités
  (liste), Rapprochement GL, Configuration, Sauvegarde, Rapport de compte).
- `src/activities-dom/**/*.ts` — **toujours actif**, pas du code mort : c'est
  le tiroir (drawer) d'activité et son formulaire, encore en DOM-vanille
  (manipulation directe via `document.getElementById`). `ActivityDrawer.tsx`
  (React) n'enveloppe qu'une partie des champs (responsable, gestionnaire,
  infos générales, carte de réservation) et délègue le reste — onglets,
  historique, planification, facturation, pièces jointes — aux fonctions de
  `src/activities-dom/*.ts`.

  **Seule exception documentée** : le rendu de tableau dans
  [render.ts](src/activities-dom/render.ts) (`renderActivities()` et son appel
  DOM) est mort en production — remplacé par
  [ActivitiesView.tsx](src/components/activities/ActivitiesView.tsx) — mais
  ses exports (`ACTIVITY_STATES`, `getActivityStateLabel`,
  `getPlanningProgress`, `activitiesState`, etc.) restent utilisés partout.
  Ce fichier reste donc en place tel quel ; voir son commentaire d'en-tête
  pour le détail.

  Ces helpers purs (sans DOM) vivent maintenant dans
  [activity-state.ts](src/activities-dom/activity-state.ts) —
  `ACTIVITY_STATES`, `getActivityStateLabel`, `getActivityStateBadgeClass`,
  `getPlanningProgress`, `deriveActivityState`, `buildProgressBarHtml` —
  et `activitiesState` dans
  [activities-table-state.ts](src/activities-dom/activities-table-state.ts).
  `render.ts` les ré-exporte tels quels (rien à changer pour les imports
  existants), mais la plupart des fichiers qui n'ont besoin que de ces
  helpers importent désormais directement ces deux modules plutôt que
  `render.ts` — ne restent couplés à `render.ts` (et à son seul vrai
  cycle d'imports avec `bulk-actions.ts`/`context-menu.ts`, documenté dans
  son commentaire d'en-tête) que les fichiers qui appellent vraiment
  `renderActivities()`.

- `src/services/` — logique métier sans DOM (export Excel, génération de
  contrat, sauvegarde, rapprochement GL) : consommée aussi bien par le code
  React que par le code DOM-vanille.

**À retenir pour la suite** : ne pas supposer qu'un fichier dans
`src/activities-dom/` est mort simplement parce qu'il n'est pas un composant
`.tsx` — vérifier ses appelants avant de le modifier ou de le supprimer.

## 3. Carte des dossiers

```
src/
  activities-dom/        Tiroir/formulaire d'activité (DOM-vanille, voir §2)
    file-links/         Pièces jointes liées par dossier (File System Access API)
    file-preview/        Visionneuses (PDF, image, docx, eml, texte)
    history/             Undo/redo, conflits de salle, historique de versions
    reservations/        Créneaux, cartes de réservation, tarification
    supporting-docs/     Documents justificatifs
  components/        Composants React
    activities/          Vue liste + tiroir (partiel, voir §2)
    account-report/, backup/, layout/, modals/, settings/
  services/          Logique métier sans DOM
    backup/              Sauvegarde auto, restauration, diff, rappel
    contract-generator/  Génération du contrat Excel
  state/             Couche de données (voir §1)
  types/             Types partagés (Activity, ...)
  utils/             Fonctions utilitaires génériques
styles/              SCSS par zone (_mobile.scss : affichage cellulaire, chargé en dernier)
supabase/storage.sql Politiques Supabase Storage (pièces jointes en ligne)
firestore.rules      Règles de sécurité Firestore (rôles, voir DEPLOIEMENT.md)
.github/workflows/   Test, build et déploiement Firebase à chaque push sur main
```

### Où vivent les fonctionnalités ajoutées

| Besoin | Fichiers |
| --- | --- |
| Multi-utilisateurs | `state/cloud.ts` (Firestore + Auth), `state/cloud-files.ts` (Supabase), `state/permissions.ts` (rôles), `components/layout/LoginScreen.tsx`, `firestore.rules` |
| Mobile | `styles/_mobile.scss` (tout l'affichage ≤ 768 px) |
| Calendrier par salle | `components/calendar-view.tsx` (`getParsedActivities(roomFilter)`) |
| Tableau de bord | `dashboard.ts` (filtres, heures facturées/non facturées, jour/soir, `EVENING_START_TIME`, regroupements par mois/département/catégorie), `components/dashboard-view.tsx` (barre de filtres, graphiques horizontaux) |
| Exportation | `services/excel-export.ts` (colonnes catégorie de client, onglets SOMMAIRE et PAR MOIS), `services/excel-export-options.ts`, `components/modals/excel-export/` |

## 4. Convention de nommage des fichiers dans `src/components/`

`src/components/` mélange deux casses de nommage — ce n'est pas une
incohérence à corriger en renommant, mais deux conventions réelles
appliquées à deux catégories de fichiers différentes :

- **PascalCase** (`ActivityDrawer.tsx`, `GeneralInfoFields.tsx`,
  `HelpIndicatorButton.tsx`, `ReconciliationRow.tsx`...) : le fichier
  exporte **un seul composant React**, et le nom du fichier correspond
  exactement au nom du composant. C'est la convention à suivre pour tout
  nouveau composant, y compris un sous-composant extrait d'un fichier
  trop volumineux (voir §5) — `components/activities/*Fields.tsx`,
  `components/modals/*.tsx`, `components/layout/*.tsx` et les extractions
  de la Phase 3 la suivent déjà.
- **kebab-case** (`rooms.tsx`, `calendar-view.tsx`,
  `pricing-grid-editor.tsx`, `reconciliation/modals.tsx`...) : le fichier
  exporte soit **plusieurs composants** liés entre eux (ex. `rooms.tsx`
  exporte `RoomsPanel` et `RoomModal`; `reconciliation/modals.tsx` exporte
  trois modales), soit **aucun composant** (logique pure, helpers,
  constantes — ex. `activity-state-helpers.ts`,
  `reconciliation/status-labels.ts`). C'est la même convention que le
  reste du dépôt (`state/`, `services/`, `utils/`) pour les fichiers
  non-composants.

  Trois exceptions historiques ne suivent ni l'une ni l'autre règle à la
  lettre : `calendar-view.tsx`, `dashboard-view.tsx` et
  `reconciliation-view.tsx` exportent chacun un seul composant mais sont
  restés en kebab-case — ils datent des toutes premières conversions vers
  React (juillet 2026), avant que la convention PascalCase ne s'impose.
  Les renommer toucherait leurs nombreux points d'import pour un gain
  purement cosmétique ; ils sont laissés tels quels.

## 5. Découpage des gros fichiers (fait)

Les 7 fichiers qui mélangeaient plusieurs responsabilités ont été découpés
par sous-dossier/sous-composant, chacun gardant un fichier "orchestrateur"
plus petit qui câble les morceaux extraits :

| Fichier (avant → après) | Extrait vers |
| --- | --- |
| `components/activities/ActivityDrawer.tsx` (1160 → 881) | `GeneralInfoFields.tsx`, `ManagerFields.tsx`, `ResponsableFacturationFields.tsx` |
| `services/backup/restore.ts` (1127 → 692) | `restore-modal-html.ts`, `restore-apply.ts` |
| `components/reconciliation-view.tsx` (1099 → 472) | `components/reconciliation/{status-labels,excel-export,widgets,modals,ReconciliationRow}` |
| `services/excel-export.ts` (1013 → 464) | `excel-export-{utils,options,filters,xlsx-styling}.ts` |
| `components/activities/ActivitiesView.tsx` (852 → 534) | `activity-state-helpers.ts`, `ActivitiesToolbar.tsx`, `ActivityRow.tsx` |
| `components/settings/pricing-grid-editor.tsx` (736 → 257) | `PricingGridGuideBanner.tsx`, `HelpIndicatorButton.tsx`, `PricingGrid{Parameters,ClientTypes,Matrix}Step.tsx` |
| `components/modals/ExcelExportModal.tsx` (672 → 266) | `components/modals/excel-export/{ExcelExportModeSelector,ExcelExportPresetsBar,ExcelExportFiltersTab,ExcelExportColumnsTab}.tsx` |
| `activities-dom/reservations/subrows.ts` (613 → 57) | `{staff,service,fee}-rows.ts`, `row-dom-helpers.ts`, `incomplete-row-warnings.ts` |
| `services/backup/auto-backup.ts` (561 → 427) | `auto-backup-db.ts` |

Chaque extraction a été vérifiée séparément (`npm run typecheck`,
`npm run lint`, `npm test`, `npm run build`) avant d'être commise.
`subrows.ts` mélangeait les trois types de lignes d'une carte de
réservation (personnel, services, frais) — chacune a maintenant son
propre fichier par type, et `subrows.ts` ne garde que
`autoAddLinkedStaffAndFees()` (qui a besoin des deux) et le ré-export de
compatibilité. `auto-backup.ts` mélangeait la persistance IndexedDB du
handle de dossier et des horodatages avec l'orchestration réelle de la
File System Access API (connexion/écriture/rendu du statut) — la couche
IndexedDB, pure et sans DOM, est maintenant dans `auto-backup-db.ts`.

`services/backup/diff.ts` (548 lignes) a aussi été examiné mais **n'a
pas été découpé** : contrairement aux fichiers ci-dessus, il n'a qu'une
seule responsabilité (`computeBackupDiff()`), répartie sur la comparaison
d'activités et de 8 catégories de configuration qui ne sont utilisées
que par cette fonction — le découper ajouterait de la cérémonie sans
réduire de couplage réel.

## 6. Tests

`npm test` lance tous les fichiers sous `test/` (un seul dossier plat, pas
de miroir de l'arborescence `src/`). `npm run typecheck` et `npm run lint`
complètent la vérification. Voir aussi
[test/SMOKE_TEST_CHECKLIST.md](test/SMOKE_TEST_CHECKLIST.md) pour la
checklist manuelle avant de fusionner sur `main`.
