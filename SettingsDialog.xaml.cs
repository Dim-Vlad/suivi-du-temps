using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Windows;
using Microsoft.Win32;
using TimeTracker.Data;
using TimeTracker.Services;

namespace TimeTracker;

public partial class SettingsDialog : Window
{
    private readonly Repository _repo;
    private bool _loading;

    /// <summary>Vrai si l'utilisateur a restauré une base (la fenêtre principale doit recharger).</summary>
    public bool DatabaseRestored { get; private set; }

    /// <summary>Vrai si l'utilisateur a demandé un redémarrage pour déplacer le dossier des données.</summary>
    public bool RestartRequested { get; private set; }

    public SettingsDialog(Repository repo)
    {
        _repo = repo;
        InitializeComponent();
        SourceInitialized += (_, _) => TitleBar.Apply(this);
        // Empêche la fenêtre de dépasser l'écran : au-delà, le contenu défile.
        MaxHeight = SystemParameters.WorkArea.Height - 40;
        Load();
    }

    private void Load()
    {
        _loading = true;
        LightThemeBox.IsChecked = ThemeManager.Current == ThemeManager.Theme.Light;
        AutostartBox.IsChecked = AutostartService.IsEnabled();
        TrayBox.IsChecked = _repo.GetSetting(SettingKeys.Tray) == "1";
        HotkeyBox.Text = _repo.GetSetting(SettingKeys.Hotkey) ?? "";
        ShowDataDir();
        _loading = false;
    }

    // ---------------- Dossier des données ----------------

    private void ShowDataDir()
    {
        DataDirBox.Text = DataLocation.CurrentDir;
        var pending = DataLocation.PendingDir;
        DefaultDataDirBtn.IsEnabled = !DataLocation.IsDefault;
        CancelMoveBtn.Visibility = pending is null ? Visibility.Collapsed : Visibility.Visible;
        if (pending is not null)
            DataDirHint.Text = $"Déplacement prévu au prochain démarrage vers :\n{pending}";
    }

