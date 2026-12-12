# Suivi du temps

Application de bureau **Windows** (WPF / .NET 8, C#) pour mesurer le temps passé par projet,
suivre son activité et **facturer ses heures** — avec génération de **factures électroniques
Factur-X**. Suivi **manuel** (chrono marche/arrêt) et **automatique** (chrono lié à la fenêtre
active + détection d'inactivité). Stockage **100 % local** en SQLite, aucune connexion Internet
requise.

> 💡 Vous cherchez juste à **utiliser** l'application ? Téléchargez l'installeur prêt à l'emploi
> depuis la page **[Releases](../../releases)** (`SuiviTemps-Setup-1.0.0.exe`).

---

## ✨ Fonctionnalités

### ⏱️ Suivi du temps
- **Suivi manuel** : démarrer / arrêter un chrono sur le projet sélectionné.
- **Suivi automatique** : le chrono tourne tant que la fenêtre active correspond à l'exécutable
  associé à un projet, et se met en pause après X minutes d'inactivité. Le suivi manuel reste
  prioritaire (pas de double comptage).
- Gestion de **projets** (taux horaire, exécutable déclencheur) et de **tâches** par projet.
- **Historique des sessions** avec édition / correction manuelle.

### 🧾 Facturation
- Génération de **factures électroniques Factur-X** (PDF avec XML embarqué), via QuestPDF.
- **Aperçu** et **historique** des factures.
- Calcul automatique des montants à partir du taux horaire et des heures suivies.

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
- **Sauvegarde / restauration** intégrée (Réglages → Base de données).
- Les données ne sont **pas** dans le dossier d'installation : désinstaller l'app ne les supprime pas.

---

## 💻 Installation (utilisateur)

1. Télécharger **`SuiviTemps-Setup-1.0.0.exe`** depuis les [Releases](../../releases).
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
Résultat : `Output\SuiviTemps-Setup-1.0.0.exe`.

---

## 🧭 Utilisation

1. **Ajouter un projet** : nom, taux horaire, et (optionnel) l'exécutable qui déclenche le suivi auto.
2. **Suivi manuel** : sélectionner un projet puis « Démarrer » / « Arrêter ».
3. **Suivi automatique** : cocher « Activer le suivi automatique ». Le chrono suit la fenêtre active
   et se met en pause après inactivité.
4. **Facturation** : générer une facture Factur-X à partir des heures suivies, la prévisualiser et
   la retrouver dans l'historique.
5. **Récap & export** : total heures + montant par projet, export CSV (récap ou détail des sessions).

### Trouver le nom d'un exécutable
Le panneau « Suivi automatique » affiche en direct la **fenêtre active** (nom du processus).
Mettez au premier plan le logiciel voulu, lisez le nom affiché, et saisissez-le dans le champ
« Exécutable » du projet (sans `.exe`). Exemples : `Code` (VS Code), `devenv` (Visual Studio),
`chrome`, `photoshop`.

---

## 🗂️ Structure du projet

- `Models/` — `Project`, `ProjectTask`, `TimeSession`, `Invoice`, `InvoiceLine`
- `Data/Repository.cs` — accès SQLite (projets, tâches, sessions, factures, agrégats)
- `Services/`
  - `Win32.cs` — fenêtre active + inactivité (API Windows)
  - `AutoTracker.cs` — sonde périodique du suivi automatique
  - `InvoiceService.cs` / `FacturXService.cs` — génération des factures Factur-X
  - `CsvExport.cs` — export CSV (récap / sessions)
  - `ThemeManager.cs` — thème clair / sombre
  - `HotkeyService.cs` — raccourcis clavier globaux
  - `TrayService.cs` — icône dans la zone de notification
  - `AutostartService.cs` — démarrage automatique avec Windows
- Fenêtres (`*.xaml`) — `MainWindow`, `ProjectDialog`, `TasksDialog`, `DashboardDialog`,
  `HistoryDialog`, `SessionEditDialog`, `InvoicePreviewDialog`, `InvoiceHistoryDialog`,
  `SettingsDialog`
- `publish.ps1` — script de publication (exe autonome)
- `installer.iss` — script Inno Setup (installeur)

---

## ⚙️ Technologies

- **.NET 8** / **WPF** (+ WinForms pour l'icône de notification)
- [Microsoft.Data.Sqlite](https://learn.microsoft.com/dotnet/standard/data/sqlite/) `8.0.11`
- [QuestPDF](https://www.questpdf.com/) `2025.7.4` (génération PDF / Factur-X)

---

© 2026 DG-Dev — [dg-dev.pro](https://dg-dev.pro/)
