using System.Collections.ObjectModel;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using Microsoft.Win32;
using TimeTracker.Data;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

public partial class MainWindow : Window
{
    private readonly Repository _repo = new();
    private readonly ObservableCollection<Project> _projects = new();
    private readonly AutoTracker _auto = new();
    private readonly DispatcherTimer _uiTimer = new() { Interval = TimeSpan.FromSeconds(1) };

    // Vue des projets selon la période du récap (peut différer de la liste, qui est lifetime).
    private List<Project> _recapProjects = new();

    // Session active unique (manuelle OU auto) pour éviter tout double comptage.
    private int? _activeSessionId;
    private Project? _activeProject;
    private DateTime _activeStartUtc;
    private bool _activeIsManual;
    private int? _activeTaskId;
    private string? _activeTaskName;

    // Système
    private TrayService? _tray;
    private HotkeyService? _hotkey;
    private bool _reallyClose;

    public MainWindow()
    {
        InitializeComponent();

        // Thème sauvegardé.
        if (_repo.GetSetting(SettingKeys.Theme) == "light")
            ThemeManager.Apply(ThemeManager.Theme.Light);

        _repo.CloseDanglingSessions(); // referme les sessions laissées ouvertes (crash / fermeture)
        ProjectsList.ItemsSource = _projects;

        _auto.StatusChanged += OnAutoStatus;
        _uiTimer.Tick += (_, _) => Tick();
        _uiTimer.Start();

        // Au repos, le panneau « En cours » reflète la tâche choisie dans le menu.
        ActiveTaskBox.SelectionChanged += (_, _) => { if (_activeSessionId is null) Tick(); };

        ReloadProjects();
        UpdateManualButton();
        UpdateButtonsState();
        PopulateTasks();

        SourceInitialized += (_, _) =>
        {
            TitleBar.Apply(this);
            InitHotkey();
            InitTray();
        };
        StateChanged += MainWindow_StateChanged;
        Closing += MainWindow_Closing;
        Loaded += (_, _) => RestoreWindowSize();
    }

    /// <summary>
    /// Restaure la taille/position enregistrées lors de la dernière fermeture
    /// (bornées à la zone de travail). En l'absence de valeurs, dimensionne la
    /// fenêtre pour tout afficher sans ascenseur (FitToWorkArea).
    /// </summary>
    private void RestoreWindowSize()
    {
        var wa = SystemParameters.WorkArea;   // en unités WPF (DIP), barre des tâches déduite
        MaxHeight = wa.Height;
        MaxWidth = wa.Width;

        if (TryGetDouble(SettingKeys.WindowWidth, out var w) &&
            TryGetDouble(SettingKeys.WindowHeight, out var h) &&
            w > 0 && h > 0)
        {
            Width = Math.Min(w, wa.Width);
            Height = Math.Min(h, wa.Height);

            // Position : restaurée si valide, sinon recentrée. On garde la fenêtre
            // entièrement dans la zone de travail.
            double left = TryGetDouble(SettingKeys.WindowLeft, out var l) ? l : wa.Left + (wa.Width - Width) / 2;
            double top = TryGetDouble(SettingKeys.WindowTop, out var t) ? t : wa.Top + (wa.Height - Height) / 2;
            Left = Math.Max(wa.Left, Math.Min(left, wa.Left + wa.Width - Width));
            Top = Math.Max(wa.Top, Math.Min(top, wa.Top + wa.Height - Height));
            return;
        }

        FitToWorkArea();
    }

    /// <summary>
    /// Ouvre la fenêtre assez grande pour afficher tout le contenu sans ascenseur,
    /// en la bornant à la zone de travail de l'écran (barre des tâches exclue) puis en la recentrant.
    /// Tient compte de la mise à l'échelle de Windows (DPI).
    /// </summary>
    private void FitToWorkArea()
    {
        var wa = SystemParameters.WorkArea;   // en unités WPF (DIP), barre des tâches déduite
        // On laisse une marge pour que la fenêtre reste clairement « fenêtrée »
        // (non maximisée) et entièrement visible dans la zone de travail.
        const double margin = 48;
        MaxHeight = wa.Height;
        MaxWidth = wa.Width;
        Height = Math.Min(1080, wa.Height - margin);
        Width = Math.Min(1060, wa.Width - margin);
        Left = wa.Left + (wa.Width - Width) / 2;
        Top = wa.Top + (wa.Height - Height) / 2;
    }

