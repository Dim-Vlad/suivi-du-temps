using System.Diagnostics;
using System.IO;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace TimeTracker.Services;

/// <summary>
/// Dossier « Maintenance des sites » : un sous-dossier par client.
/// Read : résultats des contrôles mensuels faits par l'outil « Maintenance des sites » : un fichier par client et par mois,
/// dans &lt;dossier de maintenance&gt;\&lt;client&gt;\data\controles\AAAA-MM.json.
/// ClientDir : dossier où ranger les rapports PDF d'un client.
/// Ce service n'écrit rien et ne lance aucun contrôle.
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

    /// <summary>
    /// Dossier d'un client : celui dont config.json indique le même site, sinon celui qui porte son nom (dossier ou
    /// « client.nom »), sinon un nouveau dossier à son nom (chemin seulement, rien n'est créé ici).
    /// Les dossiers qui commencent par « _ » sont ceux de l'outil, pas des clients.
    /// </summary>
    public static string ClientDir(string root, string client, string site)
    {
        var host = Host(site);
        var name = FolderName(client.Trim().Length > 0 ? client : host);
        string? byName = null;
        foreach (var dir in Directory.EnumerateDirectories(root).OrderBy(d => d, StringComparer.OrdinalIgnoreCase))
        {
            var folder = Path.GetFileName(dir);
            if (folder.StartsWith('_')) continue;
            var (dirHost, dirClient) = ReadConfig(dir);
            if (host.Length > 0 && dirHost == host) return dir;
            if (string.Equals(folder, name, StringComparison.OrdinalIgnoreCase)) byName = dir;
            else if (client.Trim().Length > 0 && string.Equals(dirClient, client.Trim(), StringComparison.OrdinalIgnoreCase)) byName ??= dir;
        }
        return byName ?? Path.Combine(root, name);
    }

    /// <summary>Site et nom du client écrits dans config.json ; vides si le fichier manque ou est illisible.</summary>
    private static (string Host, string Client) ReadConfig(string dir)
    {
        try
        {
            var file = new FileInfo(Path.Combine(dir, "config.json"));
            if (!file.Exists || file.Length > MaxSize) return ("", "");
            var cfg = JsonNode.Parse(File.ReadAllText(file.FullName));
            return (Host((string?)cfg?["site"]?["url"] ?? ""), ((string?)cfg?["client"]?["nom"] ?? "").Trim());
        }
        catch (Exception ex)
        {
            Debug.WriteLine("Configuration illisible : " + dir + " : " + ex.Message);
            return ("", "");
        }
    }

    /// <summary>« https://www.exemple.fr/ » et « exemple.fr » donnent « exemple.fr » ; vide si ce n'est pas un site.</summary>
    private static string Host(string site)
    {
        site = site.Trim();
        if (site.Length == 0) return "";
        if (!site.Contains("://")) site = "https://" + site;
        if (!Uri.TryCreate(site, UriKind.Absolute, out var u)) return "";
        var h = u.IdnHost.ToLowerInvariant();
        return h.StartsWith("www.", StringComparison.Ordinal) ? h[4..] : h;
    }

    /// <summary>Nom de dossier permis par Windows : ni caractère interdit, ni « . » ou espace au bout, ni « _ » au début.</summary>
    private static string FolderName(string name)
    {
        var safe = string.Concat(name.Split(Path.GetInvalidFileNameChars())).Trim().TrimStart('_');
        if (safe.Length > 80) safe = safe[..80];
        safe = safe.Trim().TrimEnd('.', ' ');
        return safe.Length == 0 ? "Client" : safe;
    }
}
