<div align="center">

# DG-Dev Gestion

**Facturation et suivi du temps pour micro-entrepreneur, sur Windows.**
Devis, factures, avoirs, suivi financier et chronomètre par projet, dans une seule application,
100 % locale.

[![Version](https://img.shields.io/github/v/release/Dim-Vlad/suivi-du-temps?label=version&color=3fbfa6)](../../releases/latest)
![Windows 10 / 11](https://img.shields.io/badge/Windows-10%20%2F%2011-6ea8f5)
![.NET 8](https://img.shields.io/badge/.NET-8-a98cf5)
![Hors ligne](https://img.shields.io/badge/donn%C3%A9es-100%20%25%20locales-f2c14e)

**[⬇ Télécharger la dernière version](../../releases/latest)**

<img src="docs/images/tableau-de-bord.png" alt="Tableau de bord du Gestionnaire de facturation" width="860">

</div>

---

## Sommaire

- **Pour les utilisateurs** : [Fonctionnalités](#-fonctionnalités) · [Captures d'écran](#-captures-décran) · [Installation](#-installation) · [Bien démarrer](#-bien-démarrer) · [Vos données](#-vos-données)
- **Pour les développeurs** : [Compiler et publier](#-compiler-et-publier) · [Structure du projet](#-structure-du-projet) · [Technologies](#-technologies)

---

# 👤 Pour les utilisateurs

## ✨ Fonctionnalités

| Module | Ce qu'il fait |
|---|---|
| 🧾 **Devis, factures, avoirs** | Numérotation continue, documents émis verrouillés, acomptes et facture de solde, remises, PDF A4 et **Factur-X** (EN 16931) pour les clients professionnels, à déposer sur votre plateforme agréée (lien dans les Réglages). |
| 👥 **Clients et prestations** | Fiches clients avec **historique** (facturé, payé, reste dû, heures suivies), catalogue de prestations réutilisables. |
| 🔁 **Abonnements** | Registre des contrats d'entretien de sites : formules, échéances calculées, alertes de reconduction et de résiliation, suivi mensuel des tâches, des heures et du paiement, brouillons des factures du mois (abonnement et heures en plus), rapport mensuel en PDF avec les notes Google PageSpeed du site, modèles de mails préremplis (facture, relances, rapport, reconduction…) à copier ou à déposer en brouillons Gmail avec leurs PDF, jamais envoyés par le logiciel. |
| 💶 **Suivi financier** | Encaissé, cotisations URSSAF, impôt (versement libératoire), réserve, montants à déclarer par mois et trimestre, export CSV. |
| 🛒 **Achats et charges** | Registre des achats obligatoire pour la vente, charges, totaux annuels et exports CSV. |
| 📈 **Tableau de bord** | Encaissé, facturé, à encaisser, factures en retard et **seuils micro-entreprise / franchise de TVA**. |
| ⏱️ **Suivi du temps** | Chrono **manuel** ou **automatique** (suit la fenêtre active, pause sur inactivité), projets, sous-tâches, historique modifiable. |
| 🔁 **Heures → facture** | « Facturer les heures… » crée une facture pré-remplie avec les sessions non facturées, sans double facturation. |
| 💾 **Sauvegardes** | Sauvegarde automatique quotidienne, archive PDF de chaque document émis, dossier des données au choix. |
| 🎨 **Confort** | Thème clair / sombre, icône dans la zone de notification, raccourcis clavier, démarrage avec Windows. |
| 📖 **Manuel intégré** | Toutes les fonctionnalités expliquées pas à pas, dans Facturation › Réglages › « 📖 Manuel d'utilisation ». |

## 📸 Captures d'écran

<table>
<tr>
<td width="50%"><img src="docs/images/factures-devis.png" alt="Liste des factures et devis"><br><sub>Factures &amp; devis : statuts, échéances, retards.</sub></td>
<td width="50%"><img src="docs/images/suivi-financier.png" alt="Suivi financier"><br><sub>Suivi financier : URSSAF, réserve, disponible.</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/tableau-de-bord.png" alt="Tableau de bord"><br><sub>Tableau de bord et seuils de l'année.</sub></td>
<td width="50%"><img src="docs/images/manuel.png" alt="Manuel d'utilisation intégré"><br><sub>Le manuel d'utilisation intégré.</sub></td>
</tr>
</table>

<sub>Captures réalisées avec des données de démonstration.</sub>

## 💻 Installation

1. Téléchargez **`DGDevGestion-Setup-x.y.z.exe`** depuis la [dernière version](../../releases/latest).
2. Double-cliquez dessus. Si Windows affiche « Windows a protégé votre ordinateur » (l'application
   n'est pas signée par un éditeur commercial) : **Informations complémentaires** → **Exécuter quand même**.
3. Suivez l'assistant. **Aucun droit administrateur** n'est nécessaire.

**Configuration requise** : Windows 10 ou 11 (64 bits), environ 200 Mo d'espace disque. Aucune
installation de .NET. Connexion Internet facultative, seulement pour les rapports mensuels et
les brouillons Gmail.

> **Mise à jour** : installez la nouvelle version par-dessus l'ancienne, vos données sont conservées.
> Par précaution, faites d'abord une sauvegarde (Facturation › Réglages › Sauvegarder).

## 🚀 Bien démarrer

1. **Réglages** : renseignez votre entreprise (nom, SIREN, adresse, logo), le régime de TVA et vos mentions.
2. **Clients** : créez vos clients, professionnels ou particuliers.
3. **Prestations** : ajoutez les prestations que vous facturez souvent.
4. **＋ Devis / ＋ Facture** : créez un document, puis émettez-le et exportez-le en PDF.
5. **⏱ Suivi du temps** : créez un projet pour un client, lancez le chrono, puis « Facturer les heures… ».

Le détail de chaque écran est dans le **manuel d'utilisation**, ouvert depuis Facturation › Réglages ›
« 📖 Manuel d'utilisation ».

## 💾 Vos données

- Tout est enregistré **sur votre ordinateur**, dans une base SQLite :
  `%APPDATA%\SuiviTemps\suivitemps.db` (emplacement modifiable dans les Réglages).
- **Sauvegarde automatique** chaque jour (les 30 dernières sont gardées) dans
  `Documents\DG-Dev Gestion\Sauvegardes`.
- **Archive PDF** de chaque document émis dans `Documents\DG-Dev Gestion\Archives\<année>`.
- Désinstaller l'application **ne supprime pas** vos données.

<sub>Anciennement « Suivi du temps » : l'exécutable (`SuiviTemps.exe`) et le dossier de données
gardent ce nom, pour que les mises à jour conservent vos données.</sub>

---

# 🛠️ Pour les développeurs

## 🔧 Compiler et publier

**Prérequis** : [SDK .NET 8](https://dotnet.microsoft.com/download/dotnet/8.0) et, pour l'installeur,
[Inno Setup 6](https://jrsoftware.org/isdl.php).

```powershell
dotnet run                 # lancer en développement
.\publish.ps1              # exe autonome : bin\Release\net8.0-windows\win-x64\publish\SuiviTemps.exe
iscc installer.iss         # installeur : Output\DGDevGestion-Setup-<version>.exe
```

**Nouvelle version** :
1. Changer le numéro dans `TimeTracker.csproj`, `installer.iss`, `LISEZMOI.txt` et `Facturation/manuel.html`.
2. Écrire les notes dans `.github/release-notes/v<version>.md`.
3. Commiter, créer le tag `v<version>`, pousser, puis construire l'installeur et le joindre à la release GitHub.

> ⚠️ **Manuel d'utilisation** : toute fonctionnalité ajoutée, modifiée ou retirée doit être reportée
> dans `Facturation/manuel.html` (section, sommaire et numéro de version).

## 📁 Structure du projet

```
├── App.xaml, MainWindow.xaml        Application et fenêtre « Suivi du temps »
├── BillingWindow.xaml               Fenêtre du Gestionnaire de facturation (WebView2)
├── *Dialog.xaml                     Projet, sous-tâches, tableau de bord, historique,
│                                    session, réglages, messages
├── Models/                          Project, ProjectTask, TimeSession
├── Data/Repository.cs               Accès SQLite (temps et facturation)
├── Services/                        Suivi automatique, sauvegardes, Factur-X, export CSV,
│                                    thème, raccourcis, zone de notification, démarrage auto…
├── Facturation/                     Gestionnaire de facturation (HTML / CSS / JS), embarqué dans l'exe
│   └── manuel.html                  Manuel d'utilisation (Réglages › 📖 Manuel d'utilisation)
├── docs/images/                     Captures d'écran du README
├── publish.ps1                      Publication de l'exe autonome
└── installer.iss                    Script de l'installeur Inno Setup
```

## 🧩 Technologies

- **.NET 8 / WPF** (et WinForms pour l'icône de notification)
- [Microsoft.Data.Sqlite](https://learn.microsoft.com/dotnet/standard/data/sqlite/) — base locale
- [Microsoft Edge WebView2](https://learn.microsoft.com/microsoft-edge/webview2/) — Gestionnaire de facturation
- [PDFsharp](https://www.pdfsharp.com/) (MIT) — PDF/A-3 Factur-X
- [MailKitLite](https://github.com/jstedfast/MailKit) (MIT) — dépôt des brouillons Gmail (IMAP)
- Gestionnaire de facturation en **JavaScript sans dépendance**

---

<div align="center">

© 2026 DG-Dev — [dg-dev.pro](https://dg-dev.pro/)

</div>