    private bool TryGetDouble(string key, out double value)
    {
        value = 0;
        var s = _repo.GetSetting(key);
        return !string.IsNullOrEmpty(s) &&
               double.TryParse(s, System.Globalization.NumberStyles.Any,
                               System.Globalization.CultureInfo.InvariantCulture, out value);
    }

    /// <summary>Mémorise la taille/position actuelles (fenêtre en mode normal).</summary>
    private void SaveWindowSize()
    {
        // En mode agrandi/réduit, on conserve les dernières dimensions « normales »
        // via RestoreBounds plutôt que la taille plein écran.
        var r = WindowState == WindowState.Normal
            ? new Rect(Left, Top, Width, Height)
            : RestoreBounds;
        if (r.Width <= 0 || r.Height <= 0) return;
        var inv = System.Globalization.CultureInfo.InvariantCulture;
        _repo.SetSetting(SettingKeys.WindowWidth, r.Width.ToString(inv));
        _repo.SetSetting(SettingKeys.WindowHeight, r.Height.ToString(inv));
        _repo.SetSetting(SettingKeys.WindowLeft, r.Left.ToString(inv));
        _repo.SetSetting(SettingKeys.WindowTop, r.Top.ToString(inv));
    }

    private Project? Selected => ProjectsList.SelectedItem as Project;

    // ---------------- Chargement / récap ----------------

    private void ReloadProjects()
    {
        var selectedId = (_activeProject?.Id) ?? Selected?.Id;
        _projects.Clear();
        foreach (var p in _repo.GetProjects())
            _projects.Add(p);

        if (_activeProject is not null)
            _activeProject = _projects.FirstOrDefault(p => p.Id == _activeProject.Id);

        if (selectedId is not null)
        {
            var toSelect = _projects.FirstOrDefault(p => p.Id == selectedId);
            if (toSelect is not null) ProjectsList.SelectedItem = toSelect;
        }

        EmptyHint.Visibility = _projects.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        RefreshRecapData();
        UpdateButtonsState();
    }

    // Récupère les totaux selon la période courante (ou lifetime si « Tout »).
    private void RefreshRecapData()
    {
        var (from, to) = CurrentPeriod();
        _recapProjects = (from is null && to is null)
            ? _projects.ToList()
            : _repo.GetProjects(from, to);
        UpdateRecapPanel();
    }

