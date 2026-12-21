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
    private bool _restartAfterClose; // relancer après fermeture (changement du dossier des données)

    public MainWindow()
    {
        InitializeComponent();

        // Thème sauvegardé.
        if (_repo.GetSetting(SettingKeys.Theme) == "light")
            ThemeManager.Apply(ThemeManager.Theme.Light);
        // Le thème peut aussi changer depuis le Gestionnaire de facturation : la barre de budget suit.
        ThemeManager.Changed += _ => UpdateRecapPanel();

        _repo.CloseDanglingSessions(); // referme les sessions laissées ouvertes (crash / fermeture)

        // Copie quotidienne de la base (temps + facturation) dans Documents\DG-Dev Gestion\Sauvegardes.
        BackupService.LoadFolders(_repo);
        _ = Task.Run(() => BackupService.DailyBackup(_repo));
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
    /// Démarrage sans afficher la fenêtre : crée sa poignée Windows (ce qui lance SourceInitialized :
    /// raccourci clavier, icône de notification), puis rattache les projets existants aux clients
    /// du Gestionnaire de facturation (migration, une seule fois).
    /// </summary>
    public void StartInBackground()
    {
        new System.Windows.Interop.WindowInteropHelper(this).EnsureHandle();
        try
        {
            var (linked, created) = BillingClients.MigrateProjects(_repo);
            if (linked > 0) ReloadProjects();
            if (created > 0)
                MessageDialog.Show(
                    $"Projets rattachés aux clients de la facturation : {linked}.\n" +
                    $"{created} fiche(s) client créée(s) dans le Gestionnaire de facturation à partir des projets. " +
                    "Vérifiez-les dans l'onglet Clients (type de client, contact…).",
                    "DG-Dev Gestion", MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageDialog.Show("Rattachement des projets aux clients impossible :\n" + ex.Message +
                "\n\nVos projets sont intacts ; vous pourrez choisir leur client à la main.",
                "DG-Dev Gestion", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    /// <summary>Affiche le Suivi du temps (bouton du Gestionnaire, icône de notification).</summary>
    public void ShowTimeTracker()
    {
        if (!IsVisible) Show();
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Activate();
        UpdateTray();
    }

    /// <summary>
    /// Fermer le Gestionnaire quitte l'application : si un chrono tourne (et que ce n'est pas déjà
    /// une sortie demandée), on prévient qu'il sera arrêté et enregistré.
    /// </summary>
    private bool ConfirmQuitWithTimer()
    {
        if (_reallyClose || _activeSessionId is null) return true;
        var r = MessageDialog.Show(
            "Quitter DG-Dev Gestion ?\n" +
            $"Un chrono est en cours : « {ActiveLabel.Text} » — {BigTimer.Text}.\n" +
            "Il sera arrêté et la session enregistrée.",
            "Gestionnaire de facturation", MessageBoxButton.YesNo, MessageBoxImage.Question,
            "Quitter", "Rester");
        return r == MessageBoxResult.Yes;
    }

    /// <summary>Quitte l'application : enregistre la session en cours, ferme le Gestionnaire, puis tout.</summary>
    public void QuitApplication()
    {
        _reallyClose = true;
        Dispatcher.BeginInvoke(Close);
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

        // Facturation : temps déjà repris sur une facture (émise ou en brouillon) vs temps à facturer,
        // pour ce projet sur la période affichée (temps réel, sessions terminées).
        var (billFrom, billTo) = CurrentPeriod();
        double billedSec = 0, toBillSec = 0;
        var nowUtc = DateTime.UtcNow;
        foreach (var s in _repo.GetSessions(life.Id, billFrom, billTo))
        {
            if (s.IsRunning) continue;
            var secs = s.DurationSeconds(nowUtc);
            if (s.BillingDoc is null) toBillSec += secs;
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
            if (!IsVisible) UpdateTrayText();   // infobulle de l'icône : temps écoulé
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
        PopulateTasks();
        UpdateManualButton();
        UpdateTray();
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
            PopulateTasks();
            UpdateManualButton();
            UpdateTray();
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

        var taskId = _tasksProjectId == p.Id ? SelectedTaskId() : null;   // à capturer AVANT StopActive (qui recharge la liste et remet la tâche à « Aucune »)
        StopActive();                    // le manuel prend la priorité
        StartSession(p, manual: true, taskId: taskId);
    }

    // Appelé par le raccourci clavier global.
    public void ToggleFromHotkey()
    {
        // S'il y a une session (quelle qu'elle soit), on l'arrête ; sinon on démarre sur le projet sélectionné.
        if (_activeSessionId is not null) { StopActive(); return; }
        if (Selected is not null) StartSession(Selected, manual: true, taskId: _tasksProjectId == Selected.Id ? SelectedTaskId() : null);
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

    /// <summary>Projet dont les sous-tâches sont dans le menu « Sous-tâche ».</summary>
    private int? _tasksProjectId;

    /// <summary>
    /// Remplit le menu « Sous-tâche ». Pendant un chrono, le panneau « En cours » reste figé :
    /// le menu montre la sous-tâche en cours (verrouillé), quel que soit le projet sélectionné.
    /// </summary>
    private void PopulateTasks()
    {
        var running = _activeSessionId is not null && _activeProject is not null;
        var project = running ? _activeProject : Selected;
        var list = new List<ProjectTask> { new() { Id = 0, Name = "— Aucune —" } };
        if (project is not null) list.AddRange(_repo.GetTasks(project.Id).Where(t => !t.Done));
        // Une sous-tâche terminée pendant le chrono reste affichée.
        if (running && _activeTaskId is int rid && list.All(t => t.Id != rid))
            list.Add(new ProjectTask { Id = rid, Name = _activeTaskName ?? "Sous-tâche" });
        _tasksProjectId = project?.Id;
        ActiveTaskBox.ItemsSource = list;

        int wantId = running && _activeTaskId is int tid ? tid : 0;
        ActiveTaskBox.SelectedItem = list.FirstOrDefault(t => t.Id == wantId) ?? list[0];
        ActiveTaskBox.IsEnabled = !running;
        ActiveTaskBox.ToolTip = running ? "Sous-tâche du chrono en cours (arrêtez-le pour en changer)" : null;
    }

    // ---------------- CRUD projets ----------------

    private void BtnAdd_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new ProjectDialog(BillingClients.List(_repo)) { Owner = this };
        if (dlg.ShowDialog() == true)
        {
            var np = new Project
            {
                Name = dlg.ProjectName,
                HourlyRate = dlg.Rate,
                AutoProcesses = dlg.AutoProcesses,
                AutoTitle = dlg.AutoTitle,
                BudgetHours = dlg.BudgetHours,
                BudgetAmount = dlg.BudgetAmount,
                RoundingMinutes = dlg.RoundingMinutes,
                OrderRef = dlg.OrderRef,
                QuoteRef = dlg.QuoteRef
            };
            BillingClients.Apply(np, dlg.Client);
            var id = _repo.AddProject(np);
            ReloadProjects();
            var created = _projects.FirstOrDefault(p => p.Id == id);
            if (created is not null) ProjectsList.SelectedItem = created;
        }
    }

    private void BtnEdit_Click(object sender, RoutedEventArgs e)
    {
        var p = Selected;
        if (p is null) return;
        var dlg = new ProjectDialog(p, BillingClients.List(_repo)) { Owner = this };
        if (dlg.ShowDialog() == true)
        {
            p.Name = dlg.ProjectName;
            p.HourlyRate = dlg.Rate;
            p.AutoProcesses = dlg.AutoProcesses;
            p.AutoTitle = dlg.AutoTitle;
            p.BudgetHours = dlg.BudgetHours;
            p.BudgetAmount = dlg.BudgetAmount;
            p.RoundingMinutes = dlg.RoundingMinutes;
            BillingClients.Apply(p, dlg.Client);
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
        var r = MessageDialog.Show(
            $"Supprimer « {p.Name} » et toutes ses sessions ?\nCette action est irréversible.",
            "Supprimer le projet", MessageBoxButton.YesNo, MessageBoxImage.Warning, "Supprimer", "Annuler");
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

    // ---------------- Facturation (devis, factures, avoirs) ----------------

    private BillingWindow? _billing;

    private void BtnBilling_Click(object sender, RoutedEventArgs e) => OpenBilling(null);

    /// <summary>Vrai une fois la fenêtre fermée pour de bon (l'application se termine).</summary>
    private bool _closed;

    /// <summary>« Facturer les heures » : ouvre la facturation sur l'import des heures du projet choisi.</summary>
    private void BtnInvoice_Click(object sender, RoutedEventArgs e)
    {
        if (Selected is { } p) OpenBilling(p.Id);
    }

    /// <summary>Ouvre (ou ramène devant) le Gestionnaire de facturation, fenêtre principale de l'application.</summary>
    public void OpenBilling(int? projectId)
    {
        if (_billing is null)
        {
            _billing = new BillingWindow(_repo);
            // Un client renommé dans la facturation l'est aussi sur les projets : on relit la liste.
            _billing.BillingSaved += () => Dispatcher.BeginInvoke(() => { ReloadProjects(); UpdateRecapPanel(); });
            _billing.TimeTrackerRequested += ShowTimeTracker;
            _billing.ConfirmClose = ConfirmQuitWithTimer;
            // Fermer le Gestionnaire = quitter l'application.
            _billing.Closed += (_, _) => { _billing = null; if (!_closed) QuitApplication(); };
            _billing.Show();
            System.Windows.Application.Current.MainWindow = _billing;
        }
        else
        {
            if (_billing.WindowState == WindowState.Minimized) _billing.WindowState = WindowState.Normal;
            _billing.Activate();
        }
        if (projectId is not null) _billing.BillProject(projectId.Value);
    }

    // ---------------- Thème / réglages ----------------

    private void BtnTheme_Click(object sender, RoutedEventArgs e)
    {
        ThemeManager.Toggle();
        _repo.SetSetting(SettingKeys.Theme, ThemeManager.Current == ThemeManager.Theme.Light ? "light" : "dark");
    }

    private void BtnSettings_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new SettingsDialog(_repo) { Owner = this };
        dlg.ShowDialog();

        if (dlg.RestartRequested)
        {
            // Le dossier des données change au démarrage : on ferme pour de bon puis on relance.
            _restartAfterClose = true;
            _reallyClose = true;
            Close();
            return;
        }

        if (dlg.DatabaseRestored)
        {
            StopActive(reload: false);
            ReloadProjects();
            PopulateTasks();
            Info("Base restaurée.");
        }
        // Re-applique le raccourci (il a pu changer) et l'état du tray.
        InitHotkey();
        UpdateTray();
    }

    // ---------------- Tray / raccourci / fenêtre ----------------

    private void InitTray()
    {
        _tray ??= new TrayService(this);
        _tray.ShowRequested = ShowFromTray;
        _tray.QuitRequested = QuitApplication;
        _tray.ToggleRequested = ToggleFromHotkey;
        UpdateTray();
    }

    /// <summary>
    /// Icône de notification : affichée si le réglage est activé, et dans tous les cas tant qu'un
    /// chrono tourne fenêtre cachée (sinon plus rien ne signale ni ne permet d'arrêter le chrono).
    /// </summary>
    private void UpdateTray()
    {
        if (_tray is null) return;
        var running = _activeSessionId is not null;
        _tray.SetEnabled(_repo.GetSetting(SettingKeys.Tray) == "1" || (running && !IsVisible));
        UpdateTrayText();
    }

    private void UpdateTrayText() =>
        _tray?.SetText(_activeSessionId is not null
            ? $"⏱ {BigTimer.Text} — {ActiveLabel.Text}"
            : "DG-Dev Gestion — aucun chrono");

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
        UpdateTray();
    }

    private void MainWindow_StateChanged(object? sender, EventArgs e)
    {
        if (WindowState == WindowState.Minimized && _repo.GetSetting(SettingKeys.Tray) == "1")
        {
            Hide();
            UpdateTray();
        }
    }

    private void MainWindow_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        // Fermer le Suivi du temps = le cacher : l'application continue dans le Gestionnaire de facturation.
        if (!_reallyClose)
        {
            e.Cancel = true;
            if (_activeSessionId is not null)
            {
                var what = ActiveLabel.Text;
                var r = MessageDialog.Show(
                    "Un chrono est en cours\n" +
                    $"« {what} » — {BigTimer.Text}.\n\n" +
                    "• Arrêter et enregistrer : la session s'arrête maintenant et est enregistrée.\n" +
                    "• Continuer en arrière-plan : le chrono continue ; rouvrez la fenêtre par l'icône ⏱ de la zone de notification (à côté de l'horloge) ou par le bouton « ⏱ Suivi du temps » du Gestionnaire de facturation.",
                    "Suivi du temps", MessageBoxButton.YesNoCancel, MessageBoxImage.Question,
                    "Arrêter et enregistrer", "Continuer en arrière-plan");
                if (r == MessageBoxResult.Cancel) return;              // la fenêtre reste ouverte
                if (r == MessageBoxResult.Yes) StopActive();
            }
            SaveWindowSize();
            Hide();
            UpdateTray();
            if (_activeSessionId is not null)
                _tray?.ShowBalloon("Le chrono continue", ActiveLabel.Text + " — clic droit sur l'icône pour l'arrêter, double-clic pour rouvrir.");
            return;
        }
        // Quitter : la facturation enregistre d'abord ses dernières modifications ; sa fermeture
        // relance celle-ci (QuitApplication).
        if (_billing is not null)
        {
            e.Cancel = true;
            _billing.Close();
            return;
        }
        _closed = true;
        SaveWindowSize();
        StopActive(reload: false);
        _hotkey?.Dispose();
        _tray?.Dispose();
        // Plus aucune fenêtre ne doit retenir l'application.
        Dispatcher.BeginInvoke(() => System.Windows.Application.Current.Shutdown());
        if (_restartAfterClose)
        {
            // Relance une fois l'application fermée et la base libérée.
            System.Windows.Application.Current.Exit += (_, _) =>
            {
                Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
                var exe = Environment.ProcessPath;
                if (exe is not null) System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(exe) { UseShellExecute = true });
            };
        }
    }

    // ---------------- Utilitaires ----------------

    private static string Slug(string name)
    {
        var chars = name.Select(c => Array.IndexOf(System.IO.Path.GetInvalidFileNameChars(), c) >= 0 || c == ' ' ? '_' : c);
        var s = new string(chars.ToArray()).Trim('_');
        return string.IsNullOrEmpty(s) ? "projet" : s;
    }

    private void Info(string msg) =>
        MessageDialog.Show(msg, "DG-Dev Gestion", MessageBoxButton.OK, MessageBoxImage.Information);
}
