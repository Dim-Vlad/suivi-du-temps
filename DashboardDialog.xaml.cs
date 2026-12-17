using System.Globalization;
using System.Windows;
using Microsoft.Win32;
using System.Windows.Media;
using TimeTracker.Data;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

/// <summary>
/// Vue d'ensemble : temps travaillé (semaine / mois), cumul (depuis le début ou la dernière
/// remise à zéro) et projets proches de leur budget. L'état de la facturation est dans le
/// tableau de bord du Gestionnaire de facturation.
/// </summary>
public partial class DashboardDialog : Window
{
    private static readonly CultureInfo Fr = CultureInfo.GetCultureInfo("fr-FR");
    private readonly Repository _repo;

    public DashboardDialog(Repository repo)
    {
        _repo = repo;
        InitializeComponent();
        // Ne jamais dépasser l'écran : si la fenêtre est plus haute que la zone
        // de travail, on la plafonne (le défilement reste alors un filet de secours).
        MaxHeight = SystemParameters.WorkArea.Height - 20;
        SourceInitialized += (_, _) => TitleBar.Apply(this);
        Load();
    }

    private void Load()
    {
        // --- Temps travaillé par période ---
        var (wFrom, wTo) = Week();
        var (mFrom, mTo) = Month();
        var week = _repo.GetProjects(wFrom, wTo);
        var month = _repo.GetProjects(mFrom, mTo);

        WeekHours.Text = Hours(week.Sum(p => p.Hours));
        WeekAmount.Text = Money(week.Sum(p => p.Amount));
        MonthHours.Text = Hours(month.Sum(p => p.Hours));
        MonthAmount.Text = Money(month.Sum(p => p.Amount));

        _week = week; _month = month;

        // --- Cumul tous projets : depuis le début, ou depuis la dernière remise à zéro ---
        var since = Since();
        _cumul = since is null ? _repo.GetProjects() : _repo.GetProjects(since, null);
        CumulTitle.Text = since is null
            ? "Cumul (tous projets, depuis le début)"
            : $"Cumul (tous projets, depuis le {since.Value.ToLocalTime().ToString("d MMMM yyyy à HH:mm", Fr)})";
        BtnCumulFull.Visibility = since is null ? Visibility.Collapsed : Visibility.Visible;
        TotalAllHours.Text = Hours(_cumul.Sum(p => p.Hours));
        ProjectCount.Text = _cumul.Count.ToString(Fr);

        // Les budgets portent toujours sur le temps total du projet.
        var allProjects = since is null ? _cumul : _repo.GetProjects();

        // --- Budgets (sur le temps total, lifetime) ---
        var rows = new List<BudgetRow>();
        foreach (var p in allProjects.Where(p => p.OverBudget || p.NearBudget)
                     .OrderByDescending(p => p.BudgetRatioMax ?? 0))
        {
            double pct = (p.BudgetRatioMax ?? 0) * 100;
            rows.Add(new BudgetRow
            {
                Name = p.Name,
                Detail = $"{p.BudgetProgressLabel}  •  {pct.ToString("0", Fr)} %",
                Badge = p.OverBudget ? "⚠ dépassé" : "⚠ proche",
                BadgeBrush = (Brush)FindResource(p.OverBudget ? "Danger" : "Warn")
            });
        }
        BudgetList.ItemsSource = rows;
        BudgetEmpty.Visibility = rows.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private static string Hours(double h) => h.ToString("0.00", Fr) + " h";
    private static string Money(decimal m) => m.ToString("0.00", Fr) + " €";

    private List<Project> _week = new(), _month = new(), _cumul = new();

    /// <summary>Date de la dernière remise à zéro du cumul (UTC), ou null.</summary>
    private DateTime? Since() =>
        DateTime.TryParse(_repo.GetSetting(SettingKeys.DashboardSince), CultureInfo.InvariantCulture,
            DateTimeStyles.RoundtripKind, out var d) ? d.ToUniversalTime() : null;

    private void CumulReset_Click(object sender, RoutedEventArgs e)
    {
        var r = MessageDialog.Show(
            "Remettre le cumul à zéro ?\n\n" +
            "Le cumul repartira de maintenant. Aucune session n'est effacée : l'historique, les totaux des projets " +
            "et les budgets restent intacts, et « Repartir du début » rétablit le cumul complet.\n\n" +
            "Conseil : exportez d'abord le tableau de bord pour garder une trace.",
            "Tableau de bord", MessageBoxButton.YesNo, MessageBoxImage.Question, "Remettre à zéro", "Annuler");
        if (r != MessageBoxResult.Yes) return;
        _repo.SetSetting(SettingKeys.DashboardSince, DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture));
        Load();
    }

    private void CumulFull_Click(object sender, RoutedEventArgs e)
    {
        _repo.SetSetting(SettingKeys.DashboardSince, null);
        Load();
    }

    private void Export_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new SaveFileDialog { Filter = "CSV (*.csv)|*.csv", FileName = $"tableau_de_bord_{DateTime.Now:yyyy-MM-dd}.csv" };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            CsvExport.WriteDashboard(dlg.FileName, new[]
            {
                ("Cette semaine", _week.Sum(p => p.Hours), _week.Sum(p => p.Amount)),
                ("Ce mois-ci", _month.Sum(p => p.Hours), _month.Sum(p => p.Amount)),
                (CumulTitle.Text, _cumul.Sum(p => p.Hours), _cumul.Sum(p => p.Amount)),
            }, CumulTitle.Text + " — détail par projet", _cumul);
            MessageDialog.Show("Tableau de bord exporté :\n" + dlg.FileName, "Tableau de bord");
        }
        catch (Exception ex)
        {
            MessageDialog.Show("Export impossible :\n" + ex.Message, "Tableau de bord", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    // Semaine en cours (lundi → lundi), en UTC.
    private static (DateTime from, DateTime to) Week()
    {
        var now = DateTime.Now;
        int diff = ((int)now.DayOfWeek + 6) % 7; // lundi = 0
        var w0 = DateTime.SpecifyKind(now.Date.AddDays(-diff), DateTimeKind.Local);
        return (w0.ToUniversalTime(), w0.AddDays(7).ToUniversalTime());
    }

    // Mois en cours, en UTC.
    private static (DateTime from, DateTime to) Month()
    {
        var now = DateTime.Now;
        var m0 = new DateTime(now.Year, now.Month, 1, 0, 0, 0, DateTimeKind.Local);
        return (m0.ToUniversalTime(), m0.AddMonths(1).ToUniversalTime());
    }

    private void Close_Click(object sender, RoutedEventArgs e) => Close();

    private sealed class BudgetRow
    {
        public string Name { get; init; } = "";
        public string Detail { get; init; } = "";
        public string Badge { get; init; } = "";
        public Brush BadgeBrush { get; init; } = Brushes.Gray;
    }
}
