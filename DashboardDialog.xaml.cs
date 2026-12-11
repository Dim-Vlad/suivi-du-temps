using System.Globalization;
using System.Windows;
using System.Windows.Media;
using TimeTracker.Data;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

/// <summary>
/// Vue d'ensemble : temps travaillé (semaine / mois), état de la facturation
/// (en attente, brouillons, payé) et projets proches de leur budget.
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

        // --- Facturation (toutes factures, tous projets) ---
        var invoices = _repo.GetInvoices(null);
        var unpaid = invoices.Where(i => !i.IsDraft && !i.IsPaid).ToList();
        var drafts = invoices.Where(i => i.IsDraft).ToList();
        var paid = invoices.Where(i => i.IsPaid).ToList();

        UnpaidAmount.Text = Money(unpaid.Sum(i => i.Total));
        UnpaidCount.Text = Count(unpaid.Count, "facture émise", "factures émises");
        DraftAmount.Text = Money(drafts.Sum(i => i.Total));
        DraftCount.Text = Count(drafts.Count, "brouillon", "brouillons");
        PaidAmount.Text = Money(paid.Sum(i => i.Total));
        PaidCount.Text = Count(paid.Count, "facture payée", "factures payées");

        // --- Cumul tous projets (lifetime) ---
        var allProjects = _repo.GetProjects();
        TotalAllHours.Text = Hours(allProjects.Sum(p => p.Hours));
        TotalAllAmount.Text = Money(allProjects.Sum(p => p.Amount));
        ProjectCount.Text = allProjects.Count.ToString(Fr);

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
    private static string Count(int n, string one, string many) =>
        n == 0 ? "aucune" : $"{n} {(n == 1 ? one : many)}";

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
