# Suivi du temps

Application de bureau Windows (WPF / .NET 8, C#) pour mesurer le temps passé par projet et
facturer les heures. Suivi **manuel** (chrono marche/arrêt) et **automatique** (chrono lié à la
fenêtre active + détection d'inactivité). Stockage local en SQLite. Export CSV pour la facturation.

## Prérequis

- **SDK .NET 8** (pour compiler) :
  ```powershell
  winget install Microsoft.DotNet.SDK.8
  ```
- Le **runtime** .NET 8 Desktop suffit pour *exécuter* l'app une fois compilée (déjà présent ici).

## Lancer en développement

```powershell
cd "E:\Dev Web\Vs Code\TimeTracker"
dotnet run
```

## Compiler un exécutable autonome

```powershell
dotnet publish -c Release -r win-x64 --self-contained false -o publish
```
L'exécutable `SuiviTemps.exe` se trouve ensuite dans `publish\`.

## Utilisation

1. **Ajouter** un projet : nom, taux horaire, et (optionnel) l'exécutable qui déclenche le suivi auto.
2. **Suivi manuel** : sélectionner un projet puis « Démarrer » / « Arrêter ».
3. **Suivi automatique** : cocher « Activer le suivi automatique ». Le chrono tourne tant que la
   fenêtre active correspond à l'exe d'un projet, et se met en pause après X minutes d'inactivité.
   Le suivi manuel est prioritaire (pas de double comptage).
4. **Récap & export** : total heures + montant par projet, export CSV (récap ou détail des sessions).

### Trouver le nom d'un exécutable

Le panneau « Suivi automatique » affiche en direct la **fenêtre active** (nom du processus).
Mets au premier plan le logiciel voulu, lis le nom affiché, et saisis-le dans le champ « Exécutable »
du projet (sans `.exe`). Exemples : `Code` (VS Code), `devenv` (Visual Studio), `chrome`, `photoshop`.

## Données

Base SQLite locale : `%APPDATA%\SuiviTemps\suivitemps.db`.

## Structure

- `Models/` — `Project`, `TimeSession`
- `Data/Repository.cs` — accès SQLite (projets, sessions, agrégats)
- `Services/Win32.cs` — fenêtre active + inactivité (API Windows)
- `Services/AutoTracker.cs` — sonde périodique
- `Services/CsvExport.cs` — export CSV (récap / sessions)
- `MainWindow.xaml` / `ProjectDialog.xaml` — interface
