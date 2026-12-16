using System.Globalization;
using System.IO;
using Microsoft.Data.Sqlite;
using TimeTracker.Models;

namespace TimeTracker.Data;

/// <summary>
/// Accès SQLite. Base locale suivitemps.db, dans %APPDATA%\SuiviTemps ou le dossier choisi dans les Réglages.
/// </summary>
public class Repository
{
    private readonly string _connString;

    public string DbPath { get; }

    public Repository()
    {
        // Dossier des données : %APPDATA%\SuiviTemps ou celui choisi dans les Réglages
        // (un déplacement demandé est fait ici, avant l'ouverture de la base).
        var dir = Services.DataLocation.Resolve();
        DbPath = Path.Combine(dir, Services.DataLocation.DbFileName);
        _connString = new SqliteConnectionStringBuilder { DataSource = DbPath }.ToString();
        Init();
    }

    private SqliteConnection Open()
    {
        var c = new SqliteConnection(_connString);
        c.Open();
        return c;
    }

    // Expression SQL : durée d'une session en secondes (fin ou 'now' si en cours).
    private const string DurExpr =
        "CAST((julianday(COALESCE(s.end_utc, 'now')) - julianday(s.start_utc)) * 86400 AS INTEGER)";

    private void Init()
    {
        using var c = Open();
        using (var cmd = c.CreateCommand())
        {
            cmd.CommandText = """
                CREATE TABLE IF NOT EXISTS projects (
                    id               INTEGER PRIMARY KEY AUTOINCREMENT,
                    name             TEXT NOT NULL,
                    hourly_rate      REAL NOT NULL DEFAULT 0,
                    auto_exe         TEXT NULL,
                    auto_processes   TEXT NULL,
                    auto_title       TEXT NULL,
                    budget_hours     REAL NULL,
                    budget_amount    REAL NULL,
                    rounding_minutes INTEGER NOT NULL DEFAULT 0,
                    client_name      TEXT NULL,
                    client_address   TEXT NULL,
                    client_siret     TEXT NULL,
                    client_vat       TEXT NULL,
                    client_email     TEXT NULL,
                    order_ref        TEXT NULL,
                    quote_ref        TEXT NULL
                );
                CREATE TABLE IF NOT EXISTS tasks (
                    id         INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    name       TEXT NOT NULL,
                    done       INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS ix_tasks_project ON tasks(project_id);
                CREATE TABLE IF NOT EXISTS sessions (
                    id          INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    task_id     INTEGER NULL REFERENCES tasks(id) ON DELETE SET NULL,
                    start_utc   TEXT NOT NULL,
                    end_utc     TEXT NULL,
                    source      INTEGER NOT NULL DEFAULT 0,
                    note        TEXT NULL
                );
                CREATE INDEX IF NOT EXISTS ix_sessions_project ON sessions(project_id);
                CREATE TABLE IF NOT EXISTS invoices (
                    id           INTEGER PRIMARY KEY AUTOINCREMENT,
                    project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                    number       TEXT NOT NULL,
                    created_utc  TEXT NOT NULL,
                    period_label TEXT NULL,
                    from_utc     TEXT NULL,
                    to_utc       TEXT NULL,
                    total        REAL NOT NULL DEFAULT 0,
                    pdf_path     TEXT NULL,
                    status       TEXT NOT NULL DEFAULT 'issued',
                    paid_utc     TEXT NULL
                );
                CREATE INDEX IF NOT EXISTS ix_invoices_project ON invoices(project_id);
                CREATE TABLE IF NOT EXISTS invoice_lines (
                    id          INTEGER PRIMARY KEY AUTOINCREMENT,
                    invoice_id  INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
                    description TEXT NOT NULL,
                    real_hours  REAL NOT NULL DEFAULT 0,
                    billed_hours REAL NOT NULL DEFAULT 0,
                    rate        REAL NOT NULL DEFAULT 0,
                    vat_rate    REAL NOT NULL DEFAULT 0,
                    sort        INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS ix_invoice_lines_invoice ON invoice_lines(invoice_id);
                CREATE TABLE IF NOT EXISTS settings (
                    key   TEXT PRIMARY KEY,
                    value TEXT
                );
                -- Données de l'outil de facturation (clients, devis, factures, avoirs), en JSON.
                CREATE TABLE IF NOT EXISTS billing_store (
                    id          INTEGER PRIMARY KEY CHECK (id = 1),
                    json        TEXT NOT NULL,
                    updated_utc TEXT NOT NULL
                );
                """;
            cmd.ExecuteNonQuery();
        }

        // --- Migrations douces pour les bases créées avec une version antérieure ---
        EnsureColumn(c, "projects", "auto_processes", "TEXT NULL");
        EnsureColumn(c, "projects", "auto_title", "TEXT NULL");
        EnsureColumn(c, "projects", "budget_hours", "REAL NULL");
        EnsureColumn(c, "projects", "budget_amount", "REAL NULL");
        EnsureColumn(c, "projects", "rounding_minutes", "INTEGER NOT NULL DEFAULT 0");
        EnsureColumn(c, "projects", "client_name", "TEXT NULL");
        EnsureColumn(c, "projects", "client_address", "TEXT NULL");
        EnsureColumn(c, "projects", "client_siret", "TEXT NULL");
        EnsureColumn(c, "projects", "client_vat", "TEXT NULL");
        EnsureColumn(c, "projects", "client_email", "TEXT NULL");
        EnsureColumn(c, "projects", "order_ref", "TEXT NULL");
        EnsureColumn(c, "projects", "quote_ref", "TEXT NULL");
        EnsureColumn(c, "projects", "client_id", "TEXT NULL"); // fiche client du Gestionnaire de facturation
        EnsureColumn(c, "sessions", "task_id", "INTEGER NULL");
        EnsureColumn(c, "sessions", "invoice_id", "INTEGER NULL");
        // Numéro (ou « brouillon ») du document de facturation qui reprend la session.
        EnsureColumn(c, "sessions", "billing_doc", "TEXT NULL");
        EnsureColumn(c, "invoices", "status", "TEXT NOT NULL DEFAULT 'issued'");
        EnsureColumn(c, "invoices", "paid_utc", "TEXT NULL");
        // Copie du PDF généré, stockée en base pour pouvoir le rouvrir même si le
        // fichier d'origine a été déplacé ou supprimé.
        EnsureColumn(c, "invoices", "pdf_blob", "BLOB NULL");
        EnsureColumn(c, "invoice_lines", "sub_description", "TEXT NULL");
        EnsureColumn(c, "invoice_lines", "vat_rate", "REAL NOT NULL DEFAULT 0");

        // Reprend l'ancien champ auto_exe dans la nouvelle liste de processus.
        using (var mig = c.CreateCommand())
        {
            mig.CommandText =
                "UPDATE projects SET auto_processes = auto_exe " +
                "WHERE (auto_processes IS NULL OR auto_processes = '') AND auto_exe IS NOT NULL AND auto_exe <> ''";
            mig.ExecuteNonQuery();
        }
    }

