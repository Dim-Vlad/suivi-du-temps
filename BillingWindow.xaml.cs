using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;
using TimeTracker.Data;
using TimeTracker.Services;

namespace TimeTracker;

/// <summary>
/// Fenêtre « Facturation » : l'outil web de devis / factures / avoirs (dossier Facturation,
/// embarqué dans l'exe) affiché dans WebView2. Ses données sont enregistrées dans la base
/// de Suivi du temps (table billing_store), et il lit directement les heures des projets.
///
/// Échanges JS ↔ C# : la page envoie {id, method, params} par chrome.webview.postMessage,
/// la fenêtre répond {id, result} ou {id, error}.
/// </summary>
public partial class BillingWindow : Window
{
    // Origine virtuelle de la page : les fichiers sont servis depuis les ressources de l'exe.
    private const string Host = "facturation.suivitemps";
    private const string Origin = "https://" + Host + "/";

    private readonly Repository _repo;
    private bool _flushed;
    private bool _pageReady;
    private int? _pendingProject;

    /// <summary>Levé après chaque enregistrement (les sessions facturées ont pu changer).</summary>
    public event Action? BillingSaved;

    public BillingWindow(Repository repo)
    {
        _repo = repo;
        InitializeComponent();
        // Fenêtre normale (pas plein écran) : 90 % de l'espace de travail, au plus 1440 × 960.
        var area = SystemParameters.WorkArea;
        Width = Math.Max(MinWidth, Math.Min(1440, area.Width * 0.9));
        Height = Math.Max(MinHeight, Math.Min(960, area.Height * 0.9));
        SourceInitialized += (_, _) => ApplyTitleBar(ThemeManager.Current);
        Loaded += async (_, _) => await InitWebAsync();
        Closing += OnClosing;
        ThemeManager.Changed += ApplyTheme;
        Closed += (_, _) => ThemeManager.Changed -= ApplyTheme;
    }

    /// <summary>La page suit le thème de l'application (clair / sombre), et non celui de Windows.</summary>
    private void ApplyTheme(ThemeManager.Theme theme)
    {
        var dark = theme == ThemeManager.Theme.Dark;
        ApplyTitleBar(theme);
        Background = new System.Windows.Media.SolidColorBrush(dark
            ? System.Windows.Media.Color.FromRgb(0x13, 0x14, 0x1F)
            : System.Windows.Media.Color.FromRgb(0xEF, 0xF1, 0xF5));
        Web.DefaultBackgroundColor = dark
            ? System.Drawing.Color.FromArgb(0x13, 0x14, 0x1F)
            : System.Drawing.Color.FromArgb(0xEF, 0xF1, 0xF5);
        if (Web.CoreWebView2 is { } core)
            core.Profile.PreferredColorScheme = dark
                ? CoreWebView2PreferredColorScheme.Dark
                : CoreWebView2PreferredColorScheme.Light;
    }

    /// <summary>Barre de titre de la couleur du bandeau de la page (--panel / --ink de styles.css) : un seul bloc.</summary>
    private void ApplyTitleBar(ThemeManager.Theme theme)
    {
        var dark = theme == ThemeManager.Theme.Dark;
        TitleBar.Apply(this,
            dark ? System.Windows.Media.Color.FromRgb(0x1B, 0x1D, 0x2B) : System.Windows.Media.Color.FromRgb(0xFF, 0xFF, 0xFF),
            dark ? System.Windows.Media.Color.FromRgb(0xE8, 0xEA, 0xF2) : System.Windows.Media.Color.FromRgb(0x1D, 0x1F, 0x3B));
    }

