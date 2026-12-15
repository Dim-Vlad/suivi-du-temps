using System.Diagnostics;
using System.IO;
using TimeTracker.Data;

namespace TimeTracker.Services;

/// <summary>
/// Sauvegardes automatiques et archives : tout est rangé dans « Documents\DG-Dev Gestion ».
///   • Sauvegardes : une copie de la base par jour (suivitemps-AAAA-MM-JJ.db), les 30 dernières gardées.
///     La base contient le suivi du temps ET la facturation (clients, devis, factures, avoirs).
///   • Archives\AAAA : le PDF de chaque devis / facture / avoir, enregistré à l'émission.
/// </summary>
public static class BackupService
{
    private const int Keep = 30;

    public static string RootDir =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "DG-Dev Gestion");

    public static string DefaultBackupDir => Path.Combine(RootDir, "Sauvegardes");
    public static string DefaultArchiveDir => Path.Combine(RootDir, "Archives");

    // Dossiers choisis dans les réglages de la facturation (vides = dossiers par défaut).
    private static string? _backupDir, _archiveDir;
    public static string BackupDir => string.IsNullOrWhiteSpace(_backupDir) ? DefaultBackupDir : _backupDir;
    public static string ArchiveDir => string.IsNullOrWhiteSpace(_archiveDir) ? DefaultArchiveDir : _archiveDir;

    /// <summary>Relit les dossiers choisis (à appeler au démarrage, avant la sauvegarde du jour).</summary>
    public static void LoadFolders(Repository repo)
    {
        try
        {
            _backupDir = repo.GetSetting(SettingKeys.BackupDir);
            _archiveDir = repo.GetSetting(SettingKeys.ArchiveDir);
        }
        catch { /* base illisible : dossiers par défaut */ }
    }

    /// <summary>Enregistre un dossier choisi (« backups » ou « archives ») ; null ou vide = dossier par défaut.</summary>
    public static void SetFolder(Repository repo, string kind, string? dir)
    {
        dir = string.IsNullOrWhiteSpace(dir) ? null : Path.GetFullPath(dir);
        if (dir is not null) Directory.CreateDirectory(dir);
        if (kind == "archives") { repo.SetSetting(SettingKeys.ArchiveDir, dir); _archiveDir = dir; }
        else { repo.SetSetting(SettingKeys.BackupDir, dir); _backupDir = dir; }
    }

    /// <summary>Copie du jour de la base, si elle n'existe pas encore. Ne lève jamais d'exception.</summary>
    public static string? DailyBackup(Repository repo)
    {
        try
        {
            Directory.CreateDirectory(BackupDir);
            var path = Path.Combine(BackupDir, $"suivitemps-{DateTime.Now:yyyy-MM-dd}.db");
            if (File.Exists(path)) return path;
            repo.Backup(path);
            Prune();
            return path;
        }
        catch (Exception ex)
        {
            Debug.WriteLine("Sauvegarde automatique impossible : " + ex.Message);
            return null;
        }
    }

    /// <summary>Copie immédiate (bouton « Sauvegarder maintenant »), horodatée à la seconde.</summary>
    public static string BackupNow(Repository repo)
    {
        Directory.CreateDirectory(BackupDir);
        var path = Path.Combine(BackupDir, $"suivitemps-{DateTime.Now:yyyy-MM-dd-HHmmss}.db");
        repo.Backup(path);
        Prune();
        return path;
    }

    /// <summary>Dernière sauvegarde présente dans le dossier (date de modification), ou null.</summary>
    public static DateTime? LastBackup()
    {
        try
        {
            if (!Directory.Exists(BackupDir)) return null;
            return new DirectoryInfo(BackupDir).GetFiles("suivitemps-*.db")
                .Select(f => (DateTime?)f.LastWriteTime).OrderByDescending(d => d).FirstOrDefault();
        }
        catch { return null; }
    }

    /// <summary>Chemin d'archive d'un document émis : Archives\AAAA\nom.pdf (dossier créé).</summary>
    public static string ArchivePath(string year, string title)
    {
        var safeYear = year.Length == 4 && year.All(char.IsDigit) ? year : DateTime.Now.Year.ToString();
        var safe = string.Concat(title.Split(Path.GetInvalidFileNameChars())).Trim();
        if (safe.Length == 0) safe = "document";
        var dir = Path.Combine(ArchiveDir, safeYear);
        Directory.CreateDirectory(dir);
        return Path.Combine(dir, safe + ".pdf");
    }

    /// <summary>Ouvre un dossier de DG-Dev Gestion dans l'Explorateur (créé s'il manque).</summary>
    public static void OpenFolder(string dir)
    {
        Directory.CreateDirectory(dir);
        Process.Start(new ProcessStartInfo("explorer.exe", "\"" + dir + "\"") { UseShellExecute = true });
    }

    private static void Prune()
    {
        var old = new DirectoryInfo(BackupDir).GetFiles("suivitemps-*.db")
            .OrderByDescending(f => f.LastWriteTimeUtc).Skip(Keep);
        foreach (var f in old)
        {
            try { f.Delete(); } catch { /* fichier verrouillé : on réessaiera la prochaine fois */ }
        }
    }
}
