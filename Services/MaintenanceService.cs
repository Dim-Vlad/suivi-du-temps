using System.Diagnostics;
using System.IO;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace TimeTracker.Services;

/// <summary>
/// Résultats des contrôles mensuels faits par l'outil « Maintenance des sites » : un fichier par client et par mois,
/// dans &lt;dossier de maintenance&gt;\&lt;client&gt;\data\controles\AAAA-MM.json.
/// Lecture seule : ce service n'écrit rien et ne lance aucun contrôle.
/// </summary>
public static class MaintenanceService
{
    private const int MonthsPerClient = 12;
    private const long MaxSize = 1_000_000;

    /// <summary>Contrôles des 12 derniers mois de chaque client. Un fichier illisible est ignoré : il sera relu plus tard.</summary>
    public static JsonArray Read(string root)
    {
        var found = new JsonArray();
        if (root.Length == 0 || !Directory.Exists(root)) return found;
        foreach (var client in Directory.EnumerateDirectories(root))
        {
            try
            {
                var dir = new DirectoryInfo(Path.Combine(client, "data", "controles"));
                if (!dir.Exists) continue;
                var files = dir.GetFiles("*.json")
                    .Where(f => Regex.IsMatch(f.Name, @"\A[0-9]{4}-(0[1-9]|1[0-2])\.json\z") && f.Length <= MaxSize)
                    .OrderByDescending(f => f.Name, StringComparer.Ordinal).Take(MonthsPerClient);
                foreach (var f in files)
                {
                    try { if (JsonNode.Parse(File.ReadAllText(f.FullName)) is JsonObject o) found.Add(o); }
                    catch (Exception ex) { Debug.WriteLine("Contrôle illisible : " + f.FullName + " : " + ex.Message); }
                }
            }
            catch (Exception ex) { Debug.WriteLine("Dossier de maintenance illisible : " + client + " : " + ex.Message); }
        }
        return found;
    }
}
