using System.Globalization;
using System.IO;
using System.Text;
using TimeTracker.Models;

namespace TimeTracker.Services;

public static class CsvExport
{
    /// <summary>
    /// Récap par projet : nom, taux, heures, montant. Séparateur ';' (Excel FR).
    /// </summary>
    public static void WriteSummary(string path, IEnumerable<Project> projects)
    {
        var sb = new StringBuilder();
        sb.AppendLine("Projet;Taux horaire (EUR);Heures;Montant (EUR)");
        decimal totalAmount = 0;
        double totalHours = 0;
        foreach (var p in projects)
        {
            sb.AppendLine(string.Join(';',
                Q(p.Name),
                F(p.HourlyRate),
                F2(p.Hours),
                F(p.Amount)));
            totalAmount += p.Amount;
            totalHours += p.Hours;
        }
        sb.AppendLine(string.Join(';', Q("TOTAL"), "", F2(totalHours), F(totalAmount)));
        File.WriteAllText(path, sb.ToString(), new UTF8Encoding(true));
    }

    /// <summary>
    /// Détail des sessions : projet, début, fin, durée (h), source.
    /// </summary>
    public static void WriteSessions(string path, IReadOnlyDictionary<int, Project> projectsById, IEnumerable<TimeSession> sessions)
    {
        var sb = new StringBuilder();
        sb.AppendLine("Projet;Début;Fin;Durée (h);Source");
        var now = DateTime.UtcNow;
        foreach (var s in sessions)
        {
            projectsById.TryGetValue(s.ProjectId, out var proj);
            var hours = s.DurationSeconds(now) / 3600.0;
            sb.AppendLine(string.Join(';',
                Q(proj?.Name ?? $"#{s.ProjectId}"),
                s.StartUtc.ToLocalTime().ToString("yyyy-MM-dd HH:mm:ss"),
                s.EndUtc?.ToLocalTime().ToString("yyyy-MM-dd HH:mm:ss") ?? "(en cours)",
                F2(hours),
                s.Source == SessionSource.Auto ? "Auto" : "Manuel"));
        }
        File.WriteAllText(path, sb.ToString(), new UTF8Encoding(true));
    }

    /// <summary>
    /// Tableau de bord : totaux par période, puis détail du cumul par projet (client, taux, heures, montant).
    /// </summary>
    public static void WriteDashboard(string path, IEnumerable<(string Label, double Hours, decimal Amount)> periods,
        string cumulLabel, IEnumerable<Project> cumulProjects)
    {
        var sb = new StringBuilder();
        sb.AppendLine("Période;Heures;Montant (EUR)");
        foreach (var (label, hours, amount) in periods)
            sb.AppendLine(string.Join(';', Q(label), F2(hours), F(amount)));
        sb.AppendLine();
        sb.AppendLine(Q(cumulLabel));
        sb.AppendLine("Projet;Client;Taux horaire (EUR);Heures;Montant (EUR)");
        double th = 0; decimal ta = 0;
        foreach (var p in cumulProjects)
        {
            sb.AppendLine(string.Join(';', Q(p.Name), Q(p.ClientName ?? ""), F(p.HourlyRate), F2(p.Hours), F(p.Amount)));
            th += p.Hours; ta += p.Amount;
        }
        sb.AppendLine(string.Join(';', Q("TOTAL"), "", "", F2(th), F(ta)));
        File.WriteAllText(path, sb.ToString(), new UTF8Encoding(true));
    }

    private static string Q(string s) => "\"" + s.Replace("\"", "\"\"") + "\"";
    private static string F(decimal d) => d.ToString("0.00", CultureInfo.GetCultureInfo("fr-FR"));
    private static string F2(double d) => d.ToString("0.00", CultureInfo.GetCultureInfo("fr-FR"));
}