    private async Task InitWebAsync()
    {
        try
        {
            var dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SuiviTemps", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, dataDir);
            await Web.EnsureCoreWebView2Async(env);

            var core = Web.CoreWebView2;
            ApplyTheme(ThemeManager.Current);
            core.Settings.AreDevToolsEnabled = Debugger.IsAttached;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = true;
            core.Settings.IsZoomControlEnabled = true;

            core.AddWebResourceRequestedFilter(Origin + "*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += ServeEmbeddedFile;
            core.WebMessageReceived += OnWebMessage;
            core.NewWindowRequested += (_, e) =>
            {
                // Liens externes (site, mail…) : navigateur par défaut, pas de nouvelle fenêtre WebView.
                e.Handled = true;
                OpenExternal(e.Uri);
            };
            core.NavigationStarting += (_, e) =>
            {
                if (!e.Uri.StartsWith(Origin, StringComparison.OrdinalIgnoreCase))
                {
                    e.Cancel = true;
                    OpenExternal(e.Uri);
                }
            };
            core.NavigationCompleted += (_, _) =>
            {
                LoadingText.Visibility = Visibility.Collapsed;
                Web.Visibility = Visibility.Visible;
                _pageReady = true;
                if (_pendingProject is { } pid) { _pendingProject = null; BillProject(pid); }
            };
            core.Navigate(Origin + "index.html");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            LoadingText.Text = "Le composant Microsoft Edge WebView2 est introuvable.\n" +
                               "Installez « WebView2 Runtime » (gratuit, Microsoft) puis rouvrez la facturation.";
        }
        catch (Exception ex)
        {
            LoadingText.Text = "Impossible d'ouvrir la facturation :\n" + ex.Message;
        }
    }

    /// <summary>Affiche l'import des heures non facturées du projet (Suivi du temps → facture).</summary>
    public void BillProject(int projectId)
    {
        if (!_pageReady) { _pendingProject = projectId; return; }
        _ = Web.CoreWebView2.ExecuteScriptAsync($"window.DGBilling && window.DGBilling.billProject({projectId})");
    }

    // ---------------- Fichiers de la page (ressources embarquées) ----------------

    private void ServeEmbeddedFile(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var path = new Uri(e.Request.Uri).AbsolutePath.TrimStart('/');
        if (path.Length == 0) path = "index.html";
        var stream = OpenResource(Uri.UnescapeDataString(path));
        var env = Web.CoreWebView2.Environment;
        e.Response = stream is null
            ? env.CreateWebResourceResponse(null, 404, "Not Found", "")
            : env.CreateWebResourceResponse(stream, 200, "OK",
                "Content-Type: " + MimeOf(path) + "\r\nCache-Control: no-store");
    }

    private static Stream? OpenResource(string relPath)
    {
        // Le nom logique est « web/js/app.js » ; selon l'outil de build le séparateur
        // de dossier peut être « \ » : on accepte les deux.
        var asm = Assembly.GetExecutingAssembly();
        var wanted = "web/" + relPath.Replace('\\', '/');
        var name = asm.GetManifestResourceNames()
            .FirstOrDefault(n => string.Equals(n.Replace('\\', '/'), wanted, StringComparison.OrdinalIgnoreCase));
        return name is null ? null : asm.GetManifestResourceStream(name);
    }

    private static string MimeOf(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".html" => "text/html; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".js" => "text/javascript; charset=utf-8",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".svg" => "image/svg+xml",
        ".ico" => "image/x-icon",
        ".json" => "application/json",
        _ => "application/octet-stream"
    };

    // ---------------- Pont JS ↔ C# ----------------

    private async void OnWebMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(Origin, StringComparison.OrdinalIgnoreCase)) return;