    private void UpdateRecapPanel()
    {
        var life = Selected;
        if (life is null)
        {
            RecapProjectName.Text = "— Sélectionne un projet —";
            ProjRate.Text = "";
            ProjHours.Text = "—";
            ProjBilled.Text = "—";
            ProjAmount.Text = "—";
            BudgetPanel.Visibility = Visibility.Collapsed;
            BillingPanel.Visibility = Visibility.Collapsed;
            BtnExportProject.IsEnabled = false;
            BtnExportProjectSessions.IsEnabled = false;
            BtnHistory.IsEnabled = false;
            BtnInvoice.IsEnabled = false;
            BtnInvoices.Content = "Factures émises…";
            return;
        }

        var fr = CultureInfo.GetCultureInfo("fr-FR");
        // Totaux de la période pour ce projet (ou lifetime).
        var rp = _recapProjects.FirstOrDefault(x => x.Id == life.Id) ?? life;

        RecapProjectName.Text = life.Name;
        ProjRate.Text = life.HourlyRate > 0 ? $"Taux : {life.HourlyRate.ToString("0.##", fr)} €/h" : "Taux non défini";
        ProjHours.Text = rp.Hours.ToString("0.00", fr) + " h";
        ProjBilled.Text = rp.BilledHours.ToString("0.00", fr) + " h";
        ProjAmount.Text = rp.Amount.ToString("0.00", fr) + " €";

        // Budget : toujours sur le temps total (lifetime), pas la période.
        // Deux jauges indépendantes : budget d'heures et budget financier.
        bool hasHours = life.BudgetHours is > 0;
        bool hasAmount = life.BudgetAmount is > 0;
        BudgetPanel.Visibility = (hasHours || hasAmount) ? Visibility.Visible : Visibility.Collapsed;

        // Jauge heures
        BudgetHoursPanel.Visibility = hasHours ? Visibility.Visible : Visibility.Collapsed;
        if (hasHours)
        {
            double ratio = life.BudgetRatio ?? 0;
            BudgetBar.Value = Math.Min(100, ratio * 100);
            bool over = life.Hours > life.BudgetHours!.Value;
            bool near = !over && ratio >= 0.8;
            var key = over ? "Danger" : near ? "Warn" : "Accent";
            BudgetBar.Foreground = (System.Windows.Media.Brush)FindResource(key);
            BudgetText.Text = $"Budget horaire : {life.Hours.ToString("0.0", fr)} / {life.BudgetHours!.Value.ToString("0.##", fr)} h";
            var note = over ? "  ⚠ dépassé" : near ? "  ⚠ proche" : "";
            BudgetPct.Text = (ratio * 100).ToString("0", fr) + " %" + note;
        }

        // Jauge financière
        BudgetAmountPanel.Visibility = hasAmount ? Visibility.Visible : Visibility.Collapsed;
        if (hasAmount)
        {
            double ratio = life.AmountBudgetRatio ?? 0;
            BudgetAmountBar.Value = Math.Min(100, ratio * 100);
            bool over = life.Amount > life.BudgetAmount!.Value;
            bool near = !over && ratio >= 0.8;
            var key = over ? "Danger" : near ? "Warn" : "Accent";
            BudgetAmountBar.Foreground = (System.Windows.Media.Brush)FindResource(key);
            BudgetAmountText.Text = $"Budget financier : {life.Amount.ToString("0.##", fr)} / {life.BudgetAmount!.Value.ToString("0.##", fr)} €";
            var note = over ? "  ⚠ dépassé" : near ? "  ⚠ proche" : "";
            BudgetAmountPct.Text = (ratio * 100).ToString("0", fr) + " %" + note;
        }

        // Facturation : temps déjà facturé (session sur une facture émise) vs temps à facturer,
        // pour ce projet sur la période affichée (temps réel, sessions terminées).
        var (billFrom, billTo) = CurrentPeriod();
        double billedSec = 0, toBillSec = 0;
        var nowUtc = DateTime.UtcNow;
        foreach (var s in _repo.GetSessions(life.Id, billFrom, billTo))
        {
            if (s.IsRunning) continue;
            var secs = s.DurationSeconds(nowUtc);
            if (s.InvoiceId is null) toBillSec += secs;
            else billedSec += secs;
        }
        double billTotalSec = billedSec + toBillSec;
        if (billTotalSec > 0)
        {
            BillingPanel.Visibility = Visibility.Visible;
            BilledCol.Width = new System.Windows.GridLength(billedSec, System.Windows.GridUnitType.Star);
            ToBillCol.Width = new System.Windows.GridLength(toBillSec, System.Windows.GridUnitType.Star);
            double pct = billedSec / billTotalSec * 100.0;
            BillingPct.Text = pct.ToString("0", fr) + " % facturé";
            BilledLegend.Text = "Déjà facturé : " + (billedSec / 3600.0).ToString("0.00", fr) + " h";
            ToBillLegend.Text = "À facturer : " + (toBillSec / 3600.0).ToString("0.00", fr) + " h";
        }
        else
        {
            BillingPanel.Visibility = Visibility.Collapsed;
        }

        BtnExportProject.IsEnabled = true;
        BtnExportProjectSessions.IsEnabled = true;
        BtnHistory.IsEnabled = true;
        BtnInvoice.IsEnabled = true;

        // Compteur de factures émises pour ce projet.
        int invoiceCount = _repo.GetInvoices(life.Id).Count;
        BtnInvoices.Content = invoiceCount > 0
            ? $"Factures émises… ({invoiceCount})"
            : "Factures émises…";
    }

    private void UpdateButtonsState()
    {
        bool hasSel = Selected is not null;
        BtnEdit.IsEnabled = hasSel;
        BtnDelete.IsEnabled = hasSel;
        BtnTasks.IsEnabled = hasSel;
    }

    // ---------------- Période ----------------

