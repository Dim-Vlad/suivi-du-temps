using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Media.Imaging;
using Microsoft.Win32;
using TimeTracker.Data;
using TimeTracker.Services;

namespace TimeTracker;

public partial class SettingsDialog : Window
{
    private readonly Repository _repo;
    private bool _loading;

    /// <summary>Chemin courant du logo (vide = aucun). Enregistré à la fermeture.</summary>
    private string _logoPath = "";

    /// <summary>Vrai si l'utilisateur a restauré une base (la fenêtre principale doit recharger).</summary>
    public bool DatabaseRestored { get; private set; }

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
        CompanyBox.Text = _repo.GetSetting(SettingKeys.Company) ?? "";
        CompanyTaglineBox.Text = _repo.GetSetting(SettingKeys.CompanyTagline) ?? "";
        CompanyAddressBox.Text = _repo.GetSetting(SettingKeys.CompanyAddress) ?? "";
        CompanySiretBox.Text = _repo.GetSetting(SettingKeys.CompanySiret) ?? "";
        CompanyVatBox.Text = _repo.GetSetting(SettingKeys.CompanyVat) ?? "";
        CompanyLegalFormBox.Text = _repo.GetSetting(SettingKeys.CompanyLegalForm) ?? "";
        CompanyCapitalBox.Text = _repo.GetSetting(SettingKeys.CompanyCapital) ?? "";
        CompanyRcsBox.Text = _repo.GetSetting(SettingKeys.CompanyRcs) ?? "";
        CompanyInsuranceBox.Text = _repo.GetSetting(SettingKeys.CompanyInsurance) ?? "";
        // Non configuré ⇒ 0 % (franchise en base de TVA) ; mettre 20 pour le taux normal.
        var vatRate = _repo.GetSetting(SettingKeys.CompanyVatRate);
        CompanyVatRateBox.Text = string.IsNullOrWhiteSpace(vatRate) ? "0" : vatRate;
        CompanyEmailBox.Text = _repo.GetSetting(SettingKeys.CompanyEmail) ?? "";
        CompanyPhoneBox.Text = _repo.GetSetting(SettingKeys.CompanyPhone) ?? "";
        CompanyWebsiteBox.Text = _repo.GetSetting(SettingKeys.CompanyWebsite) ?? "";
        CompanyIbanBox.Text = _repo.GetSetting(SettingKeys.CompanyIban) ?? "";
        CompanyBicBox.Text = _repo.GetSetting(SettingKeys.CompanyBic) ?? "";
        CompanyPaymentDaysBox.Text = _repo.GetSetting(SettingKeys.CompanyPaymentDays) ?? "30";
        CompanyCountryBox.Text = _repo.GetSetting(SettingKeys.CompanyCountry) ?? "FR";
        _logoPath = _repo.GetSetting(SettingKeys.CompanyLogo) ?? "";
        ShowLogoPreview();
        _loading = false;
        UpdatePreview();
    }

    /// <summary>Met à jour l'aperçu du bloc émetteur, regroupé en blocs espacés
    /// (infos perso · SIRET/TVA · contact/site · paiement).</summary>
    private void UpdatePreview()
    {
        if (PreviewName is null) return;

        // Infos perso : nom (gras) + sous-titre + adresse.
        var name = CompanyBox.Text.Trim();
        PreviewName.Text = string.IsNullOrWhiteSpace(name) ? "Ton nom" : name;
        SetGroup(PreviewTagline, CompanyTaglineBox.Text.Trim());
        SetGroup(PreviewAddress, CompanyAddressBox.Text.Trim());

        // Identité fiscale : forme/capital, SIRET, RCS, TVA.
        var legal = "";
        var form = CompanyLegalFormBox.Text.Trim();
        var capital = CompanyCapitalBox.Text.Trim();
        if (!string.IsNullOrWhiteSpace(form) && !string.IsNullOrWhiteSpace(capital))
            legal = $"{form} au capital de {capital} €";
        else if (!string.IsNullOrWhiteSpace(form)) legal = form;
        else if (!string.IsNullOrWhiteSpace(capital)) legal = $"Capital social : {capital} €";
        SetGroup(PreviewIds, Join(
            legal,
            Lbl("SIRET", CompanySiretBox.Text),
            Lbl("RCS", CompanyRcsBox.Text),
            Lbl("TVA", CompanyVatBox.Text)));

        // Contact + site web.
        var contact = string.Join(" · ",
            new[] { CompanyEmailBox.Text.Trim(), CompanyPhoneBox.Text.Trim() }
                .Where(s => !string.IsNullOrWhiteSpace(s)));
        SetGroup(PreviewContactWeb, Join(contact, CompanyWebsiteBox.Text.Trim()));

        // Paiement : IBAN, BIC, délai, pays.
        var days = CompanyPaymentDaysBox.Text.Trim();
        var country = CompanyCountryBox.Text.Trim();
        SetGroup(PreviewPayment, Join(
            Lbl("IBAN", CompanyIbanBox.Text),
            Lbl("BIC", CompanyBicBox.Text),
            string.IsNullOrWhiteSpace(days) ? "" : $"Délai de paiement : {days} j",
            string.IsNullOrWhiteSpace(country) ? "" : $"Pays : {country.ToUpperInvariant()}"));
    }

    private static string Lbl(string label, string value)
        => string.IsNullOrWhiteSpace(value) ? "" : $"{label} : {value.Trim()}";

    private static string Join(params string[] lines)
        => string.Join("\n", lines.Where(s => !string.IsNullOrWhiteSpace(s)));

    private static void SetGroup(System.Windows.Controls.TextBlock tb, string text)
    {
        tb.Text = text;
        tb.Visibility = string.IsNullOrWhiteSpace(text) ? Visibility.Collapsed : Visibility.Visible;
    }

    private void Emitter_PreviewChanged(object sender, System.Windows.Controls.TextChangedEventArgs e)
        => UpdatePreview();

    /// <summary>Dossier des données de l'appli (%APPDATA%\SuiviTemps), où le logo est copié.</summary>
    private string DataDir => Path.GetDirectoryName(_repo.DbPath)!;

    private void ShowLogoPreview()
    {
        if (!string.IsNullOrWhiteSpace(_logoPath) && File.Exists(_logoPath))
        {
            try
            {
                var bmp = new BitmapImage();
                bmp.BeginInit();
                bmp.CacheOption = BitmapCacheOption.OnLoad;          // ne verrouille pas le fichier
                bmp.UriSource = new Uri(_logoPath);
                bmp.EndInit();
                LogoPreview.Source = bmp;
                LogoPreview.Visibility = Visibility.Visible;
                LogoPlaceholder.Visibility = Visibility.Collapsed;
                return;
            }
            catch { /* image illisible : on retombe sur le placeholder */ }
        }
        LogoPreview.Source = null;
        LogoPreview.Visibility = Visibility.Collapsed;
        LogoPlaceholder.Visibility = Visibility.Visible;
    }

    private void ChooseLogo_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog
        {
            Filter = "Images (*.png;*.jpg;*.jpeg)|*.png;*.jpg;*.jpeg|Tous les fichiers (*.*)|*.*",
            CheckFileExists = true
        };
        if (dlg.ShowDialog(this) != true) return;

        try
        {
            // Copie l'image dans le dossier de l'appli (indépendant du fichier d'origine).
            var ext = Path.GetExtension(dlg.FileName);
            if (string.IsNullOrWhiteSpace(ext)) ext = ".png";
            var dest = Path.Combine(DataDir, "logo" + ext);

            // Supprime un ancien logo d'une autre extension, le cas échéant.
            foreach (var old in Directory.GetFiles(DataDir, "logo.*"))
                if (!string.Equals(old, dest, StringComparison.OrdinalIgnoreCase))
                    try { File.Delete(old); } catch { }

            File.Copy(dlg.FileName, dest, overwrite: true);
            _logoPath = dest;
            ShowLogoPreview();
        }
        catch (Exception ex)
        {
            MessageBox.Show("Impossible d'importer le logo :\n" + ex.Message, "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void RemoveLogo_Click(object sender, RoutedEventArgs e)
    {
        _logoPath = "";
        ShowLogoPreview();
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
            MessageBox.Show($"Sauvegarde créée :\n{dlg.FileName}", "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageBox.Show("Échec de la sauvegarde :\n" + ex.Message, "Réglages",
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

        var r = MessageBox.Show(
            "Restaurer cette sauvegarde ?\nToutes les données actuelles seront définitivement remplacées.",
            "Restaurer", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (r != MessageBoxResult.Yes) return;

        try
        {
            _repo.Restore(dlg.FileName);
            DatabaseRestored = true;
            MessageBox.Show("Base restaurée.", "Réglages", MessageBoxButton.OK, MessageBoxImage.Information);
            Close();
        }
        catch (Exception ex)
        {
            MessageBox.Show("Échec de la restauration :\n" + ex.Message, "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    // ---------------- Export global (tous les projets, depuis le début) ----------------

    private void BtnExportSummary_Click(object sender, RoutedEventArgs e)
    {
        var projects = _repo.GetProjects();
        if (projects.Count == 0) { MessageBox.Show("Aucun projet à exporter.", "Réglages"); return; }

        var dlg = new SaveFileDialog { Filter = "CSV (*.csv)|*.csv", FileName = $"recap_global_{DateTime.Now:yyyy-MM-dd}.csv" };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            CsvExport.WriteSummary(dlg.FileName, projects);
            MessageBox.Show("Récap global exporté :\n" + dlg.FileName, "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageBox.Show("Échec de l'export :\n" + ex.Message, "Réglages", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void BtnExportAllSessions_Click(object sender, RoutedEventArgs e)
    {
        var projects = _repo.GetProjects();
        var sessions = _repo.GetSessions();
        if (sessions.Count == 0) { MessageBox.Show("Aucune session à exporter.", "Réglages"); return; }

        var dlg = new SaveFileDialog { Filter = "CSV (*.csv)|*.csv", FileName = $"sessions_tous_projets_{DateTime.Now:yyyy-MM-dd}.csv" };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            var byId = projects.ToDictionary(p => p.Id);
            CsvExport.WriteSessions(dlg.FileName, byId, sessions);
            MessageBox.Show("Sessions de tous les projets exportées :\n" + dlg.FileName, "Réglages",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageBox.Show("Échec de l'export :\n" + ex.Message, "Réglages", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    /// <summary>Enregistre tous les réglages. Retourne faux si une validation a échoué (rien n'est fermé).</summary>
    private bool Save()
    {
        // Démarrage auto.
        try { AutostartService.SetEnabled(AutostartBox.IsChecked == true); }
        catch (Exception ex)
        {
            MessageBox.Show("Impossible de configurer le démarrage automatique :\n" + ex.Message,
                "Réglages", MessageBoxButton.OK, MessageBoxImage.Warning);
        }

        // Zone de notification.
        _repo.SetSetting(SettingKeys.Tray, TrayBox.IsChecked == true ? "1" : "0");

        // Raccourci — validation.
        var combo = HotkeyBox.Text.Trim();
        if (combo.Length > 0 && !HotkeyService.TryParse(combo, out _, out _))
        {
            MessageBox.Show("Raccourci invalide. Exemple : Ctrl+Alt+S (au moins un modificateur).",
                "Réglages", MessageBoxButton.OK, MessageBoxImage.Warning);
            return false;
        }
        _repo.SetSetting(SettingKeys.Hotkey, combo);
        _repo.SetSetting(SettingKeys.Company, CompanyBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyTagline, CompanyTaglineBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyAddress, CompanyAddressBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanySiret, CompanySiretBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyVat, CompanyVatBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyLegalForm, CompanyLegalFormBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyCapital, CompanyCapitalBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyRcs, CompanyRcsBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyInsurance, CompanyInsuranceBox.Text.Trim());
        // Taux de TVA par défaut : virgule normalisée. On garde « 0 » (franchise) ;
        // vide ou illisible ⇒ non configuré (l'appli retombe sur 0 %, franchise).
        var vatRaw = CompanyVatRateBox.Text.Trim().Replace(',', '.');
        _repo.SetSetting(SettingKeys.CompanyVatRate,
            decimal.TryParse(vatRaw, System.Globalization.NumberStyles.Number,
                System.Globalization.CultureInfo.InvariantCulture, out var vr) && vr >= 0m
                ? vr.ToString(System.Globalization.CultureInfo.InvariantCulture) : "");
        _repo.SetSetting(SettingKeys.CompanyEmail, CompanyEmailBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyPhone, CompanyPhoneBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyWebsite, CompanyWebsiteBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyIban, CompanyIbanBox.Text.Trim());
        _repo.SetSetting(SettingKeys.CompanyBic, CompanyBicBox.Text.Trim());
        var days = int.TryParse(CompanyPaymentDaysBox.Text.Trim(), out var pd) && pd >= 0 ? pd : 30;
        _repo.SetSetting(SettingKeys.CompanyPaymentDays, days.ToString());
        var country = CompanyCountryBox.Text.Trim();
        _repo.SetSetting(SettingKeys.CompanyCountry,
            string.IsNullOrWhiteSpace(country) ? "FR" : country.ToUpperInvariant());
        _repo.SetSetting(SettingKeys.CompanyLogo, _logoPath);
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
