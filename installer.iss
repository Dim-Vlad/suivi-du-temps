; Installeur « DG-Dev Gestion » — Inno Setup (gratuit : https://jrsoftware.org/isdl.php)
;
; Prérequis : avoir exécuté publish.ps1 (produit l'exe autonome dans bin\...\publish).
; Compilation : ouvrir ce fichier dans Inno Setup puis « Build > Compile »,
;               ou en ligne de commande :  iscc installer.iss
; Résultat : Output\DGDevGestion-Setup-1.1.0.exe  (à proposer au téléchargement).
;
; Installation par utilisateur (aucun droit administrateur requis).

#define MyAppName "DG-Dev Gestion"
#define MyAppVersion "1.10.0"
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
; Le logiciel s'appelait « Suivi du temps » jusqu'à la 1.1 : on n'en reprend pas l'ancien groupe.
UsePreviousGroup=no
; Installation sans élévation (dossier par utilisateur) ; l'utilisateur peut choisir « pour tous » s'il est admin.
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=Output
OutputBaseFilename=DGDevGestion-Setup-{#MyAppVersion}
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


[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[InstallDelete]
; Restes de la version 1.0 (police de QuestPDF, retiré avec l'ancienne facturation).
Type: filesandordirs; Name: "{app}\LatoFont"
; Anciens raccourcis « Suivi du temps » (le logiciel a été renommé).
Type: filesandordirs; Name: "{autoprograms}\Suivi du temps"
Type: files; Name: "{autodesktop}\Suivi du temps.lnk"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent

[Code]
// La fenêtre Facturation utilise Microsoft Edge WebView2 (présent d'office sous Windows 11,
// parfois absent sous Windows 10). S'il manque, on prévient sans bloquer l'installation.
const
  WebView2Key = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function WebView2Installed(): Boolean;
var
  V: String;
begin
  Result :=
    (RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\' + WebView2Key, 'pv', V) and (V <> '') and (V <> '0.0.0.0')) or
    (RegQueryStringValue(HKLM, 'SOFTWARE\' + WebView2Key, 'pv', V) and (V <> '') and (V <> '0.0.0.0')) or
    (RegQueryStringValue(HKCU, 'Software\' + WebView2Key, 'pv', V) and (V <> '') and (V <> '0.0.0.0'));
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
begin
  if (CurStep = ssPostInstall) and (not WizardSilent()) and (not WebView2Installed()) then
    if MsgBox('La fenêtre « Facturation » a besoin du composant gratuit Microsoft Edge WebView2, ' +
              'qui n''est pas installé sur ce PC.' + #13#10#13#10 +
              'Ouvrir la page de téléchargement de Microsoft maintenant ?',
              mbConfirmation, MB_YESNO) = IDYES then
      ShellExec('open', 'https://developer.microsoft.com/microsoft-edge/webview2/#download',
                '', '', SW_SHOWNORMAL, ewNoWait, Code);
end;
