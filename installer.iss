; Installeur « Suivi du temps » — Inno Setup (gratuit : https://jrsoftware.org/isdl.php)
;
; Prérequis : avoir exécuté publish.ps1 (produit l'exe autonome dans bin\...\publish).
; Compilation : ouvrir ce fichier dans Inno Setup puis « Build > Compile »,
;               ou en ligne de commande :  iscc installer.iss
; Résultat : Output\SuiviTemps-Setup-1.0.0.exe  (à proposer au téléchargement).
;
; Installation par utilisateur (aucun droit administrateur requis).

#define MyAppName "Suivi du temps"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "DG-Dev"
#define MyAppExeName "SuiviTemps.exe"
#define MyPublishDir "bin\Release\net8.0-windows\win-x64\publish"

[Setup]
; AppId : identifiant unique et STABLE de l'application (ne jamais le changer entre deux versions).
AppId={{8F3A6C21-5D47-4E9B-A1C8-7B2E0F4D9A63}}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL=https://dg-dev.pro/
DefaultDirName={autopf}\SuiviTemps
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
; Installation sans élévation (dossier par utilisateur) ; l'utilisateur peut choisir « pour tous » s'il est admin.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=Output
OutputBaseFilename=SuiviTemps-Setup-{#MyAppVersion}
SetupIconFile=app.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}

[Languages]
Name: "french"; MessagesFile: "compiler:Languages\French.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#MyPublishDir}\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
; Licence de la police Lato embarquée par QuestPDF (l'appli fonctionne sans, mais l'OFL impose de la joindre).
Source: "{#MyPublishDir}\LatoFont\OFL.txt"; DestDir: "{app}\LatoFont"; Flags: ignoreversion skipifsourcedoesntexist

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent
