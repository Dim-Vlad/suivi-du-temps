using System.Diagnostics;
using System.IO;
using TimeTracker.Data;

namespace TimeTracker.Services;

/// <summary>
/// Sauvegardes automatiques et archives : tout est rangé dans « Documents\DG-Dev Gestion ».
///   • Sauvegardes : une copie de la base par jour (suivitemps-AAAA-MM-JJ.db), les 30 dernières gardées.
///     La base contient le suivi du temps ET la facturation (clients, devis, factures, avoirs).
///   • Archives\AAAA : le PDF de chaque devis / facture / avoir, enregistré à l'émission.
///   • Rapports clients\AAAA-MM : le PDF des rapports mensuels, seulement tant que le dossier « Maintenance des sites »
///     n'est pas choisi. Ensuite, ils sont rangés dans &lt;ce dossier&gt;\&lt;client&gt;\RAPPORTS.
/// </summary>
public static class BackupService
{
    private const int Keep = 30;

    public static string RootDir =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "DG-Dev Gestion");

    public static string DefaultBackupDir => Path.Combine(RootDir, "Sauvegardes");
    public static string DefaultArchiveDir => Path.Combine(RootDir, "Archives");
    public static string DefaultReportDir => Path.Combine(RootDir, "Rapports clients");

    // Dossiers choisis dans les réglages de la facturation (vides = dossiers par défaut).
    private static string? _backupDir, _archiveDir, _maintenanceDir;
    public static string BackupDir => string.IsNullOrWhiteSpace(_backupDir) ? DefaultBackupDir : _backupDir;
    public static string ArchiveDir => string.IsNullOrWhiteSpace(_archiveDir) ? DefaultArchiveDir : _archiveDir;
    /// <summary>Dossier « Maintenance des sites » (contrôles lus, rapports PDF rangés) ; vide tant qu'il n'est pas choisi.</summary>
    public static string MaintenanceDir => _maintenanceDir ?? "";

    /// <summary>Relit les dossiers choisis (à appeler au démarrage, avant la sauvegarde du jour).</summary>
    public static void LoadFolders(Repository repo)
    {
        try
        {
            _backupDir = repo.GetSetting(SettingKeys.BackupDir);
            _archiveDir = repo.GetSetting(SettingKeys.ArchiveDir);
            _maintenanceDir = repo.GetSetting(SettingKeys.MaintenanceDir);
        }
        catch { /* base illisible : dossiers par défaut */ }
    }

    /// <summary>Enregistre un dossier choisi (« backups », « archives » ou « maintenance ») ; null ou vide = dossier par défaut (aucun pour la maintenance).</summary>
    public static void SetFolder(Repository repo, string kind, string? dir)
    {
        dir = string.IsNullOrWhiteSpace(dir) ? null : Path.GetFullPath(dir);
        if (dir is not null) Directory.CreateDirectory(dir);
        if (kind == "archives") { repo.SetSetting(SettingKeys.ArchiveDir, dir); _archiveDir = dir; }
        else if (kind == "maintenance") { repo.SetSetting(SettingKeys.MaintenanceDir, dir); _maintenanceDir = dir; }
        else { repo.SetSetting(SettingKeys.BackupDir, dir); _backupDir = dir; }
    }

    /// <summary>Dossier utilisé pour une sorte de fichiers (« archives », « maintenance », sinon les sauvegardes).</summary>
    public static string FolderOf(string? kind) => kind switch
    {
        "archives" => ArchiveDir,
        "maintenance" => MaintenanceDir,
        _ => BackupDir
    };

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
        return PdfPath(Path.Combine(ArchiveDir, safeYear), title);
    }

    /// <summary>
    /// Chemin d'un rapport mensuel (dossier créé) : &lt;Maintenance des sites&gt;\&lt;client&gt;\RAPPORTS\nom.pdf,
    /// ou Rapports clients\AAAA-MM\nom.pdf tant que le dossier de maintenance n'est pas choisi.
    /// </summary>
    public static string ReportPath(string month, string title, string client, string site)
    {
        // Le mois devient un nom de dossier : on n'accepte que AAAA-MM.
        if (!System.Text.RegularExpressions.Regex.IsMatch(month, @"\A[0-9]{4}-(0[1-9]|1[0-2])\z")) throw new ArgumentException("Mois du rapport invalide.");
        if (MaintenanceDir.Length == 0) return PdfPath(Path.Combine(DefaultReportDir, month), title);
        // Dossier déplacé ou disque débranché : on ne recrée pas une arborescence vide ailleurs.
        if (!Directory.Exists(MaintenanceDir)) throw new DirectoryNotFoundException("Le dossier « Maintenance des sites » est introuvable. Vérifiez-le dans Réglages › Rapports mensuels.");
        return PdfPath(Path.Combine(MaintenanceService.ClientDir(MaintenanceDir, client, site), "RAPPORTS"), title);
    }

    /// <summary>
    /// PDF archivé d'une facture, ou null s'il manque. Une copie plus ancienne que l'émission est ignorée : elle date
    /// d'une émission annulée depuis, et ne correspond donc plus à la facture.
    /// </summary>
    public static string? FindArchive(string year, string title, DateTimeOffset? issued)
    {
        var path = ArchivePath(year, title);
        if (!File.Exists(path)) return null;
        // Une seconde de marge : certains disques arrondissent l'heure des fichiers.
        return issued is { } d && File.GetLastWriteTimeUtc(path) < d.UtcDateTime.AddSeconds(-1) ? null : path;
    }

    private static string PdfPath(string dir, string title)
    {
        var safe = string.Concat(title.Split(Path.GetInvalidFileNameChars())).Trim();
        if (safe.Length == 0) safe = "document";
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
