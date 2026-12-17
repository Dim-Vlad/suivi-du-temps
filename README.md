# DG-Dev Gestion

_Anciennement « Suivi du temps » : les fichiers (`SuiviTemps.exe`, `%APPDATA%\SuiviTemps`) gardent ce nom, pour que les mises à jour conservent vos données._

Application de bureau **Windows** (WPF / .NET 8, C#) pour **facturer** (devis, factures, avoirs,
clients, suivi financier) et **mesurer le temps passé par projet**. Au lancement s'ouvre le
**Gestionnaire de facturation** ; son bouton **⏱ Suivi du temps** affiche la fenêtre du chronomètre. Suivi **manuel** (chrono marche/arrêt) et **automatique** (chrono lié à la fenêtre
active + détection d'inactivité). Stockage **100 % local** en SQLite, aucune connexion Internet
requise.

> 💡 Vous cherchez juste à **utiliser** l'application ? Téléchargez l'installeur prêt à l'emploi
> depuis la page **[Releases](../../releases)** (`DGDevGestion-Setup-1.8.0.exe`).

---

## ✨ Fonctionnalités

### 🧭 Organisation (depuis la v1.6)
- Au lancement, le **Gestionnaire de facturation** s'ouvre ; le fermer **quitte l'application**
  (si un chrono tourne, il est arrêté et enregistré après confirmation).
- Bouton **⏱ Suivi du temps** : affiche la fenêtre du chronomètre. La fermer la cache seulement ;
  si un chrono tourne, une fenêtre propose **Arrêter et enregistrer** ou **Continuer en arrière-plan**.
- Les **clients se créent dans le Gestionnaire** (onglet Clients). Un **projet** se rattache à l'un
  d'eux (liste « Client ») ; un client modifié dans la facturation l'est aussi sur ses projets.
- Passage à la v1.6 : les projets existants sont rattachés automatiquement au client de même nom ;
  s'il n'existe pas, sa fiche est créée dans le Gestionnaire à partir des données du projet.

### ⏱️ Suivi du temps
- **Suivi manuel** : démarrer / arrêter un chrono sur le projet sélectionné.
- **Suivi automatique** : le chrono tourne tant que la fenêtre active correspond à l'exécutable
  associé à un projet, et se met en pause après X minutes d'inactivité. Le suivi manuel reste
  prioritaire (pas de double comptage).
- Gestion de **projets** (taux horaire, exécutable déclencheur) et de **tâches** par projet.
- **Historique des sessions** avec édition / correction manuelle.

### 🧾 Facturation
- Fenêtre **🧾 Facturation** (outil web « Facturation DG-Dev » intégré via WebView2) :
  **devis, factures et avoirs**, clients, catalogue de prestations, numérotation continue
  (F/D/A + année), documents émis verrouillés, suivi des paiements, export PDF A4 paginé (« Page 1 / 2 »).
- **Import des heures** : bouton « Facturer les heures… » du récap → facture pré-remplie avec les
  sessions non facturées du projet (regroupement par tâche, jour ou semaine, arrondi au choix).
- Les sessions reprises sur une facture (brouillon ou émise) sont marquées et ne sont plus
  proposées ; le récap affiche « déjà facturé / à facturer ».
- Données de facturation enregistrées dans la même base SQLite (incluses dans la sauvegarde).
- **Acomptes** : pourcentage réglable (30 % par défaut, modifiable devis par devis). Depuis un
  devis accepté : « Facture d'acompte », puis « Facture de solde », qui déduit automatiquement
  les acomptes versés. Mention « Bon pour accord » sur les devis.
- **Nature de l'opération** (prestation de services, livraison de biens, mixte) sur chaque
  document, **déduite automatiquement des catégories des lignes** (catégories « ventes » = biens),
  modifiable à la main, avec des libellés personnalisés dans Réglages.
- Bouton **Enregistrer le brouillon** (en plus de l'enregistrement automatique à chaque saisie).
- **Rapport d'heures** (CSV) : temps réel et nombre de sessions des documents filtrés. Ces
  détails ne s'impriment pas sur les factures.
- **Remises** : remise globale (en % ou en €, avec motif) ou sur une ligne précise (en % ou en €), détaillée
  sur le devis et reprise sur la facture. Remise habituelle réglable sur la fiche client.
- **Facture électronique Factur-X** (profil EN 16931) : le PDF des factures et avoirs pour un
  client professionnel est un PDF/A-3 avec le fichier `factur-x.xml` intégré, prêt pour la
  réforme de la facturation électronique. Un avertissement liste ce qui manque (SIREN, adresse…)
  avant l'émission. Les clients particuliers reçoivent un PDF simple.
- **Suivi financier** intégré : bilan mensuel de l'encaissé (factures payées, avoirs déduits),
  cotisations URSSAF et impôt (versement libératoire) selon le taux de chaque catégorie, réserve,
  disponible, « viré au perso » et reste sur le compte pro, avec report d'une année sur l'autre.
  Montants à déclarer à l'URSSAF par catégorie, mois et trimestre. Export CSV pour Excel (année
  ou mois).
- **Registre des achats** (obligatoire pour l'activité de vente) : date, fournisseur, désignation,
  nature, n° de facture fournisseur, règlement et montant, totaux par année et export CSV.
- **Seuils** du micro-entrepreneur suivis au tableau de bord pour deux activités (services, et
  total ventes + services).
- Dossiers de **sauvegarde** et d'**archives PDF** au choix (clé USB, dossier synchronisé…).
- **Repartir à zéro** après les essais : efface documents, achats et suivi financier (clients et
  prestations au choix), garde les réglages, avec sauvegarde automatique juste avant.
- La fenêtre suit le thème **clair / sombre** de l'application.

### 📊 Tableau de bord & exports
- **Tableau de bord** : statistiques de temps et de montants par projet.
- Export **CSV** (récapitulatif ou détail des sessions).

### 🎨 Confort d'utilisation
- Thème **clair / sombre**.
- Icône dans la **zone de notification** (barre des tâches).
- **Raccourcis clavier** globaux.
- **Démarrage automatique** avec Windows (optionnel).

### 💾 Données
- Base **SQLite** locale : `%APPDATA%\SuiviTemps\suivitemps.db`.
- **Dossier des données** modifiable (Réglages › Base de données) : la base est déplacée au
  redémarrage, après vérification de la copie ; l'ancienne est gardée sous un autre nom. Un
  avertissement s'affiche pour les dossiers OneDrive, Google Drive ou Dropbox.
- **Sauvegarde automatique** quotidienne de la base (30 dernières gardées) dans
  `Documents\DG-Dev Gestion\Sauvegardes`, plus une sauvegarde à la demande (Facturation › Réglages).
- **Archive PDF** automatique de chaque document émis dans `Documents\DG-Dev Gestion\Archives\<année>`.
- **Sauvegarde / restauration** manuelle (Réglages → Base de données).
- Les données ne sont **pas** dans le dossier d'installation : désinstaller l'app ne les supprime pas.

---

## 💻 Installation (utilisateur)

1. Télécharger **`DGDevGestion-Setup-1.8.0.exe`** depuis les [Releases](../../releases).
2. Double-cliquer dessus. Windows peut afficher « Windows a protégé votre ordinateur »
   (SmartScreen), car l'application n'est pas signée par un éditeur commercial →
   **Informations complémentaires** → **Exécuter quand même**.
3. Se laisser guider. **Aucun droit administrateur requis** (installation pour le compte utilisateur).

> **Version portable** : il est aussi possible de lancer directement `SuiviTemps.exe`
> (sans installeur). Aucun runtime .NET à installer.

### Configuration requise
- Windows 10 / 11 (64 bits)
- ~200 Mo d'espace disque
- Aucune dépendance externe (.NET inclus dans l'exécutable)

---

## 🛠️ Développement

### Prérequis
- **SDK .NET 8** :
  ```powershell
  winget install Microsoft.DotNet.SDK.8
  ```

### Lancer en développement
```powershell
cd "E:\Dev Web\Vs Code\TimeTracker"
dotnet run
```

### Compiler l'exécutable autonome (self-contained, fichier unique)
```powershell
.\publish.ps1
```
Résultat : `bin\Release\net8.0-windows\win-x64\publish\SuiviTemps.exe` (~75 Mo, fonctionne seul,
sans .NET installé).

### Construire l'installeur
Prérequis : avoir exécuté `publish.ps1`, puis [Inno Setup 6](https://jrsoftware.org/isdl.php).
```powershell
iscc installer.iss
```
Résultat : `Output\DGDevGestion-Setup-1.8.0.exe`.

---

## 🧭 Utilisation

1. **Ajouter un projet** : nom, taux horaire, et (optionnel) l'exécutable qui déclenche le suivi auto.
2. **Suivi manuel** : sélectionner un projet puis « Démarrer » / « Arrêter ».
3. **Suivi automatique** : cocher « Activer le suivi automatique ». Le chrono suit la fenêtre active
   et se met en pause après inactivité.
4. **Facturation** : sélectionner un projet puis « Facturer les heures… » (ou ouvrir
   « 🧾 Facturation » dans la barre d'outils). Coordonnées, logo, mentions légales et TVA se
   règlent dans Facturation › Réglages.
5. **Récap & export** : total heures + montant par projet, export CSV (récap ou détail des sessions).

Le **manuel d'utilisation** complet s'ouvre dans Facturation › Réglages › « 📖 Manuel d'utilisation ».

### Trouver le nom d'un exécutable
Le panneau « Suivi automatique » affiche en direct la **fenêtre active** (nom du processus).
Mettez au premier plan le logiciel voulu, lisez le nom affiché, et saisissez-le dans le champ
« Exécutable » du projet (sans `.exe`). Exemples : `Code` (VS Code), `devenv` (Visual Studio),
`chrome`, `photoshop`.

---

## 🗂️ Structure du projet

- `Models/` — `Project`, `ProjectTask`, `TimeSession`
- `Data/Repository.cs` — accès SQLite (projets, tâches, sessions, données de facturation, agrégats)
- `Services/`
  - `Win32.cs` — fenêtre active + inactivité (API Windows)
  - `AutoTracker.cs` — sonde périodique du suivi automatique
  - `BillingSummary.cs` — totaux de facturation pour le tableau de bord
  - `BackupService.cs` — sauvegarde quotidienne de la base et archives PDF
  - `FacturXService.cs` — conversion du PDF en Factur-X (PDF/A-3 + XML CII)
  - `CsvExport.cs` — export CSV (récap / sessions)
  - `ThemeManager.cs` — thème clair / sombre
  - `HotkeyService.cs` — raccourcis clavier globaux
  - `TrayService.cs` — icône dans la zone de notification
  - `AutostartService.cs` — démarrage automatique avec Windows
- Fenêtres (`*.xaml`) — `MainWindow`, `ProjectDialog`, `TasksDialog`, `DashboardDialog`,
  `HistoryDialog`, `SessionEditDialog`, `BillingWindow` (Facturation), `SettingsDialog`
- `Facturation/` — l'outil web de facturation (HTML/CSS/JS), embarqué dans l'exe et servi à
  `BillingWindow` ; copie du projet « Facturation DG-Dev »
  - `Facturation/manuel.html` — **manuel d'utilisation**, ouvert depuis Facturation › Réglages ›
    « 📖 Manuel d'utilisation ». ⚠️ À mettre à jour à chaque fonctionnalité ajoutée, modifiée ou retirée.
- `publish.ps1` — script de publication (exe autonome)
- `installer.iss` — script Inno Setup (installeur)

---

## ⚙️ Technologies

- **.NET 8** / **WPF** (+ WinForms pour l'icône de notification)
- [Microsoft.Data.Sqlite](https://learn.microsoft.com/dotnet/standard/data/sqlite/) `8.0.11`
- [Microsoft Edge WebView2](https://learn.microsoft.com/microsoft-edge/webview2/) `1.0.4370.26`
  (fenêtre Facturation ; le runtime WebView2 est fourni avec Windows 11)
- [PDFsharp](https://www.pdfsharp.com/) `6.2.4` (licence MIT) — Factur-X

---

© 2026 DG-Dev — [dg-dev.pro](https://dg-dev.pro/)
