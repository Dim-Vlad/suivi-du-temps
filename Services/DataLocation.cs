using System.IO;
using System.Windows;
using Microsoft.Data.Sqlite;

namespace TimeTracker.Services;

/// <summary>
/// Emplacement du dossier des données (la base suivitemps.db : suivi du temps + facturation).
///
/// • Par défaut : %APPDATA%\SuiviTemps.
/// • Un autre dossier peut être choisi dans les Réglages. Il est noté dans un petit fichier texte
///   rangé à l'emplacement par défaut (pas dans la base, puisque c'est elle qui déménage).
/// • Le déplacement se fait au démarrage suivant, AVANT l'ouverture de la base : rien ne peut
///   donc être écrit dans l'ancienne base pendant la copie. La copie est vérifiée (contrôle
///   d'intégrité SQLite) avant de basculer, et l'ancienne base est gardée sous un autre nom.
/// </summary>
public static class DataLocation
{
    public const string DbFileName = "suivitemps.db";

    /// <summary>%APPDATA%\SuiviTemps : emplacement d'origine, qui garde aussi les fichiers de pointage.</summary>
    public static string DefaultDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "SuiviTemps");

    /// <summary>Contient le chemin du dossier des données choisi (absent = dossier par défaut).</summary>
    private static string PointerFile => Path.Combine(DefaultDir, "dossier-donnees.txt");

    /// <summary>Déplacement demandé dans les Réglages, fait au prochain démarrage.
    /// Ligne 1 : dossier cible. Ligne 2 : « copier » (y copier la base actuelle) ou « utiliser » (base déjà présente).</summary>
    private static string PendingFile => Path.Combine(DefaultDir, "deplacement-en-attente.txt");

    /// <summary>Dossier des données en cours d'utilisation (fixé par <see cref="Resolve"/> au démarrage).</summary>
    public static string CurrentDir { get; private set; } = DefaultDir;

    public static bool IsDefault => SamePath(CurrentDir, DefaultDir);

    /// <summary>Dossier en attente de déplacement (affiché dans les Réglages), ou null.</summary>
    public static string? PendingDir => ReadPending()?.Dir;

    // ------------------------------------------------------------------ démarrage

    /// <summary>
    /// À appeler une fois, avant d'ouvrir la base. Fait le déplacement en attente s'il y en a un,
    /// puis renvoie le dossier des données. Si le dossier choisi est introuvable (clé USB
    /// débranchée…), propose de réessayer ou de quitter : on ne crée jamais une base vide à la place.
    /// </summary>
    public static string Resolve()
    {
        Directory.CreateDirectory(DefaultDir);
        RunPendingMove();

        while (true)
        {
            var dir = ReadPointer() ?? DefaultDir;
            if (SamePath(dir, DefaultDir) || File.Exists(Path.Combine(dir, DbFileName)))
            {
                Directory.CreateDirectory(dir);
                CurrentDir = dir;
                return dir;
            }

            var r = MessageDialog.Show(
                "Dossier des données introuvable\n" +
                $"La base de DG-Dev Gestion est réglée dans :\n{dir}\n\n" +
                "Si ce dossier est sur une clé USB, un disque externe ou un lecteur réseau, branchez-le ou connectez-vous, puis cliquez sur « Réessayer ».\n\n" +
                "L'application ne crée pas de base vide à la place, pour ne pas vous faire croire que vos données ont disparu.",
                "DG-Dev Gestion", MessageBoxButton.YesNo, MessageBoxImage.Warning, "Réessayer", "Quitter");
            if (r != MessageBoxResult.Yes)
            {
                Environment.Exit(1);
            }
        }
    }

    // ------------------------------------------------------------------ demande (Réglages)

    /// <summary>Vrai si une base existe déjà dans ce dossier.</summary>
    public static bool HasDatabase(string dir) => File.Exists(Path.Combine(dir, DbFileName));

    /// <summary>
    /// Note le déplacement vers <paramref name="dir"/>, fait au prochain démarrage.
    /// <paramref name="useExisting"/> : utiliser la base déjà présente dans ce dossier au lieu d'y copier la base actuelle.
    /// </summary>
    public static void RequestMove(string dir, bool useExisting)
    {
        dir = Path.GetFullPath(dir);
        Directory.CreateDirectory(dir);
        // Vérifie tout de suite qu'on peut écrire dans le dossier (droits, clé en lecture seule…).
        var probe = Path.Combine(dir, ".test-ecriture-dg-dev");
        File.WriteAllText(probe, "ok");
        File.Delete(probe);
        File.WriteAllLines(PendingFile, new[] { dir, useExisting ? "utiliser" : "copier" });
    }

    /// <summary>Annule un déplacement demandé mais pas encore fait.</summary>
    public static void CancelMove()
    {
        try { File.Delete(PendingFile); } catch { /* déjà absent */ }
    }

    /// <summary>Message d'avertissement si le dossier est synchronisé par un service de cloud, sinon null.</summary>
    public static string? SyncWarning(string dir)
    {
        var full = Path.GetFullPath(dir);
        // Dossiers OneDrive déclarés par Windows.
        foreach (var v in new[] { "OneDrive", "OneDriveConsumer", "OneDriveCommercial" })
        {
            var root = Environment.GetEnvironmentVariable(v);
            if (!string.IsNullOrWhiteSpace(root) && IsInside(full, root)) return "OneDrive";
        }
        // Noms habituels des autres services.
        var names = new[] { "OneDrive", "Google Drive", "GoogleDrive", "My Drive", "Mon Drive", "Dropbox", "iCloudDrive", "iCloud Drive", "pCloud", "MEGA" };
        foreach (var part in full.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar))
            foreach (var n in names)
                if (part.StartsWith(n, StringComparison.OrdinalIgnoreCase)) return n;
        return null;
    }

    public static bool SamePath(string a, string b) =>
        string.Equals(Path.GetFullPath(a).TrimEnd('\\', '/'), Path.GetFullPath(b).TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase);

    // ------------------------------------------------------------------ interne

    private static bool IsInside(string path, string root)
    {
        var r = Path.GetFullPath(root).TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
        return (path.TrimEnd('\\', '/') + Path.DirectorySeparatorChar).StartsWith(r, StringComparison.OrdinalIgnoreCase);
    }

    private static string? ReadPointer()
    {
        try
        {
            if (!File.Exists(PointerFile)) return null;
            var p = File.ReadAllText(PointerFile).Trim();
            return p.Length == 0 ? null : p;
        }
        catch { return null; }
    }

    private static (string Dir, bool UseExisting)? ReadPending()
    {
        try
        {
            if (!File.Exists(PendingFile)) return null;
            var lines = File.ReadAllLines(PendingFile);
            if (lines.Length == 0 || string.IsNullOrWhiteSpace(lines[0])) return null;
            return (lines[0].Trim(), lines.Length > 1 && lines[1].Trim() == "utiliser");
        }
        catch { return null; }
    }

    /// <summary>Fait le déplacement en attente. En cas d'échec, garde l'emplacement actuel et le dit.</summary>
    private static void RunPendingMove()
    {
        var pending = ReadPending();
        if (pending is null) return;
        var (target, useExisting) = pending.Value;
        var source = ReadPointer() ?? DefaultDir;

        try
        {
            if (SamePath(source, target)) { CancelMove(); return; }
            Directory.CreateDirectory(target);
            var srcDb = Path.Combine(source, DbFileName);
            var dstDb = Path.Combine(target, DbFileName);

            if (useExisting)
            {
                if (!File.Exists(dstDb)) throw new IOException("aucune base trouvée dans le dossier choisi.");
                CheckIntegrity(dstDb);
            }
            else if (File.Exists(srcDb))
            {
                // Une base déjà présente dans la cible est mise de côté, jamais écrasée.
                if (File.Exists(dstDb)) File.Move(dstDb, Path.Combine(target, AsideName("remplacee")));
                // La base et ses éventuels journaux (-wal, -shm) sont copiés ensemble.
                foreach (var ext in new[] { "", "-wal", "-shm" })
                    if (File.Exists(srcDb + ext)) File.Copy(srcDb + ext, dstDb + ext, overwrite: true);
                if (new FileInfo(dstDb).Length != new FileInfo(srcDb).Length)
                    throw new IOException("la copie n'a pas la même taille que l'original.");
                CheckIntegrity(dstDb);
            }

            // Bascule : le dossier par défaut n'a pas besoin de fichier de pointage.
            if (SamePath(target, DefaultDir)) File.Delete(PointerFile);
            else File.WriteAllText(PointerFile, target);
            CancelMove();

            // L'ancienne base est gardée sous un autre nom (archive), pour ne jamais être relue par erreur.
            string? keptCopy = null;
            if (!useExisting && File.Exists(srcDb))
            {
                var aside = AsideName("ancien-emplacement");
                foreach (var ext in new[] { "", "-wal", "-shm" })
                    try { if (File.Exists(srcDb + ext)) File.Move(srcDb + ext, Path.Combine(source, aside + ext)); } catch { /* reste en place : sans effet */ }
                if (File.Exists(Path.Combine(source, aside))) keptCopy = aside;
            }

            MessageDialog.Show(
                "Dossier des données déplacé.\n" +
                $"Vos données sont maintenant dans :\n{target}" +
                (keptCopy is not null
                    ? $"\n\nL'ancienne base est gardée par sécurité dans :\n{Path.Combine(source, keptCopy)}\nVous pourrez la supprimer quand tout fonctionne."
                    : ""),
                "DG-Dev Gestion", MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            CancelMove();
            MessageDialog.Show(
                "Le dossier des données n'a pas été déplacé : " + ex.Message +
                $"\n\nVos données restent dans :\n{source}",
                "DG-Dev Gestion", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private static string AsideName(string why) => $"suivitemps-{why}-{DateTime.Now:yyyy-MM-dd-HHmmss}.db";

    /// <summary>Ouvre la base copiée et lance le contrôle d'intégrité de SQLite.</summary>
    private static void CheckIntegrity(string dbPath)
    {
        using (var c = new SqliteConnection(new SqliteConnectionStringBuilder { DataSource = dbPath, Pooling = false }.ToString()))
        {
            c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "PRAGMA integrity_check;";
            var res = cmd.ExecuteScalar() as string;
            if (res != "ok") throw new IOException("la base copiée est endommagée (" + res + ").");
        }
    }
}