    // Retourne la plage [from, to) en UTC, ou (null, null) pour « Tout ».
    private (DateTime? from, DateTime? to) CurrentPeriod()
    {
        var tag = (PeriodBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "all";
        var now = DateTime.Now;
        switch (tag)
        {
            case "month":
                var m0 = new DateTime(now.Year, now.Month, 1, 0, 0, 0, DateTimeKind.Local);
                return (m0.ToUniversalTime(), m0.AddMonths(1).ToUniversalTime());
            case "week":
                int diff = ((int)now.DayOfWeek + 6) % 7; // lundi = 0
                var w0 = now.Date.AddDays(-diff);
                var w0l = DateTime.SpecifyKind(w0, DateTimeKind.Local);
                return (w0l.ToUniversalTime(), w0l.AddDays(7).ToUniversalTime());
            case "custom":
                DateTime? cf = DateFrom.SelectedDate is DateTime f
                    ? DateTime.SpecifyKind(f.Date, DateTimeKind.Local).ToUniversalTime() : null;
                DateTime? ct = DateTo.SelectedDate is DateTime t
                    ? DateTime.SpecifyKind(t.Date, DateTimeKind.Local).AddDays(1).ToUniversalTime() : null;
                return (cf, ct);
            default:
                return (null, null);
        }
    }

    private void PeriodBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (CustomDates is null) return; // pendant l'init XAML
        var tag = (PeriodBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "all";
        CustomDates.Visibility = tag == "custom" ? Visibility.Visible : Visibility.Collapsed;
        RefreshRecapData();
    }

    private void CustomDate_Changed(object sender, SelectionChangedEventArgs e) => RefreshRecapData();

    // ---------------- Tick UI ----------------

    private void Tick()
    {
        if (_activeSessionId is not null && _activeProject is not null)
        {
            var elapsed = DateTime.UtcNow - _activeStartUtc;
            if (elapsed < TimeSpan.Zero) elapsed = TimeSpan.Zero;
            BigTimer.Text = $"{(int)elapsed.TotalHours:00}:{elapsed.Minutes:00}:{elapsed.Seconds:00}";
            var mode = _activeIsManual ? "manuel" : "auto";
            ActiveLabel.Text = string.IsNullOrWhiteSpace(_activeTaskName)
                ? $"{_activeProject.Name}  ({mode})"
                : $"{_activeProject.Name} › {_activeTaskName}  ({mode})";
        }
        else
        {
            BigTimer.Text = "00:00:00";
            var sel = Selected;
            if (sel is null)
            {
                ActiveLabel.Text = "— Aucun suivi —";
            }
            else
            {
                var taskName = (ActiveTaskBox.SelectedItem as ProjectTask) is { Id: > 0 } t ? t.Name : null;
                ActiveLabel.Text = string.IsNullOrWhiteSpace(taskName)
                    ? sel.Name
                    : $"{sel.Name} › {taskName}";
            }
        }
    }

    // ---------------- Gestion de la session active ----------------

    private void StartSession(Project p, bool manual, int? taskId = null)
    {
        _activeSessionId = _repo.StartSession(p.Id, manual ? SessionSource.Manual : SessionSource.Auto, taskId);
        _activeProject = p;
        _activeStartUtc = DateTime.UtcNow;
        _activeIsManual = manual;
        _activeTaskId = taskId;
        _activeTaskName = taskId is int tid
            ? _repo.GetTasks(p.Id).FirstOrDefault(t => t.Id == tid)?.Name
            : null;
        ReloadProjects();
        UpdateManualButton();
        Tick();
    }

    private void StopActive(bool reload = true)
    {
        if (_activeSessionId is not null)
            _repo.StopSession(_activeSessionId.Value);
        _activeSessionId = null;
        _activeProject = null;
        _activeIsManual = false;
        _activeTaskId = null;
        _activeTaskName = null;
        if (reload)
        {
            ReloadProjects();
            UpdateManualButton();
            Tick();
        }
    }

    private void UpdateManualButton()
    {
        BtnManual.Content = (_activeSessionId is not null && _activeIsManual) ? "Arrêter" : "Démarrer";
    }

    // ---------------- Boutons manuels ----------------

    private void BtnManual_Click(object sender, RoutedEventArgs e) => ToggleManual();

    private void ToggleManual()
    {
        if (_activeSessionId is not null && _activeIsManual)
        {
            StopActive();
            return;
        }

        var p = Selected;
        if (p is null)
        {
            Info("Sélectionne d'abord un projet dans la liste.");
            return;
        }

        var taskId = SelectedTaskId();   // à capturer AVANT StopActive (qui recharge la liste et remet la tâche à « Aucune »)
        StopActive();                    // le manuel prend la priorité
        StartSession(p, manual: true, taskId: taskId);
    }

    // Appelé par le raccourci clavier global.
    public void ToggleFromHotkey()
    {
        // S'il y a une session (quelle qu'elle soit), on l'arrête ; sinon on démarre sur le projet sélectionné.
        if (_activeSessionId is not null) { StopActive(); return; }
        if (Selected is not null) StartSession(Selected, manual: true, taskId: SelectedTaskId());
        ShowFromTray();
    }

    private int? SelectedTaskId() =>
        (ActiveTaskBox.SelectedItem as ProjectTask) is { Id: > 0 } t ? t.Id : null;

    private void ProjectsList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        UpdateButtonsState();
        UpdateRecapPanel();
        PopulateTasks();
        Tick();   // reflète tout de suite le projet choisi dans « En cours »
    }