    private void ChangeDataDir_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFolderDialog
        {
            Title = "Choisir le dossier des données",
            InitialDirectory = Directory.Exists(DataLocation.CurrentDir) ? DataLocation.CurrentDir : ""
        };
        if (dlg.ShowDialog(this) != true) return;
        RequestMove(dlg.FolderName);
    }

    private void DefaultDataDir_Click(object sender, RoutedEventArgs e) => RequestMove(DataLocation.DefaultDir);

    private void OpenDataDir_Click(object sender, RoutedEventArgs e)
    {
        try { Process.Start(new ProcessStartInfo("explorer.exe", $"\"{DataLocation.CurrentDir}\"") { UseShellExecute = true }); }
        catch (Exception ex) { MessageDialog.Show("Impossible d'ouvrir le dossier :\n" + ex.Message, "Réglages", MessageBoxButton.OK, MessageBoxImage.Error); }
    }

    private void CancelMove_Click(object sender, RoutedEventArgs e)
    {
        DataLocation.CancelMove();
        DataDirHint.Text = "Déplacement annulé : les données restent dans le dossier actuel.";
        ShowDataDir();
    }

    /// <summary>Vérifie le dossier choisi, note le déplacement et propose de redémarrer.</summary>
    private void RequestMove(string dir)
    {
        if (DataLocation.SamePath(dir, DataLocation.CurrentDir))
        {
            MessageDialog.Show("Les données sont déjà dans ce dossier.", "Réglages");
            return;
        }

        var cloud = DataLocation.SyncWarning(dir);
        if (cloud is not null && MessageDialog.Show(
                $"Ce dossier semble synchronisé par {cloud}.\n" +
                "La synchronisation peut copier la base pendant que l'application l'écrit, ou créer des fichiers « en conflit » si deux PC l'utilisent : vous risquez de perdre des données.\n\n" +
                "Pour garder une copie dans le cloud, préférez le dossier des sauvegardes (🧾 Facturation › Réglages).",
                "Dossier des données", MessageBoxButton.YesNo, MessageBoxImage.Warning, "Choisir quand même", "Annuler") != MessageBoxResult.Yes)
            return;

        bool useExisting = false;
        if (DataLocation.HasDatabase(dir))
        {
            var r = MessageDialog.Show(
                "Ce dossier contient déjà une base DG-Dev Gestion.\n" +
                "• Utiliser cette base : l'application reprend les données de ce dossier (vos données actuelles restent où elles sont).\n" +
                "• Y copier mes données : la base du dossier est mise de côté sous un autre nom (pas supprimée), puis remplacée par vos données actuelles.",
                "Dossier des données", MessageBoxButton.YesNoCancel, MessageBoxImage.Question, "Utiliser cette base", "Y copier mes données");
            if (r == MessageBoxResult.Cancel) return;
            useExisting = r == MessageBoxResult.Yes;
        }

        try { DataLocation.RequestMove(dir, useExisting); }
        catch (Exception ex)
        {
            MessageDialog.Show("Impossible d'utiliser ce dossier :\n" + ex.Message, "Réglages", MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }
        ShowDataDir();

        var now = MessageDialog.Show(
            "Redémarrer maintenant ?\n" +
            "Le dossier des données change au redémarrage de l'application, avant l'ouverture de la base. Un chrono en cours sera arrêté et enregistré.",
            "Dossier des données", MessageBoxButton.YesNo, MessageBoxImage.Question, "Redémarrer", "Plus tard");
        if (now == MessageBoxResult.Yes)
        {
            if (!Save()) return;
            RestartRequested = true;
            Close();
        }
    }

    private void LightTheme_Changed(object sender, RoutedEventArgs e)
    {
        if (_loading) return;
        ThemeManager.Apply(LightThemeBox.IsChecked == true ? ThemeManager.Theme.Light : ThemeManager.Theme.Dark);
        _repo.SetSetting(SettingKeys.Theme, ThemeManager.Current == ThemeManager.Theme.Light ? "light" : "dark");
    }

    private void Backup_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new SaveFileDialog
        {
            Filter = "Sauvegarde SuiviTemps (*.db)|*.db|Tous les fichiers (*.*)|*.*",
            FileName = $"suivitemps_sauvegarde_{DateTime.Now:yyyy-MM-dd_HHmm}.db"
        };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            _repo.Backup(dlg.FileName);
            MessageDialog.Show($"Sauvegarde créée :\n{dlg.FileName}", "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageDialog.Show("Échec de la sauvegarde :\n" + ex.Message, "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void Restore_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog
        {
            Filter = "Sauvegarde SuiviTemps (*.db)|*.db|Tous les fichiers (*.*)|*.*",
            CheckFileExists = true
        };
        if (dlg.ShowDialog(this) != true) return;

        var r = MessageDialog.Show(
            "Restaurer cette sauvegarde ?\nToutes les données actuelles seront définitivement remplacées.",
            "Restaurer", MessageBoxButton.YesNo, MessageBoxImage.Warning, "Restaurer", "Annuler");
        if (r != MessageBoxResult.Yes) return;

        try
        {
            _repo.Restore(dlg.FileName);
            DatabaseRestored = true;
            MessageDialog.Show("Base restaurée.", "Réglages", MessageBoxButton.OK, MessageBoxImage.Information);
            Close();
        }
        catch (Exception ex)
        {
            MessageDialog.Show("Échec de la restauration :\n" + ex.Message, "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    // ---------------- Export global (tous les projets, depuis le début) ----------------

    private void BtnExportSummary_Click(object sender, RoutedEventArgs e)
    {
        var projects = _repo.GetProjects();
        if (projects.Count == 0) { MessageDialog.Show("Aucun projet à exporter.", "Réglages"); return; }

        var dlg = new SaveFileDialog { Filter = "CSV (*.csv)|*.csv", FileName = $"recap_global_{DateTime.Now:yyyy-MM-dd}.csv" };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            CsvExport.WriteSummary(dlg.FileName, projects);
            MessageDialog.Show("Récap global exporté :\n" + dlg.FileName, "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageDialog.Show("Échec de l'export :\n" + ex.Message, "Réglages", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void BtnExportAllSessions_Click(object sender, RoutedEventArgs e)
    {
        var projects = _repo.GetProjects();
        var sessions = _repo.GetSessions();
        if (sessions.Count == 0) { MessageDialog.Show("Aucune session à exporter.", "Réglages"); return; }

        var dlg = new SaveFileDialog { Filter = "CSV (*.csv)|*.csv", FileName = $"sessions_tous_projets_{DateTime.Now:yyyy-MM-dd}.csv" };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            var byId = projects.ToDictionary(p => p.Id);
            CsvExport.WriteSessions(dlg.FileName, byId, sessions);
            MessageDialog.Show("Sessions de tous les projets exportées :\n" + dlg.FileName, "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageDialog.Show("Échec de l'export :\n" + ex.Message, "Réglages", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    /// <summary>Enregistre tous les réglages. Retourne faux si une validation a échoué (rien n'est fermé).</summary>
    private bool Save()
    {
        // Démarrage auto.
        try { AutostartService.SetEnabled(AutostartBox.IsChecked == true); }
        catch (Exception ex)
        {
            MessageDialog.Show("Impossible de configurer le démarrage automatique :\n" + ex.Message,
                "Réglages", MessageBoxButton.OK, MessageBoxImage.Warning);
        }

        // Zone de notification.
        _repo.SetSetting(SettingKeys.Tray, TrayBox.IsChecked == true ? "1" : "0");

        // Raccourci — validation.
        var combo = HotkeyBox.Text.Trim();
        if (combo.Length > 0 && !HotkeyService.TryParse(combo, out _, out _))
        {
            MessageDialog.Show("Raccourci invalide. Exemple : Ctrl+Alt+S (au moins un modificateur).",
                "Réglages", MessageBoxButton.OK, MessageBoxImage.Warning);
            return false;
        }
        _repo.SetSetting(SettingKeys.Hotkey, combo);
        return true;
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        if (Save())
            SaveStatus.Text = $"✓ Modifications enregistrées ({DateTime.Now:HH:mm:ss})";
    }

    private void Close_Click(object sender, RoutedEventArgs e)
    {
        if (!Save()) return;   // validation échouée : on garde la fenêtre ouverte
        Close();
    }
}