    private static void EnsureColumn(SqliteConnection c, string table, string column, string ddl)
    {
        bool exists = false;
        using (var info = c.CreateCommand())
        {
            info.CommandText = $"PRAGMA table_info({table})";
            using var r = info.ExecuteReader();
            while (r.Read())
                if (string.Equals(r.GetString(1), column, StringComparison.OrdinalIgnoreCase)) { exists = true; break; }
        }
        if (exists) return;
        using var alter = c.CreateCommand();
        alter.CommandText = $"ALTER TABLE {table} ADD COLUMN {column} {ddl}";
        alter.ExecuteNonQuery();
    }

    // ---------- Projets ----------

    /// <summary>
    /// Projets avec total du temps. Si une période est fournie, seules les sessions
    /// DÉMARRÉES dans [fromUtc, toUtc) sont comptées (attribution à la date de début).
    /// </summary>
    public List<Project> GetProjects(DateTime? fromUtc = null, DateTime? toUtc = null)
    {
        var list = new List<Project>();
        using var c = Open();
        using var cmd = c.CreateCommand();

        var join = "LEFT JOIN sessions s ON s.project_id = p.id";
        if (fromUtc is not null) { join += " AND s.start_utc >= $from"; cmd.Parameters.AddWithValue("$from", Iso(fromUtc.Value)); }
        if (toUtc is not null) { join += " AND s.start_utc < $to"; cmd.Parameters.AddWithValue("$to", Iso(toUtc.Value)); }

        cmd.CommandText = $"""
            SELECT p.id, p.name, p.hourly_rate, p.auto_processes, p.auto_title,
                   p.budget_hours, p.budget_amount, p.rounding_minutes,
                   p.client_name, p.client_address, p.client_siret, p.client_vat, p.client_email,
                   p.order_ref, p.quote_ref, p.client_id,
                   COALESCE(SUM({DurExpr}), 0) AS total_seconds
            FROM projects p
            {join}
            GROUP BY p.id, p.name, p.hourly_rate, p.auto_processes, p.auto_title, p.budget_hours, p.budget_amount, p.rounding_minutes,
                     p.client_name, p.client_address, p.client_siret, p.client_vat, p.client_email,
                     p.order_ref, p.quote_ref, p.client_id
            ORDER BY p.name COLLATE NOCASE;
            """;
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new Project
            {
                Id = r.GetInt32(0),
                Name = r.GetString(1),
                HourlyRate = (decimal)r.GetDouble(2),
                AutoProcesses = r.IsDBNull(3) ? null : r.GetString(3),
                AutoTitle = r.IsDBNull(4) ? null : r.GetString(4),
                BudgetHours = r.IsDBNull(5) ? null : r.GetDouble(5),
                BudgetAmount = r.IsDBNull(6) ? null : (decimal)r.GetDouble(6),
                RoundingMinutes = r.GetInt32(7),
                ClientName = r.IsDBNull(8) ? null : r.GetString(8),
                ClientAddress = r.IsDBNull(9) ? null : r.GetString(9),
                ClientSiret = r.IsDBNull(10) ? null : r.GetString(10),
                ClientVat = r.IsDBNull(11) ? null : r.GetString(11),
                ClientEmail = r.IsDBNull(12) ? null : r.GetString(12),
                OrderRef = r.IsDBNull(13) ? null : r.GetString(13),
                QuoteRef = r.IsDBNull(14) ? null : r.GetString(14),
                ClientId = r.IsDBNull(15) ? null : r.GetString(15),
                TotalSeconds = r.GetInt64(16)
            });
        }
        return list;
    }

    public int AddProject(Project p)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            INSERT INTO projects(name, hourly_rate, auto_processes, auto_title, budget_hours, budget_amount, rounding_minutes,
                                 client_name, client_address, client_siret, client_vat, client_email,
                                 order_ref, quote_ref, client_id)
            VALUES ($n,$r,$ap,$at,$b,$ba,$rm,$cn,$ca,$cs,$cv,$ce,$or,$qr,$cid);
            SELECT last_insert_rowid();
            """;
        BindProject(cmd, p);
        return (int)(long)cmd.ExecuteScalar()!;
    }

    public void UpdateProject(Project p)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            UPDATE projects SET name=$n, hourly_rate=$r, auto_processes=$ap, auto_title=$at,
                   budget_hours=$b, budget_amount=$ba, rounding_minutes=$rm,
                   client_name=$cn, client_address=$ca, client_siret=$cs, client_vat=$cv, client_email=$ce,
                   order_ref=$or, quote_ref=$qr, client_id=$cid
            WHERE id=$id
            """;
        BindProject(cmd, p);
        cmd.Parameters.AddWithValue("$id", p.Id);
        cmd.ExecuteNonQuery();
    }

    private static void BindProject(SqliteCommand cmd, Project p)
    {
        cmd.Parameters.AddWithValue("$n", p.Name);
        cmd.Parameters.AddWithValue("$r", (double)p.HourlyRate);
        cmd.Parameters.AddWithValue("$ap", (object?)p.AutoProcesses ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$at", (object?)p.AutoTitle ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$b", p.BudgetHours is null ? DBNull.Value : p.BudgetHours.Value);
        cmd.Parameters.AddWithValue("$ba", p.BudgetAmount is null ? DBNull.Value : (double)p.BudgetAmount.Value);
        cmd.Parameters.AddWithValue("$rm", p.RoundingMinutes);
        cmd.Parameters.AddWithValue("$cn", (object?)p.ClientName ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$ca", (object?)p.ClientAddress ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$cs", (object?)p.ClientSiret ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$cv", (object?)p.ClientVat ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$ce", (object?)p.ClientEmail ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$or", (object?)p.OrderRef ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$qr", (object?)p.QuoteRef ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$cid", (object?)p.ClientId ?? DBNull.Value);
    }

    public void DeleteProject(int projectId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            DELETE FROM invoice_lines WHERE invoice_id IN (SELECT id FROM invoices WHERE project_id=$id);
            DELETE FROM sessions WHERE project_id=$id;
            DELETE FROM tasks WHERE project_id=$id;
            DELETE FROM invoices WHERE project_id=$id;
            DELETE FROM projects WHERE id=$id;
            """;
        cmd.Parameters.AddWithValue("$id", projectId);
        cmd.ExecuteNonQuery();
    }

    // ---------- Sous-tâches ----------

    public List<ProjectTask> GetTasks(int projectId)
    {
        var list = new List<ProjectTask>();
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = $"""
            SELECT t.id, t.project_id, t.name, t.done,
                   COALESCE((SELECT SUM({DurExpr}) FROM sessions s WHERE s.task_id = t.id), 0)
            FROM tasks t
            WHERE t.project_id = $p
            ORDER BY t.done, t.name COLLATE NOCASE;
            """;
        cmd.Parameters.AddWithValue("$p", projectId);
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new ProjectTask
            {
                Id = r.GetInt32(0),
                ProjectId = r.GetInt32(1),
                Name = r.GetString(2),
                Done = r.GetInt32(3) != 0,
                TotalSeconds = r.GetInt64(4)
            });
        }
        return list;
    }

    public int AddTask(int projectId, string name)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO tasks(project_id, name) VALUES ($p,$n); SELECT last_insert_rowid();";
        cmd.Parameters.AddWithValue("$p", projectId);
        cmd.Parameters.AddWithValue("$n", name);
        return (int)(long)cmd.ExecuteScalar()!;
    }

    public void UpdateTask(ProjectTask t)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "UPDATE tasks SET name=$n, done=$d WHERE id=$id";
        cmd.Parameters.AddWithValue("$n", t.Name);
        cmd.Parameters.AddWithValue("$d", t.Done ? 1 : 0);
        cmd.Parameters.AddWithValue("$id", t.Id);
        cmd.ExecuteNonQuery();
    }

    public void DeleteTask(int taskId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        // Les sessions liées gardent leur temps mais perdent la référence.
        cmd.CommandText = "UPDATE sessions SET task_id=NULL WHERE task_id=$id; DELETE FROM tasks WHERE id=$id;";
        cmd.Parameters.AddWithValue("$id", taskId);
        cmd.ExecuteNonQuery();
    }

    // ---------- Sessions ----------

    /// <summary>Démarre une session et retourne son id. StartUtc = maintenant.</summary>
    public int StartSession(int projectId, SessionSource source, int? taskId = null)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "INSERT INTO sessions(project_id, task_id, start_utc, source) VALUES ($p,$t,$s,$src); SELECT last_insert_rowid();";
        cmd.Parameters.AddWithValue("$p", projectId);
        cmd.Parameters.AddWithValue("$t", (object?)taskId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$s", Iso(DateTime.UtcNow));
        cmd.Parameters.AddWithValue("$src", (int)source);
        return (int)(long)cmd.ExecuteScalar()!;
    }

    public void StopSession(int sessionId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "UPDATE sessions SET end_utc=$e WHERE id=$id AND end_utc IS NULL";
        cmd.Parameters.AddWithValue("$e", Iso(DateTime.UtcNow));
        cmd.Parameters.AddWithValue("$id", sessionId);
        cmd.ExecuteNonQuery();
    }

    /// <summary>Ferme toute session restée ouverte (ex. après un crash). Utile au démarrage.</summary>
    public void CloseDanglingSessions()
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "UPDATE sessions SET end_utc=$e WHERE end_utc IS NULL";
        cmd.Parameters.AddWithValue("$e", Iso(DateTime.UtcNow));
        cmd.ExecuteNonQuery();
    }

    /// <summary>Ajoute une session saisie manuellement (début/fin connus). Retourne son id.</summary>
    public int AddManualSession(int projectId, DateTime startUtc, DateTime? endUtc, string? note, int? taskId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            INSERT INTO sessions(project_id, task_id, start_utc, end_utc, source, note)
            VALUES ($p,$t,$s,$e,$src,$note);
            SELECT last_insert_rowid();
            """;
        cmd.Parameters.AddWithValue("$p", projectId);
        cmd.Parameters.AddWithValue("$t", (object?)taskId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$s", Iso(startUtc));
        cmd.Parameters.AddWithValue("$e", endUtc is null ? DBNull.Value : Iso(endUtc.Value));
        cmd.Parameters.AddWithValue("$src", (int)SessionSource.Manual);
        cmd.Parameters.AddWithValue("$note", (object?)note ?? DBNull.Value);
        return (int)(long)cmd.ExecuteScalar()!;
    }

    public void UpdateSession(int sessionId, DateTime startUtc, DateTime? endUtc, string? note, int? taskId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "UPDATE sessions SET task_id=$t, start_utc=$s, end_utc=$e, note=$note WHERE id=$id";
        cmd.Parameters.AddWithValue("$t", (object?)taskId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$s", Iso(startUtc));
        cmd.Parameters.AddWithValue("$e", endUtc is null ? DBNull.Value : Iso(endUtc.Value));
        cmd.Parameters.AddWithValue("$note", (object?)note ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$id", sessionId);
        cmd.ExecuteNonQuery();
    }

    /// <summary>
    /// Sessions, filtrées éventuellement par projet et période (date de début).
    /// Si <paramref name="uninvoicedOnly"/> est vrai, seules les sessions pas encore
    /// facturées sont renvoyées (utile pour construire une nouvelle facture).
    /// </summary>
    public List<TimeSession> GetSessions(int? projectId = null, DateTime? fromUtc = null, DateTime? toUtc = null,
        bool uninvoicedOnly = false)
    {
        var list = new List<TimeSession>();
        using var c = Open();
        using var cmd = c.CreateCommand();

        var where = new List<string>();
        if (projectId is not null) { where.Add("project_id=$p"); cmd.Parameters.AddWithValue("$p", projectId); }
        if (fromUtc is not null) { where.Add("start_utc>=$from"); cmd.Parameters.AddWithValue("$from", Iso(fromUtc.Value)); }
        if (toUtc is not null) { where.Add("start_utc<$to"); cmd.Parameters.AddWithValue("$to", Iso(toUtc.Value)); }
        if (uninvoicedOnly) where.Add("billing_doc IS NULL");

        cmd.CommandText = "SELECT id, project_id, task_id, start_utc, end_utc, source, note, billing_doc FROM sessions"
            + (where.Count > 0 ? " WHERE " + string.Join(" AND ", where) : "")
            + " ORDER BY start_utc DESC";

        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new TimeSession
            {
                Id = r.GetInt32(0),
                ProjectId = r.GetInt32(1),
                TaskId = r.IsDBNull(2) ? null : r.GetInt32(2),
                StartUtc = ParseUtc(r.GetString(3)),
                EndUtc = r.IsDBNull(4) ? null : ParseUtc(r.GetString(4)),
                Source = (SessionSource)r.GetInt32(5),
                Note = r.IsDBNull(6) ? null : r.GetString(6),
                BillingDoc = r.IsDBNull(7) ? null : r.GetString(7)
            });
        }
        return list;
    }

    public void DeleteSession(int sessionId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "DELETE FROM sessions WHERE id=$id";
        cmd.Parameters.AddWithValue("$id", sessionId);
        cmd.ExecuteNonQuery();
    }

    // ---------- Facturation (outil intégré) ----------

    /// <summary>Données de l'outil de facturation (JSON), ou null si jamais enregistrées.</summary>
    public string? GetBillingStore()
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT json FROM billing_store WHERE id=1";
        return cmd.ExecuteScalar() as string;
    }

    /// <summary>
    /// Remplace uniquement le JSON de la facturation, sans toucher aux sessions facturées
    /// (utilisé par la migration qui crée des fiches clients depuis les projets).
    /// </summary>
    public void SetBillingStoreJson(string json)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            INSERT INTO billing_store(id, json, updated_utc) VALUES (1, $j, $u)
            ON CONFLICT(id) DO UPDATE SET json=excluded.json, updated_utc=excluded.updated_utc;
            """;
        cmd.Parameters.AddWithValue("$j", json);
        cmd.Parameters.AddWithValue("$u", Iso(DateTime.UtcNow));
        cmd.ExecuteNonQuery();
    }

    /// <summary>
    /// Enregistre les données de facturation et, dans la même transaction, marque les
    /// sessions reprises dans une facture (colonne billing_doc). Les autres sont libérées.
    /// </summary>
    public void SaveBillingStore(string json, IReadOnlyDictionary<int, string> billedSessions)
    {
        using var c = Open();
        using var tx = c.BeginTransaction();
        using (var cmd = c.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO billing_store(id, json, updated_utc) VALUES (1, $j, $u)
                ON CONFLICT(id) DO UPDATE SET json=excluded.json, updated_utc=excluded.updated_utc;
                UPDATE sessions SET billing_doc=NULL WHERE billing_doc IS NOT NULL;
                """;
            cmd.Parameters.AddWithValue("$j", json);
            cmd.Parameters.AddWithValue("$u", Iso(DateTime.UtcNow));
            cmd.ExecuteNonQuery();
        }
        if (billedSessions.Count > 0)
        {
            using var upd = c.CreateCommand();
            upd.Transaction = tx;
            upd.CommandText = "UPDATE sessions SET billing_doc=$d WHERE id=$id";
            var pd = upd.Parameters.Add("$d", SqliteType.Text);
            var pid = upd.Parameters.Add("$id", SqliteType.Integer);
            foreach (var (id, doc) in billedSessions)
            {
                pd.Value = doc;
                pid.Value = id;
                upd.ExecuteNonQuery();
            }
        }
        tx.Commit();
    }

    /// <summary>
    /// Contenu brut d'une table (projets, tâches, sessions, réglages) pour l'outil de
    /// facturation. Le nom de table vient toujours du code, jamais de l'interface.
    /// </summary>
    public List<Dictionary<string, object?>> ReadTable(string table)
    {
        if (table is not ("projects" or "tasks" or "sessions" or "settings"))
            throw new ArgumentException("Table non autorisée : " + table);
        var list = new List<Dictionary<string, object?>>();
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = $"SELECT * FROM {table}";
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var row = new Dictionary<string, object?>(r.FieldCount);
            for (int i = 0; i < r.FieldCount; i++)
                row[r.GetName(i)] = r.IsDBNull(i) ? null : r.GetValue(i) is byte[] ? null : r.GetValue(i);
            list.Add(row);
        }
        return list;
    }

    // ---------- Réglages (clé/valeur) ----------

    public string? GetSetting(string key)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT value FROM settings WHERE key=$k";
        cmd.Parameters.AddWithValue("$k", key);
        return cmd.ExecuteScalar() as string;
    }

    public void SetSetting(string key, string? value)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = """
            INSERT INTO settings(key, value) VALUES ($k,$v)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value
            """;
        cmd.Parameters.AddWithValue("$k", key);
        cmd.Parameters.AddWithValue("$v", (object?)value ?? DBNull.Value);
        cmd.ExecuteNonQuery();
    }

    // ---------- Sauvegarde / restauration ----------

    /// <summary>Copie la base vers un fichier de sauvegarde.</summary>
    public void Backup(string destPath)
    {
        using (var c = Open()) // force un checkpoint éventuel avant la copie
        using (var cmd = c.CreateCommand())
        {
            cmd.CommandText = "PRAGMA wal_checkpoint(TRUNCATE);";
            try { cmd.ExecuteNonQuery(); } catch { /* journal DELETE : rien à faire */ }
        }
        File.Copy(DbPath, destPath, overwrite: true);
    }

    /// <summary>Remplace la base courante par une sauvegarde. Aucune connexion ne doit être active.</summary>
    public void Restore(string srcPath)
    {
        File.Copy(srcPath, DbPath, overwrite: true);
    }

    // Format compris de façon fiable par les fonctions date de SQLite (julianday).
    // Stocké en UTC, sans fraction de seconde (précision suffisante pour du suivi de temps).
    private const string Fmt = "yyyy-MM-dd HH:mm:ss";

    private static string Iso(DateTime utc) => utc.ToString(Fmt, CultureInfo.InvariantCulture);

    private static DateTime ParseUtc(string s) =>
        DateTime.SpecifyKind(
            DateTime.ParseExact(s, Fmt, CultureInfo.InvariantCulture, DateTimeStyles.None),
            DateTimeKind.Utc);
}