        JsonNode? id = null;
        try
        {
            var msg = JsonNode.Parse(e.WebMessageAsJson)!.AsObject();
            id = msg["id"]?.DeepClone();
            var method = (string?)msg["method"] ?? "";
            var p = msg["params"] as JsonObject ?? new JsonObject();

            object? result = method switch
            {
                "loadStore" => _repo.GetBillingStore(),
                "saveStore" => SaveStore(p),
                "getTimeData" => GetTimeData(),
                "savePdf" => await SavePdfAsync((string?)p["title"] ?? "document", (string?)p["xml"]),
                "openExternal" => OpenExternal((string?)p["url"]),
                "saveFile" => SaveFile(p),
                "archivePdf" => await ArchivePdfAsync((string?)p["title"] ?? "document", (string?)p["year"] ?? "", (string?)p["xml"]),
                "backupInfo" => BackupInfo(),
                "backupNow" => BackupNowRpc(),
                "openFolder" => OpenFolder((string?)p["kind"]),
                "chooseFolder" => ChooseFolder((string?)p["kind"]),
                "resetFolder" => ResetFolder((string?)p["kind"]),
                "sheetPost" => await SheetPostAsync((string?)p["url"], (string?)p["body"]),
                _ => throw new InvalidOperationException("Méthode inconnue : " + method)
            };
            Reply(new JsonObject { ["id"] = id, ["result"] = JsonSerializer.SerializeToNode(result) });
        }
        catch (Exception ex)
        {
            Reply(new JsonObject { ["id"] = id, ["error"] = ex.Message });
        }
    }

    private void Reply(JsonObject msg)
    {
        try { Web.CoreWebView2?.PostWebMessageAsJson(msg.ToJsonString()); }
        catch { /* fenêtre en cours de fermeture */ }
    }

    /// <summary>params : { json: "...", sessions: { "12": "F2026-001", ... } }</summary>
    private bool SaveStore(JsonObject p)
    {
        var json = (string?)p["json"] ?? throw new ArgumentException("Données manquantes.");
        var billed = new Dictionary<int, string>();
        if (p["sessions"] is JsonObject map)
            foreach (var (k, v) in map)
                if (int.TryParse(k, out var sid)) billed[sid] = (string?)v ?? "brouillon";

        _repo.SaveBillingStore(json, billed);
        BillingSaved?.Invoke();
        return true;
    }

    private object GetTimeData()
    {
        var settings = new Dictionary<string, string?>();
        foreach (var row in _repo.ReadTable("settings"))
            if (row["key"] is string k) settings[k] = row["value"]?.ToString();

        // Le logo des réglages est un chemin de fichier : la page ne peut pas le lire, on l'envoie en data URL.
        string? logo = null;
        if (settings.TryGetValue(SettingKeys.CompanyLogo, out var logoPath) && !string.IsNullOrWhiteSpace(logoPath) && File.Exists(logoPath))
        {
            try
            {
                var ext = Path.GetExtension(logoPath).ToLowerInvariant();
                var mime = ext is ".jpg" or ".jpeg" ? "image/jpeg" : "image/png";
                logo = $"data:{mime};base64," + Convert.ToBase64String(File.ReadAllBytes(logoPath));
            }
            catch { /* logo illisible : ignoré */ }
        }

        return new
        {
            projects = _repo.ReadTable("projects"),
            tasks = _repo.ReadTable("tasks"),
            sessions = _repo.ReadTable("sessions"),
            settings,
            logo
        };
    }

    /// <summary>xml : facture électronique (CII) à joindre ; le PDF devient alors un Factur-X (PDF/A-3).</summary>
    private async Task<string?> SavePdfAsync(string title, string? xml)
    {
        var safe = string.Concat(title.Split(Path.GetInvalidFileNameChars())).Trim();
        var dlg = new SaveFileDialog
        {
            Filter = "PDF (*.pdf)|*.pdf",
            FileName = (safe.Length > 0 ? safe : "document") + ".pdf",
            InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
        };
        if (dlg.ShowDialog(this) != true) return null;

        await PrintA4Async(dlg.FileName, title, xml);
        OpenExternal(dlg.FileName);
        return dlg.FileName;
    }

    /// <summary>Le document affiché, imprimé en PDF A4 sans marges ni en-têtes du navigateur.</summary>
    private async Task PrintA4Async(string path, string title, string? xml)
    {
        var ps = Web.CoreWebView2.Environment.CreatePrintSettings();
        ps.ShouldPrintBackgrounds = true;
        ps.ShouldPrintHeaderAndFooter = false;
        ps.MarginTop = ps.MarginBottom = ps.MarginLeft = ps.MarginRight = 0;
        ps.PageWidth = 8.27;   // A4 en pouces
        ps.PageHeight = 11.69;
        var ok = await Web.CoreWebView2.PrintToPdfAsync(path, ps);
        if (!ok) throw new IOException("La création du PDF a échoué.");
        if (string.IsNullOrWhiteSpace(xml)) return;
        // En cas d'échec, le PDF simple reste en place (Convert n'écrit qu'à la fin).
        try { FacturXService.Convert(path, xml, title); }
        catch (Exception ex) { throw new IOException("FX:" + ex.Message, ex); }
    }

    /// <summary>Archive silencieuse du document émis : Documents\DG-Dev Gestion\Archives\AAAA\titre.pdf.</summary>
    private async Task<string> ArchivePdfAsync(string title, string year, string? xml)
    {
        var path = BackupService.ArchivePath(year, title);
        await PrintA4Async(path, title, xml);
        return path;
    }

    /// <summary>params : { name, text, filter } — fichier texte (CSV, JSON) choisi par l'utilisateur.</summary>
    private string? SaveFile(JsonObject p)
    {
        var name = string.Concat(((string?)p["name"] ?? "export.txt").Split(Path.GetInvalidFileNameChars())).Trim();
        var dlg = new SaveFileDialog
        {
            Filter = (string?)p["filter"] ?? "Tous les fichiers (*.*)|*.*",
            FileName = name,
            InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
        };
        if (dlg.ShowDialog(this) != true) return null;
        // BOM UTF-8 : Excel lit alors correctement les accents des CSV.
        File.WriteAllText(dlg.FileName, (string?)p["text"] ?? "", new System.Text.UTF8Encoding(true));
        return dlg.FileName;
    }

    private object BackupInfo() => new
    {
        backupDir = BackupService.BackupDir,
        archiveDir = BackupService.ArchiveDir,
        backupDefault = BackupService.BackupDir == BackupService.DefaultBackupDir,
        archiveDefault = BackupService.ArchiveDir == BackupService.DefaultArchiveDir,
        last = BackupService.LastBackup()?.ToString("yyyy-MM-ddTHH:mm:ss")
    };

    // La page enregistre d'abord ses données (save(true)) avant d'appeler backupNow.
    private string BackupNowRpc() => BackupService.BackupNow(_repo);

    // ---------------- Suivi financier : script Google (Apps Script) du fichier Google Sheet ----------------

    private static readonly HttpClient SheetHttp = new() { Timeout = TimeSpan.FromSeconds(40) };

    private static async Task<string> SheetPostAsync(string? url, string? body)
    {
        // Seule une application Web Apps Script est acceptée (adresse saisie dans les Réglages).
        if (url is null || !Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps || !uri.Host.Equals("script.google.com", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("adresse de script Google invalide");
        using var content = new StringContent(body ?? "{}", Encoding.UTF8, "text/plain");
        try
        {
            using var res = await SheetHttp.PostAsync(uri, content);
            if (!res.IsSuccessStatusCode) throw new InvalidOperationException("Google a répondu " + (int)res.StatusCode);
            return await res.Content.ReadAsStringAsync();
        }
        catch (HttpRequestException ex) { throw new InvalidOperationException("pas de connexion (" + ex.Message + ")"); }
        catch (TaskCanceledException) { throw new InvalidOperationException("délai dépassé"); }
    }

    /// <summary>Choix du dossier des sauvegardes ou des archives PDF ; renvoie le nouveau dossier, ou null si annulé.</summary>
    private string? ChooseFolder(string? kind)
    {
        var archives = kind == "archives";
        var dlg = new Microsoft.Win32.OpenFolderDialog
        {
            Title = archives ? "Dossier des archives PDF" : "Dossier des sauvegardes de la base",
            InitialDirectory = Directory.Exists(archives ? BackupService.ArchiveDir : BackupService.BackupDir)
                ? (archives ? BackupService.ArchiveDir : BackupService.BackupDir)
                : Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
        };
        if (dlg.ShowDialog(this) != true) return null;
        BackupService.SetFolder(_repo, archives ? "archives" : "backups", dlg.FolderName);
        return archives ? BackupService.ArchiveDir : BackupService.BackupDir;
    }

    private string ResetFolder(string? kind)
    {
        var archives = kind == "archives";
        BackupService.SetFolder(_repo, archives ? "archives" : "backups", null);
        return archives ? BackupService.ArchiveDir : BackupService.BackupDir;
    }

    private static bool OpenFolder(string? kind)
    {
        BackupService.OpenFolder(kind == "archives" ? BackupService.ArchiveDir : BackupService.BackupDir);
        return true;
    }

    private static bool OpenExternal(string? target)
    {
        if (string.IsNullOrWhiteSpace(target)) return false;
        // Seuls les liens web / mail et les fichiers PDF que l'on vient d'écrire sont ouverts.
        var isWeb = target.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
                    || target.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                    || target.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase);
        var isPdf = !isWeb && Path.IsPathRooted(target) && target.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase) && File.Exists(target);
        if (!isWeb && !isPdf) return false;
        try { Process.Start(new ProcessStartInfo(target) { UseShellExecute = true }); return true; }
        catch { return false; }
    }

    // ---------------- Fermeture : on enregistre ce qui est en attente ----------------

    private async void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_flushed || Web.CoreWebView2 is null) return;
        e.Cancel = true;
        _flushed = true;
        try
        {
            // DGBilling.flush() renvoie l'enregistrement en attente (ou null s'il n'y en a pas).
            var res = await Web.CoreWebView2.ExecuteScriptAsync("window.DGBilling ? window.DGBilling.flush() : null");
            if (JsonNode.Parse(res) is JsonObject pending) SaveStore(pending);
        }
        catch (Exception ex)
        {
            MessageDialog.Show("Les dernières modifications de facturation n'ont pas pu être enregistrées :\n" + ex.Message,
                "Facturation", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
        Close();
    }
}