    private void PopulateTasks()
    {
        var list = new List<ProjectTask> { new() { Id = 0, Name = "— Aucune —" } };
        if (Selected is not null) list.AddRange(_repo.GetTasks(Selected.Id).Where(t => !t.Done));
        ActiveTaskBox.ItemsSource = list;

        // Si un chrono tourne sur ce projet, on garde sa tâche affichée ; sinon « — Aucune — ».
        int wantId = (_activeProject is not null && Selected?.Id == _activeProject.Id && _activeTaskId is int tid) ? tid : 0;
        ActiveTaskBox.SelectedItem = list.FirstOrDefault(t => t.Id == wantId) ?? list[0];
    }

    // ---------------- CRUD projets ----------------

    private void BtnAdd_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new ProjectDialog { Owner = this };
        if (dlg.ShowDialog() == true)
        {
            var id = _repo.AddProject(new Project
            {
                Name = dlg.ProjectName,
                HourlyRate = dlg.Rate,
                AutoProcesses = dlg.AutoProcesses,
                AutoTitle = dlg.AutoTitle,
                BudgetHours = dlg.BudgetHours,
                BudgetAmount = dlg.BudgetAmount,
                RoundingMinutes = dlg.RoundingMinutes,
                ClientName = dlg.ClientName,
                ClientAddress = dlg.ClientAddress,
                ClientSiret = dlg.ClientSiret,
                ClientVat = dlg.ClientVat,
                ClientEmail = dlg.ClientEmail,
                OrderRef = dlg.OrderRef,
                QuoteRef = dlg.QuoteRef
            });
            ReloadProjects();
            var created = _projects.FirstOrDefault(p => p.Id == id);
            if (created is not null) ProjectsList.SelectedItem = created;
        }
    }

    private void BtnEdit_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) return;
        var dlg = new ProjectDialog(p) { Owner = this };
        if (dlg.ShowDialog() == true)
        {
            p.Name = dlg.ProjectName;
            p.HourlyRate = dlg.Rate;
            p.AutoProcesses = dlg.AutoProcesses;
            p.AutoTitle = dlg.AutoTitle;
            p.BudgetHours = dlg.BudgetHours;
            p.BudgetAmount = dlg.BudgetAmount;
            p.RoundingMinutes = dlg.RoundingMinutes;
            p.ClientName = dlg.ClientName;
            p.ClientAddress = dlg.ClientAddress;
            p.ClientSiret = dlg.ClientSiret;
            p.ClientVat = dlg.ClientVat;
            p.ClientEmail = dlg.ClientEmail;
            p.OrderRef = dlg.OrderRef;
            p.QuoteRef = dlg.QuoteRef;
            _repo.UpdateProject(p);
            ReloadProjects();
        }
    }

    private void BtnDelete_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) return;
        var r = MessageBox.Show(
            $"Supprimer « {p.Name} » et toutes ses sessions ?\nCette action est irréversible.",
            "Supprimer le projet", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (r != MessageBoxResult.Yes) return;

        if (_activeProject?.Id == p.Id) StopActive(reload: false);
        _repo.DeleteProject(p.Id);
        ReloadProjects();
    }

    private void BtnTasks_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) { Info("Sélectionne d'abord un projet."); return; }
        var dlg = new TasksDialog(_repo, p) { Owner = this };
        dlg.ShowDialog();
        ReloadProjects();   // les totaux par tâche / projet peuvent avoir changé
        PopulateTasks();
    }

    // ---------------- Suivi automatique ----------------

    private void AutoToggle_Changed(object sender, RoutedEventArgs e)
    {
        _auto.Enabled = AutoToggle.IsChecked == true;
        if (!_auto.Enabled)
        {
            if (_activeSessionId is not null && !_activeIsManual) StopActive();
            AutoFg.Text = "Fenêtre active : —";
            AutoIdle.Text = "Inactivité : 0 s";
        }
    }

    private void IdleBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        if (int.TryParse(IdleBox.Text, out var min) && min >= 0)
            _auto.IdleThresholdSeconds = min * 60;
    }

    private void OnAutoStatus(AutoStatus st)
    {
        AutoFg.Text = "Fenêtre active : " + (st.ForegroundExe ?? "—");
        AutoIdle.Text = $"Inactivité : {st.IdleSeconds:0} s" + (st.IsIdle ? "  (en pause)" : "");

        if (_activeSessionId is not null && _activeIsManual) return;

        Project? target = null;
        if (!st.IsIdle && !string.IsNullOrEmpty(st.ForegroundExe))
            target = _projects.FirstOrDefault(p => p.MatchesAuto(st.ForegroundExe, st.ForegroundTitle));

        if (target is null)
        {
            if (_activeSessionId is not null && !_activeIsManual) StopActive();
            return;
        }

        if (_activeProject?.Id != target.Id)
        {
            if (_activeSessionId is not null && !_activeIsManual) StopActive();
            StartSession(target, manual: false);
        }
    }

    // ---------------- Export CSV ----------------

    private void BtnExportProject_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) { Info("Sélectionne d'abord un projet."); return; }
        var rp = _recapProjects.FirstOrDefault(x => x.Id == p.Id) ?? p;
        var dlg = new SaveFileDialog { Filter = "CSV (*.csv)|*.csv", FileName = $"recap_{Slug(p.Name)}_{DateTime.Now:yyyy-MM-dd}.csv" };
        if (dlg.ShowDialog() == true)
        {
            CsvExport.WriteSummary(dlg.FileName, new[] { rp });
            Info($"Récap du projet « {p.Name} » exporté :\n{dlg.FileName}");
        }
    }

    private void BtnExportProjectSessions_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) { Info("Sélectionne d'abord un projet."); return; }
        var (from, to) = CurrentPeriod();
        var dlg = new SaveFileDialog { Filter = "CSV (*.csv)|*.csv", FileName = $"sessions_{Slug(p.Name)}_{DateTime.Now:yyyy-MM-dd}.csv" };
        if (dlg.ShowDialog() == true)
        {
            var byId = new Dictionary<int, Project> { { p.Id, p } };
            CsvExport.WriteSessions(dlg.FileName, byId, _repo.GetSessions(p.Id, from, to));
            Info($"Sessions du projet « {p.Name} » exportées :\n{dlg.FileName}");
        }
    }

    // ---------------- Tableau de bord ----------------

    private void BtnDashboard_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new DashboardDialog(_repo) { Owner = this };
        dlg.ShowDialog();
    }

    // ---------------- Historique ----------------

    private void BtnHistory_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) { Info("Sélectionne d'abord un projet."); return; }
        if (_activeProject?.Id == p.Id)
        {
            Info("Arrête d'abord le suivi en cours sur ce projet pour modifier son historique.");
            return;
        }
        var dlg = new HistoryDialog(_repo, p) { Owner = this };
        dlg.ShowDialog();
        ReloadProjects();
    }

    // ---------------- Facture PDF ----------------

    private void BtnInvoice_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) { Info("Sélectionne d'abord un projet."); return; }
        var rp = _recapProjects.FirstOrDefault(x => x.Id == p.Id) ?? p;

        var (from, to) = CurrentPeriod();
        var lines = BuildInvoiceLines(rp, from, to);
        if (lines.Count == 0)
        {
            Info("Aucune heure à facturer sur cette période (temps déjà facturé, " +
                 "sessions encore en cours ou période vide).");
            return;
        }

        var issuer = new InvoiceService.Issuer(
            Name: _repo.GetSetting(SettingKeys.Company),
            Address: _repo.GetSetting(SettingKeys.CompanyAddress),
            Siret: _repo.GetSetting(SettingKeys.CompanySiret),
            Vat: _repo.GetSetting(SettingKeys.CompanyVat),
            Email: _repo.GetSetting(SettingKeys.CompanyEmail),
            Phone: _repo.GetSetting(SettingKeys.CompanyPhone),
            Iban: _repo.GetSetting(SettingKeys.CompanyIban),
            Bic: _repo.GetSetting(SettingKeys.CompanyBic),
            LogoPath: _repo.GetSetting(SettingKeys.CompanyLogo),
            Country: _repo.GetSetting(SettingKeys.CompanyCountry),
            PaymentDays: int.TryParse(_repo.GetSetting(SettingKeys.CompanyPaymentDays), out var pd) && pd >= 0 ? pd : 30,
            Tagline: _repo.GetSetting(SettingKeys.CompanyTagline),
            Website: _repo.GetSetting(SettingKeys.CompanyWebsite),
            LegalForm: _repo.GetSetting(SettingKeys.CompanyLegalForm),
            Capital: _repo.GetSetting(SettingKeys.CompanyCapital),
            Rcs: _repo.GetSetting(SettingKeys.CompanyRcs),
            Insurance: _repo.GetSetting(SettingKeys.CompanyInsurance),
            VatRate: ParseVatRate(_repo.GetSetting(SettingKeys.CompanyVatRate)));

        // Période de réalisation à proposer dans le dialogue :
        // « Toute la période » (from/to nuls) → de la 1re session (création) à aujourd'hui ;
        // sinon la plage sélectionnée. Les dates restent modifiables dans l'aperçu.
        DateTime? realFrom = from, realTo = to;
        if (from is null && to is null)
        {
            realTo = DateTime.UtcNow;
            realFrom = _repo.GetProjectFirstSessionStartUtc(rp.Id) ?? realTo;
        }

        var data = new InvoiceService.Data(rp, PeriodLabel(), from, to, rp.RoundingMinutes, lines)
            with { RealizedFromUtc = realFrom, RealizedToUtc = realTo };
        var fileName = $"facture_{Slug(p.Name)}_{DateTime.Now:yyyy-MM-dd}.pdf";

        var preview = new InvoicePreviewDialog(_repo, data, issuer, fileName) { Owner = this };
        if (preview.ShowDialog() == true)
            ReloadProjects();   // du temps vient peut-être d'être marqué facturé
    }

    /// <summary>Taux de TVA par défaut (réglage, en %), virgule ou point. Non renseigné
    /// ou illisible ⇒ 0 % (franchise en base de TVA) ; mettre 20 pour le taux normal.</summary>
    internal static decimal ParseVatRate(string? raw)
    {
        var s = (raw ?? "").Trim().Replace(',', '.');
        if (s.Length == 0) return 0m;
        return decimal.TryParse(s, System.Globalization.NumberStyles.Number,
                   System.Globalization.CultureInfo.InvariantCulture, out var r) && r >= 0m ? r : 0m;
    }

    private void BtnInvoices_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) { Info("Sélectionne d'abord un projet."); return; }
        var dlg = new InvoiceHistoryDialog(_repo, p) { Owner = this };
        dlg.ShowDialog();
        ReloadProjects();   // une annulation a pu re-libérer du temps
    }

    // Construit une ligne par sous-tâche (+ une ligne pour le temps sans sous-tâche) sur la période.
    // Seul le temps NON ENCORE FACTURÉ et les sessions TERMINÉES sont pris en compte.
    private List<InvoiceService.Line> BuildInvoiceLines(Project p, DateTime? from, DateTime? to)
    {
        var sessions = _repo.GetSessions(p.Id, from, to, uninvoicedOnly: true)
                            .Where(s => !s.IsRunning);
        var taskNames = _repo.GetTasks(p.Id).ToDictionary(t => t.Id, t => t.Name);
        var vatRate = ParseVatRate(_repo.GetSetting(SettingKeys.CompanyVatRate));

        // Secondes cumulées par sous-tâche (clé 0 = sans sous-tâche).
        var byTask = new Dictionary<int, long>();
        foreach (var s in sessions)
        {
            var key = s.TaskId ?? 0;
            byTask.TryGetValue(key, out var secs);
            byTask[key] = secs + s.DurationSeconds(DateTime.UtcNow);
        }

        var lines = new List<InvoiceService.Line>();
        // Les sous-tâches d'abord (triées par nom), le temps sans sous-tâche en dernier.
        foreach (var kv in byTask
                     .Where(kv => kv.Key != 0)
                     .OrderBy(kv => taskNames.TryGetValue(kv.Key, out var n) ? n : "", StringComparer.CurrentCultureIgnoreCase))
        {
            var name = taskNames.TryGetValue(kv.Key, out var n) ? n : "(sous-tâche supprimée)";
            lines.Add(MakeLine($"{p.Name} › {name}", kv.Value, p, vatRate));
        }
        if (byTask.TryGetValue(0, out var noTaskSecs) && noTaskSecs > 0)
        {
            // S'il n'y a QUE du temps sans sous-tâche, on nomme simplement le projet.
            var desc = lines.Count == 0 ? p.Name : $"{p.Name} — sans sous-tâche";
            lines.Add(MakeLine(desc, noTaskSecs, p, vatRate));
        }

        return lines;
    }

    private static InvoiceService.Line MakeLine(string desc, long seconds, Project p, decimal vatRate)
    {
        double real = seconds / 3600.0;
        double billed = RoundHours(seconds, p.RoundingMinutes);
        return new InvoiceService.Line(desc, real, billed, p.HourlyRate, VatRate: vatRate);
    }

    // Même règle d'arrondi (au supérieur) que Project.BilledHours, appliquée par ligne.
    private static double RoundHours(long seconds, int roundingMinutes)
    {
        if (roundingMinutes <= 0) return seconds / 3600.0;
        double block = roundingMinutes * 60.0;
        double units = Math.Ceiling(seconds / block);
        return units * (roundingMinutes / 60.0);
    }

    private string PeriodLabel()
    {
        var tag = (PeriodBox.SelectedItem as ComboBoxItem)?.Tag as string ?? "all";
        var fr = CultureInfo.GetCultureInfo("fr-FR");
        return tag switch
        {
            "month" => "Mois en cours",
            "week" => "Semaine en cours",
            "custom" => $"Du {DateFrom.SelectedDate?.ToString("dd/MM/yyyy", fr) ?? "…"} au {DateTo.SelectedDate?.ToString("dd/MM/yyyy", fr) ?? "…"}",
            _ => "Toute la période"
        };
    }

    // ---------------- Thème / réglages ----------------

    private void BtnTheme_Click(object sender, RoutedEventArgs e)
    {
        ThemeManager.Toggle();
        _repo.SetSetting(SettingKeys.Theme, ThemeManager.Current == ThemeManager.Theme.Light ? "light" : "dark");
        // Rafraîchit la couleur de la barre de budget (ressource).
        UpdateRecapPanel();
    }

    private void BtnSettings_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new SettingsDialog(_repo) { Owner = this };
        dlg.ShowDialog();

        if (dlg.DatabaseRestored)
        {
            StopActive(reload: false);
            ReloadProjects();
            PopulateTasks();
            Info("Base restaurée.");
        }
        // Re-applique le raccourci (il a pu changer) et l'état du tray.
        InitHotkey();
        _tray?.SetEnabled(_repo.GetSetting(SettingKeys.Tray) == "1");
    }

    // ---------------- Tray / raccourci / fenêtre ----------------

    private void InitTray()
    {
        _tray ??= new TrayService(this);
        _tray.ShowRequested = ShowFromTray;
        _tray.QuitRequested = () => { _reallyClose = true; Close(); };
        _tray.ToggleRequested = ToggleFromHotkey;
        _tray.SetEnabled(_repo.GetSetting(SettingKeys.Tray) == "1");
    }

    private void InitHotkey()
    {
        _hotkey ??= new HotkeyService(this);
        var combo = _repo.GetSetting(SettingKeys.Hotkey);
        _hotkey.Register(combo, ToggleFromHotkey);
    }

    private void ShowFromTray()
    {
        Show();
        WindowState = WindowState.Normal;
        Activate();
    }

    private void MainWindow_StateChanged(object? sender, EventArgs e)
    {
        if (WindowState == WindowState.Minimized && _repo.GetSetting(SettingKeys.Tray) == "1")
            Hide();
    }

    private void MainWindow_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        // Fermer = réduire dans la zone de notification, si activé.
        if (!_reallyClose && _repo.GetSetting(SettingKeys.Tray) == "1")
        {
            e.Cancel = true;
            Hide();
            return;
        }
        SaveWindowSize();
        StopActive(reload: false);
        _hotkey?.Dispose();
        _tray?.Dispose();
    }

    // ---------------- Utilitaires ----------------

    private static string Slug(string name)
    {
        var chars = name.Select(c => Array.IndexOf(System.IO.Path.GetInvalidFileNameChars(), c) >= 0 || c == ' ' ? '_' : c);
        var s = new string(chars.ToArray()).Trim('_');
        return string.IsNullOrEmpty(s) ? "projet" : s;
    }

    private void Info(string msg) =>
        MessageBox.Show(msg, "Suivi du temps", MessageBoxButton.OK, MessageBoxImage.Information);
}
