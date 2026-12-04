# Outil Marie

Outil de gestion des activités, de la facturation et du rapprochement comptable.

**Version en ligne (multi-utilisateurs)** : <https://projet-kim.web.app>. Toute
l'équipe se connecte avec son compte et travaille sur les mêmes données, en
même temps (Firestore), avec les pièces jointes dans Supabase Storage. Mise en
place et gestion des comptes : [DEPLOIEMENT.md](DEPLOIEMENT.md).

**Mode local** : construite sans configuration Firebase, l'application
fonctionne comme avant, entièrement dans le navigateur — les données sont
conservées sur l'ordinateur (IndexedDB), sans serveur ni compte.

## Démarrage

1. Ouvrir <https://projet-kim.web.app> et se connecter avec son courriel et son
   mot de passe (voir [Accès multi-utilisateurs](#accès-multi-utilisateurs-besoin-principal)).
   N'importe quel navigateur récent convient, y compris sur cellulaire ; seule
   la [sauvegarde automatique dans un fichier](#sauvegarde-automatique-et-restauration)
   exige **Chrome** ou **Edge**.
2. Les six sections principales sont accessibles depuis le menu de gauche ou
   avec les raccourcis clavier **Alt+1** à **Alt+6** :

   | Raccourci | Section              |
   | --------- | --------------------- |
   | Alt+1     | Tableau de bord       |
   | Alt+2     | Activités             |
   | Alt+3     | Rapprochement GL      |
   | Alt+4     | Grand Livre local     |
   | Alt+5     | Configuration         |
   | Alt+6     | Sauvegarde & Export   |

## Fonctionnalités ajoutées

Ces fonctionnalités répondent au document *Besoins des services communautaires*
(besoin principal, puis besoins complémentaires dans leur ordre de priorité).

### Accès multi-utilisateurs (besoin principal)

- **Connexion** : chaque personne se connecte avec son courriel et son mot de
  passe. Le lien **« Mot de passe oublié »** de l'écran de connexion envoie un
  courriel de réinitialisation. Il n'y a pas d'inscription libre : un
  administrateur crée les comptes (voir [DEPLOIEMENT.md](DEPLOIEMENT.md#3-ajouter-une-personne-à-léquipe)).
- **Deux rôles** :
  - **Accès complet** (`full_access`) : toutes les sections, lecture et modification.
  - **Tableau de bord seulement** (`dashboard_only`) : consultation du tableau de
    bord, sans modification — pensé pour la gestionnaire.
  Les droits sont vérifiés par le serveur (règles Firestore), pas seulement
  dans l'interface : un compte sans rôle ne voit aucune donnée.
- **Temps réel** : quand une collègue enregistre une modification, les écrans
  des autres se mettent à jour automatiquement. Chaque activité est enregistrée
  séparément : deux personnes qui modifient deux activités différentes ne
  s'écrasent jamais.
- **Même activité modifiée par deux personnes** : la dernière sauvegarde
  l'emporte. Si les données changent pendant qu'une activité est ouverte, un
  avertissement invite à enregistrer ou à recharger la page avant de continuer.
- **Pièces jointes partagées** : soumissions, contrats, formulaires et pièces
  justificatives liés à une activité sont copiés en ligne et peuvent être
  ouverts par toute l'équipe.
- **Préférences personnelles** : les favoris et l'année/les trimestres
  sélectionnés restent propres à chaque personne (enregistrés dans son
  navigateur) plutôt que partagés.

### 1. Accès sur téléphone mobile

Sur un écran de cellulaire (768 px de large ou moins), l'interface s'adapte à
la consultation rapide :

- le menu de gauche devient une barre de navigation horizontale en haut de l'écran ;
- les indicateurs et graphiques du tableau de bord s'empilent sur une colonne ;
- les tableaux défilent horizontalement au lieu d'écraser leurs colonnes ;
- le tiroir d'activité et les fenêtres s'ouvrent en plein écran.

L'objectif est de **consulter** l'information hors du bureau ou en urgence ; la
saisie complète reste plus confortable à l'ordinateur.

### 2. Calendrier filtré par salle

Dans **Activités** (Alt+2), le bouton **Calendrier** ouvre le calendrier des
événements. Le menu **« Toutes les salles »** en haut du calendrier permet de
choisir une salle : seules les activités qui ont une réservation dans cette
salle restent affichées. Revenir à « Toutes les salles » pour tout réafficher.

### 3. Tableau de bord de gestion

Une barre de filtres en haut du **Tableau de bord** (Alt+1) s'applique à tous
les indicateurs et graphiques :

| Filtre | Effet |
| --- | --- |
| **Du / Au** (mois) | Limite aux activités qui commencent dans la période choisie. Quand une date est saisie, elle remplace le filtre d'année financière / trimestres. |
| **Département** | Un seul département, ou tous. |
| **Catégorie de client** | Une seule catégorie, ou toutes. |
| **Jour / soir** | Activités de jour (avant 17 h) ou de soir (dès 17 h). |
| **Réinitialiser** | Efface tous les filtres. |

Nouveaux indicateurs :

- **Heures facturées** et **heures non facturées** : somme des heures des plages
  réservées. Une activité compte comme facturée lorsqu'elle est marquée comme
  facturée dans son onglet *Facturation*.
- **Activités jour / soir** : une activité est « de soir » si au moins une de ses
  plages commence à 17 h ou plus tard.

Graphiques :

- **Revenus par département** et **Activités par catégorie de client**, en
  **barres horizontales** pour que les noms longs restent lisibles (comme les
  comptes de Grand Livre).
- **Revenus réels par mois**.

La **catégorie de client** d'une activité vient du type de client choisi dans
la grille tarifaire de ses réservations ; à défaut, elle vaut « Interne »,
« Externe » ou « Non spécifié » selon le type de client de l'activité.

L'heure qui sépare le jour du soir (17 h) est définie par une seule constante,
`EVENING_START_TIME`, dans `src/dashboard.ts`.

### 4. Rapports et exportation des données

Dans **Sauvegarde & Export** (Alt+6), le bouton d'export Excel ouvre trois
modes : **Rapport Standard**, **Rapport de fin de trimestre** et **Rapport
Personnalisé**. Ajouts :

- **Colonnes** *Catégorie de client (grille tarifaire)* et *Client interne ou
  externe*, au choix dans l'onglet des colonnes du rapport personnalisé.
- **Onglet « PAR MOIS »** : une ligne par mois (selon la date de début de
  l'activité) avec le nombre d'activités, les revenus totaux, les heures
  facturées et non facturées, et les heures de jour et de soir.
- **Onglet « SOMMAIRE SYNTHÉTIQUE »** : inclut maintenant une répartition par
  catégorie de client (nombre d'activités et revenus), en plus des répartitions
  par département et par compte GL.
- **Préréglages** : une configuration de rapport personnalisé (filtres,
  colonnes, onglets) peut être enregistrée sous un nom et réutilisée. Les
  préréglages sont conservés dans le navigateur de chaque personne.

## Configuration initiale

Avant de créer des activités, il faut configurer les données de base dans
**Configuration** (Alt+5) :

- **Salles** : les espaces qui peuvent être réservés, avec leurs salles
  liées (réservées automatiquement avec la salle principale), le personnel
  et les frais associés.
- **Personnel** (salaires) : les postes et leurs taux horaires.
- **Services** : les prestations offertes et leurs tarifs.
- **Comptes** : le plan de comptes du grand livre utilisé pour la
  facturation et le rapprochement.
- **Taxes** : les taux de taxes applicables.

Les tarifs (salles, personnel, services) supportent un historique de taux
daté : on peut ajouter une nouvelle version de tarif avec une date d'entrée
en vigueur, sans perdre les taux précédents (utile pour les activités déjà
passées).

## Sauvegarde automatique et restauration

En version en ligne, les données sont déjà enregistrées dans Firestore à
chaque modification ; la sauvegarde dans un fichier décrite ci-dessous reste
un filet de sécurité supplémentaire (copie locale indépendante).

L'application utilise la **File System Access API** du navigateur pour
sauvegarder automatiquement les données dans un fichier choisi par
l'utilisatrice. Cette API n'est disponible que sur **Chrome** et **Edge**
(pas sur Firefox ni Safari).

Dans la section **Sauvegarde & Export** (Alt+6) :

1. Cliquer sur le bouton de connexion du fichier de sauvegarde automatique
   et choisir (ou créer) un fichier, par exemple
   `compta_marie_autosave.json`, sur un support fiable (disque local,
   OneDrive, clé USB, etc.).
2. Une fois connecté, l'application réécrit ce fichier automatiquement à
   chaque modification importante des données. Il n'y a rien d'autre à
   faire.
3. Il est recommandé de garder ce fichier sur un emplacement synchronisé
   (OneDrive, Google Drive, etc.) pour se protéger d'une panne de
   l'ordinateur.

### Restaurer une sauvegarde

En cas de problème (données corrompues, mauvaise manipulation, changement
d'ordinateur) :

1. Ouvrir l'application sur l'ordinateur où elle doit être restaurée.
2. Aller dans **Sauvegarde & Export** (Alt+6).
3. Utiliser l'option de restauration à partir d'un fichier et sélectionner
   le fichier de sauvegarde (`compta_marie_autosave.json` ou un export
   manuel précédent).
4. Vérifier que les données affichées (salles, activités, personnel)
   correspondent à ce qui est attendu avant de continuer à travailler.

Il est aussi possible d'exporter manuellement les données en Excel depuis
cette section, pour un archivage ponctuel indépendant de la sauvegarde
automatique.

### Si le navigateur n'est pas supporté

Si l'application signale que la sauvegarde automatique n'est pas
disponible, c'est que le navigateur utilisé (Firefox, Safari) ne supporte
pas la File System Access API. Utiliser Chrome ou Edge pour bénéficier de
la sauvegarde automatique ; l'export manuel en Excel reste disponible dans
tous les cas comme filet de sécurité.

## Développement

```bash
npm install
npm run dev        # serveur de développement
npm run build       # build de production
npm test             # suite de tests
npm run test:coverage # couverture de tests
npm run typecheck    # vérification des types
npm run lint          # analyse statique
```

Voir [test/SMOKE_TEST_CHECKLIST.md](test/SMOKE_TEST_CHECKLIST.md) pour la
liste de vérifications manuelles à effectuer avant de fusionner sur `main`.
