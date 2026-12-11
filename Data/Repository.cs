using System.Globalization;
using System.IO;
using Microsoft.Data.Sqlite;
using TimeTracker.Models;

namespace TimeTracker.Data;

/// <summary>
/// Accès SQLite. Base locale dans %APPDATA%\SuiviTemps\suivitemps.db.
/// </summary>
public class Repository
{
    private readonly string _connString;

    public string DbPath { get; }

    public Repository()
    {
        var dir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "SuiviTemps");
        Directory.CreateDirectory(dir);
        DbPath = Path.Combine(dir, "suivitemps.db");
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
        EnsureColumn(c, "sessions", "task_id", "INTEGER NULL");
        EnsureColumn(c, "sessions", "invoice_id", "INTEGER NULL");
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
                   p.order_ref, p.quote_ref,
                   COALESCE(SUM({DurExpr}), 0) AS total_seconds
            FROM projects p
            {join}
            GROUP BY p.id, p.name, p.hourly_rate, p.auto_processes, p.auto_title, p.budget_hours, p.budget_amount, p.rounding_minutes,
                     p.client_name, p.client_address, p.client_siret, p.client_vat, p.client_email,
                     p.order_ref, p.quote_ref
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
                TotalSeconds = r.GetInt64(15)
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
                                 order_ref, quote_ref)
            VALUES ($n,$r,$ap,$at,$b,$ba,$rm,$cn,$ca,$cs,$cv,$ce,$or,$qr);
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
                   order_ref=$or, quote_ref=$qr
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
        if (uninvoicedOnly) where.Add("invoice_id IS NULL");

        cmd.CommandText = "SELECT id, project_id, task_id, start_utc, end_utc, source, note, invoice_id FROM sessions"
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
                InvoiceId = r.IsDBNull(7) ? null : r.GetInt32(7)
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

    // ---------- Factures ----------

    /// <summary>Prochain numéro de facture pour l'année courante, ex. « 2026-001 ».</summary>
    public string NextInvoiceNumber()
    {
        var year = DateTime.Now.Year;
        using var c = Open();
        using var cmd = c.CreateCommand();
        // Tri par longueur PUIS alphabétique : suffixe zéro-complété sur ≥ 3 chiffres,
        // donc « 2026-1000 » l'emporte sur « 2026-999 » (garde-fou au-delà de 999/an).
        cmd.CommandText = "SELECT number FROM invoices WHERE number LIKE $pfx ORDER BY length(number) DESC, number DESC LIMIT 1";
        cmd.Parameters.AddWithValue("$pfx", year + "-%");
        var last = cmd.ExecuteScalar() as string;

        int next = 1;
        if (last is not null)
        {
            var dash = last.LastIndexOf('-');
            if (dash >= 0 && int.TryParse(last[(dash + 1)..], out var n)) next = n + 1;
        }
        return $"{year}-{next:000}";
    }

    /// <summary>
    /// Date de début de la première session du projet (UTC), ou null si le projet
    /// n'a encore aucune session. Sert de « date de création » pour la période de réalisation.
    /// </summary>
    public DateTime? GetProjectFirstSessionStartUtc(int projectId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT MIN(start_utc) FROM sessions WHERE project_id=$p";
        cmd.Parameters.AddWithValue("$p", projectId);
        var o = cmd.ExecuteScalar();
        return o is string s && !string.IsNullOrEmpty(s) ? ParseUtc(s) : null;
    }

    /// <summary>
    /// Crée une facture pour la période donnée ET marque comme facturées les sessions
    /// terminées, pas encore facturées, du projet sur cette période. Opération atomique.
    /// </summary>
    public Invoice CreateInvoiceAndMark(int projectId, string? periodLabel,
        DateTime? fromUtc, DateTime? toUtc, decimal total, string? pdfPath, bool draft = false)
    {
        using var c = Open();
        using var tx = c.BeginTransaction();

        // Un brouillon ne consomme PAS de numéro séquentiel (pas de trou dans la
        // numérotation si on l'annule) : le numéro est attribué à la finalisation.
        var number = draft ? "" : NextInvoiceNumberTx(c, tx);
        var status = draft ? "draft" : "issued";
        var createdUtc = DateTime.UtcNow;

        int id;
        using (var ins = c.CreateCommand())
        {
            ins.Transaction = tx;
            ins.CommandText = """
                INSERT INTO invoices(project_id, number, created_utc, period_label, from_utc, to_utc, total, pdf_path, status, paid_utc)
                VALUES ($p,$num,$c,$pl,$f,$t,$tot,$pdf,$st,NULL);
                SELECT last_insert_rowid();
                """;
            ins.Parameters.AddWithValue("$p", projectId);
            ins.Parameters.AddWithValue("$num", number);
            ins.Parameters.AddWithValue("$c", Iso(createdUtc));
            ins.Parameters.AddWithValue("$pl", (object?)periodLabel ?? DBNull.Value);
            ins.Parameters.AddWithValue("$f", fromUtc is null ? DBNull.Value : Iso(fromUtc.Value));
            ins.Parameters.AddWithValue("$t", toUtc is null ? DBNull.Value : Iso(toUtc.Value));
            ins.Parameters.AddWithValue("$tot", (double)total);
            ins.Parameters.AddWithValue("$pdf", (object?)pdfPath ?? DBNull.Value);
            ins.Parameters.AddWithValue("$st", status);
            id = (int)(long)ins.ExecuteScalar()!;
        }

        using (var upd = c.CreateCommand())
        {
            upd.Transaction = tx;
            var sql = "UPDATE sessions SET invoice_id=$id " +
                      "WHERE project_id=$p AND invoice_id IS NULL AND end_utc IS NOT NULL";
            upd.Parameters.AddWithValue("$id", id);
            upd.Parameters.AddWithValue("$p", projectId);
            if (fromUtc is not null) { sql += " AND start_utc>=$from"; upd.Parameters.AddWithValue("$from", Iso(fromUtc.Value)); }
            if (toUtc is not null) { sql += " AND start_utc<$to"; upd.Parameters.AddWithValue("$to", Iso(toUtc.Value)); }
            upd.CommandText = sql;
            upd.ExecuteNonQuery();
        }

        tx.Commit();
        return new Invoice
        {
            Id = id, ProjectId = projectId, Number = number, CreatedUtc = createdUtc,
            PeriodLabel = periodLabel, FromUtc = fromUtc, ToUtc = toUtc, Total = total, PdfPath = pdfPath,
            Status = status
        };
    }

    /// <summary>Stocke (ou remplace) en base la copie PDF d'une facture, pour pouvoir
    /// la rouvrir même si le fichier d'origine est déplacé ou supprimé.</summary>
    public void SaveInvoicePdf(int invoiceId, byte[] pdfBytes)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "UPDATE invoices SET pdf_blob=$blob WHERE id=$id";
        cmd.Parameters.AddWithValue("$blob", pdfBytes);
        cmd.Parameters.AddWithValue("$id", invoiceId);
        cmd.ExecuteNonQuery();
    }

    /// <summary>Renvoie la copie PDF stockée en base pour cette facture, ou null si aucune.</summary>
    public byte[]? GetInvoicePdf(int invoiceId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT pdf_blob FROM invoices WHERE id=$id";
        cmd.Parameters.AddWithValue("$id", invoiceId);
        var val = cmd.ExecuteScalar();
        return val is byte[] b && b.Length > 0 ? b : null;
    }

    /// <summary>
    /// Finalise un brouillon : lui attribue un numéro séquentiel (s'il n'en a pas),
    /// enregistre le chemin du PDF et son nouveau total, et passe le statut à « émise ».
    /// Renvoie la facture mise à jour. Opération atomique.
    /// </summary>
    public Invoice FinalizeInvoice(int invoiceId, decimal total, string? pdfPath)
    {
        using var c = Open();
        using var tx = c.BeginTransaction();

        string number;
        using (var cur = c.CreateCommand())
        {
            cur.Transaction = tx;
            cur.CommandText = "SELECT number FROM invoices WHERE id=$id";
            cur.Parameters.AddWithValue("$id", invoiceId);
            number = cur.ExecuteScalar() as string ?? "";
        }
        if (string.IsNullOrWhiteSpace(number)) number = NextInvoiceNumberTx(c, tx);

        using (var upd = c.CreateCommand())
        {
            upd.Transaction = tx;
            upd.CommandText =
                "UPDATE invoices SET number=$num, total=$tot, pdf_path=$pdf, status='issued' WHERE id=$id";
            upd.Parameters.AddWithValue("$num", number);
            upd.Parameters.AddWithValue("$tot", (double)total);
            upd.Parameters.AddWithValue("$pdf", (object?)pdfPath ?? DBNull.Value);
            upd.Parameters.AddWithValue("$id", invoiceId);
            upd.ExecuteNonQuery();
        }
        tx.Commit();

        return GetInvoice(invoiceId)!;
    }

    /// <summary>Une facture par id (ou null).</summary>
    public Invoice? GetInvoice(int invoiceId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText =
            "SELECT id, project_id, number, created_utc, period_label, from_utc, to_utc, total, pdf_path, status, paid_utc " +
            "FROM invoices WHERE id=$id";
        cmd.Parameters.AddWithValue("$id", invoiceId);
        using var r = cmd.ExecuteReader();
        return r.Read() ? ReadInvoice(r) : null;
    }

    /// <summary>Marque une facture payée (avec la date) ou la repasse à « émise ».</summary>
    public void SetInvoicePaid(int invoiceId, bool paid)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = paid
            ? "UPDATE invoices SET status='paid', paid_utc=$d WHERE id=$id"
            : "UPDATE invoices SET status='issued', paid_utc=NULL WHERE id=$id";
        if (paid) cmd.Parameters.AddWithValue("$d", Iso(DateTime.UtcNow));
        cmd.Parameters.AddWithValue("$id", invoiceId);
        cmd.ExecuteNonQuery();
    }

    // Variante transactionnelle de NextInvoiceNumber (lit dans la même connexion/transaction).
    private static string NextInvoiceNumberTx(SqliteConnection c, SqliteTransaction tx)
    {
        var year = DateTime.Now.Year;
        using var cmd = c.CreateCommand();
        cmd.Transaction = tx;
        // Tri par longueur PUIS alphabétique : suffixe zéro-complété sur ≥ 3 chiffres,
        // donc « 2026-1000 » l'emporte sur « 2026-999 » (garde-fou au-delà de 999/an).
        cmd.CommandText = "SELECT number FROM invoices WHERE number LIKE $pfx ORDER BY length(number) DESC, number DESC LIMIT 1";
        cmd.Parameters.AddWithValue("$pfx", year + "-%");
        var last = cmd.ExecuteScalar() as string;

        int next = 1;
        if (last is not null)
        {
            var dash = last.LastIndexOf('-');
            if (dash >= 0 && int.TryParse(last[(dash + 1)..], out var n)) next = n + 1;
        }
        return $"{year}-{next:000}";
    }

    /// <summary>Factures émises, éventuellement filtrées par projet (plus récentes d'abord).</summary>
    public List<Invoice> GetInvoices(int? projectId = null)
    {
        var list = new List<Invoice>();
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText =
            "SELECT id, project_id, number, created_utc, period_label, from_utc, to_utc, total, pdf_path, status, paid_utc FROM invoices"
            + (projectId is not null ? " WHERE project_id=$p" : "")
            + " ORDER BY created_utc DESC, id DESC";
        if (projectId is not null) cmd.Parameters.AddWithValue("$p", projectId);

        using var r = cmd.ExecuteReader();
        while (r.Read()) list.Add(ReadInvoice(r));
        return list;
    }

    // Lecture d'une ligne de facture (colonnes dans l'ordre : id..paid_utc).
    private static Invoice ReadInvoice(SqliteDataReader r) => new()
    {
        Id = r.GetInt32(0),
        ProjectId = r.GetInt32(1),
        Number = r.GetString(2),
        CreatedUtc = ParseUtc(r.GetString(3)),
        PeriodLabel = r.IsDBNull(4) ? null : r.GetString(4),
        FromUtc = r.IsDBNull(5) ? null : ParseUtc(r.GetString(5)),
        ToUtc = r.IsDBNull(6) ? null : ParseUtc(r.GetString(6)),
        Total = (decimal)r.GetDouble(7),
        PdfPath = r.IsDBNull(8) ? null : r.GetString(8),
        Status = r.IsDBNull(9) ? "issued" : r.GetString(9),
        PaidUtc = r.IsDBNull(10) ? null : ParseUtc(r.GetString(10))
    };

    /// <summary>
    /// Annule une facture : re-libère ses sessions (invoice_id = NULL) puis supprime
    /// l'enregistrement. Le temps redevient facturable. Opération atomique.
    /// </summary>
    public void CancelInvoice(int invoiceId)
    {
        using var c = Open();
        using var tx = c.BeginTransaction();
        using (var free = c.CreateCommand())
        {
            free.Transaction = tx;
            free.CommandText = "UPDATE sessions SET invoice_id=NULL WHERE invoice_id=$id";
            free.Parameters.AddWithValue("$id", invoiceId);
            free.ExecuteNonQuery();
        }
        using (var del = c.CreateCommand())
        {
            del.Transaction = tx;
            del.CommandText = "DELETE FROM invoice_lines WHERE invoice_id=$id; DELETE FROM invoices WHERE id=$id;";
            del.Parameters.AddWithValue("$id", invoiceId);
            del.ExecuteNonQuery();
        }
        tx.Commit();
    }

    /// <summary>Remplace les lignes enregistrées d'une facture. Opération atomique.</summary>
    public void ReplaceInvoiceLines(int invoiceId, IReadOnlyList<InvoiceLine> lines)
    {
        using var c = Open();
        using var tx = c.BeginTransaction();
        using (var del = c.CreateCommand())
        {
            del.Transaction = tx;
            del.CommandText = "DELETE FROM invoice_lines WHERE invoice_id=$id";
            del.Parameters.AddWithValue("$id", invoiceId);
            del.ExecuteNonQuery();
        }
        int sort = 0;
        foreach (var l in lines)
        {
            using var ins = c.CreateCommand();
            ins.Transaction = tx;
            ins.CommandText = """
                INSERT INTO invoice_lines(invoice_id, description, sub_description, real_hours, billed_hours, rate, vat_rate, sort)
                VALUES ($i,$d,$sd,$rh,$bh,$r,$vr,$s);
                """;
            ins.Parameters.AddWithValue("$i", invoiceId);
            ins.Parameters.AddWithValue("$d", l.Description);
            ins.Parameters.AddWithValue("$sd", (object?)l.SubDescription ?? System.DBNull.Value);
            ins.Parameters.AddWithValue("$rh", l.RealHours);
            ins.Parameters.AddWithValue("$bh", l.BilledHours);
            ins.Parameters.AddWithValue("$r", (double)l.Rate);
            ins.Parameters.AddWithValue("$vr", (double)l.VatRate);
            ins.Parameters.AddWithValue("$s", sort++);
            ins.ExecuteNonQuery();
        }
        tx.Commit();
    }

    /// <summary>Lignes enregistrées d'une facture (dans l'ordre d'origine).</summary>
    public List<InvoiceLine> GetInvoiceLines(int invoiceId)
    {
        var list = new List<InvoiceLine>();
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText =
            "SELECT id, invoice_id, description, real_hours, billed_hours, rate, sort, sub_description, vat_rate " +
            "FROM invoice_lines WHERE invoice_id=$id ORDER BY sort, id";
        cmd.Parameters.AddWithValue("$id", invoiceId);
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            list.Add(new InvoiceLine
            {
                Id = r.GetInt32(0),
                InvoiceId = r.GetInt32(1),
                Description = r.GetString(2),
                RealHours = r.GetDouble(3),
                BilledHours = r.GetDouble(4),
                Rate = (decimal)r.GetDouble(5),
                Sort = r.GetInt32(6),
                SubDescription = r.IsDBNull(7) ? null : r.GetString(7),
                VatRate = (decimal)r.GetDouble(8)
            });
        }
        return list;
    }

    /// <summary>Repasse une facture en brouillon (annule la finalisation du PDF).</summary>
    public void RevertInvoiceToDraft(int invoiceId)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "UPDATE invoices SET status='draft', number='', pdf_path=NULL WHERE id=$id";
        cmd.Parameters.AddWithValue("$id", invoiceId);
        cmd.ExecuteNonQuery();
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
