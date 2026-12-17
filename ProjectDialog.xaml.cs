using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Win32;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

public partial class ProjectDialog : Window
{
    public string ProjectName { get; private set; } = "";
    public decimal Rate { get; private set; }
    public string? AutoProcesses { get; private set; }
    public string? AutoTitle { get; private set; }
    public double? BudgetHours { get; private set; }
    public decimal? BudgetAmount { get; private set; }
    public int RoundingMinutes { get; private set; }
    /// <summary>Fiche client choisie (null = aucun client).</summary>
    public BillingClient? Client { get; private set; }
    public string? OrderRef { get; private set; }
    public string? QuoteRef { get; private set; }

    /// <summary>Élément « aucun client » de la liste.</summary>
    private const string NoClient = "(aucun client)";

    /// <summary>Client du projet supprimé de la facturation : élément affiché, et ses vraies données.</summary>
    private BillingClient? _orphanItem, _orphan;

    /// <summary>Liste complète (avant filtrage par la recherche).</summary>
    private List<object> _allClientItems = new();

    /// <param name="clients">Fiches clients du Gestionnaire de facturation.</param>
    public ProjectDialog(IReadOnlyList<BillingClient> clients)
    {
        InitializeComponent();
        SourceInitialized += (_, _) => TitleBar.ApplyDark(this); // barre de titre assortie au fond
        FillClients(clients, null);
        NameBox.Focus();
    }

    public ProjectDialog(Project existing, IReadOnlyList<BillingClient> clients) : this(clients)
    {
        FillClients(clients, existing);
        DialogTitle.Text = "Modifier le projet";
        NameBox.Text = existing.Name;
        RateBox.Text = existing.HourlyRate > 0
            ? existing.HourlyRate.ToString("0.##", CultureInfo.CurrentCulture)
            : "";
        BudgetBox.Text = existing.BudgetHours is > 0
            ? existing.BudgetHours.Value.ToString("0.##", CultureInfo.CurrentCulture)
            : "";
        BudgetAmountBox.Text = existing.BudgetAmount is > 0
            ? existing.BudgetAmount.Value.ToString("0.##", CultureInfo.CurrentCulture)
            : "";
        ProcBox.Text = existing.AutoProcesses ?? "";
        TitleBox.Text = existing.AutoTitle ?? "";
        OrderRefBox.Text = existing.OrderRef ?? "";
        QuoteRefBox.Text = existing.QuoteRef ?? "";
        SelectRounding(existing.RoundingMinutes);
    }

    /// <summary>
    /// Remplit la liste des clients et sélectionne celui du projet. Un client supprimé entre-temps
    /// de la facturation reste proposé (dernière copie connue) pour ne pas être perdu sans le vouloir.
    /// </summary>
    private void FillClients(IReadOnlyList<BillingClient> clients, Project? existing)
    {
        var items = new List<object> { NoClient };
        items.AddRange(clients);
        object selected = NoClient;
        if (existing?.ClientId is { } id)
        {
            var c = clients.FirstOrDefault(x => x.Id == id);
            if (c is null)
            {
                _orphan = new BillingClient(id, existing.ClientName ?? "Client", "",
                    existing.ClientAddress ?? "", existing.ClientSiret ?? "", existing.ClientVat ?? "", existing.ClientEmail ?? "");
                c = _orphanItem = _orphan with { Nom = _orphan.Nom + " (supprimé de la facturation)" };
                items.Add(c);
            }
            selected = c;
        }
        _allClientItems = items;
        ClientSearch.Text = "";
        ClientBox.ItemsSource = items;
        ClientBox.SelectedItem = selected;
        ClientSearchPanel.Visibility = clients.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        if (clients.Count == 0)
            ClientSummary.Text = "Aucun client pour l'instant : créez-le d'abord dans le Gestionnaire de facturation.";
    }

    /// <summary>
    /// Filtre la liste des clients sur le texte saisi (sans tenir compte des majuscules ni des accents).
    /// Si le client choisi ne correspond plus, le premier client trouvé est sélectionné.
    /// </summary>
    private void ClientSearch_TextChanged(object sender, TextChangedEventArgs e)
    {
        var q = ClientSearch.Text.Trim();
        var current = ClientBox.SelectedItem;
        List<object> items;
        if (q.Length == 0) items = _allClientItems;
        else
        {
            var cmp = CultureInfo.CurrentCulture.CompareInfo;
            const CompareOptions opts = CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace;
            items = _allClientItems.Where(o => o is BillingClient c && cmp.IndexOf(c.Nom, q, opts) >= 0).ToList();
        }
        ClientBox.ItemsSource = items;
        if (current is not null && items.Contains(current)) ClientBox.SelectedItem = current;
        else if (items.Count > 0) ClientBox.SelectedItem = items[0];
        else
        {
            ClientBox.SelectedItem = null;
            ClientSummary.Text = $"Aucun client ne correspond à « {q} ».";
        }
    }

    private void ClientBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ClientBox.SelectedItem is BillingClient c) ClientSummary.Text = c.Summary;
        else if (ClientBox.Items.Count > 1) ClientSummary.Text = "Le projet ne sera rattaché à aucun client.";
    }

    private void SelectRounding(int minutes)
    {
        foreach (ComboBoxItem item in RoundingBox.Items)
        {
            if (item.Tag is string tag && int.TryParse(tag, out var m) && m == minutes)
            {
                RoundingBox.SelectedItem = item;
                return;
            }
        }
        RoundingBox.SelectedIndex = 0;
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        var name = NameBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(name))
        {
            Warn("Le nom du projet est obligatoire.");
            return;
        }

        // Taux optionnel : champ vide = non défini (0).
        var rateText = RateBox.Text.Trim().Replace(',', '.');
        decimal rate = 0;
        if (rateText.Length > 0 &&
            (!decimal.TryParse(rateText, NumberStyles.Any, CultureInfo.InvariantCulture, out rate) || rate < 0))
        {
            Warn("Taux horaire invalide (ex. 45 ou 45,50), ou laisse le champ vide.");
            return;
        }

        // Budget optionnel.
        var budgetText = BudgetBox.Text.Trim().Replace(',', '.');
        double? budget = null;
        if (budgetText.Length > 0)
        {
            if (!double.TryParse(budgetText, NumberStyles.Any, CultureInfo.InvariantCulture, out var b) || b <= 0)
            {
                Warn("Budget d'heures invalide (ex. 40), ou laisse le champ vide.");
                return;
            }
            budget = b;
        }

        // Budget financier optionnel.
        var budgetAmountText = BudgetAmountBox.Text.Trim().Replace(',', '.');
        decimal? budgetAmount = null;
        if (budgetAmountText.Length > 0)
        {
            if (!decimal.TryParse(budgetAmountText, NumberStyles.Any, CultureInfo.InvariantCulture, out var ba) || ba <= 0)
            {
                Warn("Budget financier invalide (ex. 2000), ou laisse le champ vide.");
                return;
            }
            budgetAmount = ba;
        }

        ProjectName = name;
        Rate = rate;
        BudgetHours = budget;
        BudgetAmount = budgetAmount;

        // Processus : nettoie la liste (retire « .exe », espaces superflus).
        var procs = ProcBox.Text
            .Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(p => p.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? p[..^4] : p)
            .Where(p => p.Length > 0);
        var joined = string.Join(";", procs);
        AutoProcesses = string.IsNullOrWhiteSpace(joined) ? null : joined;

        var title = TitleBox.Text.Trim();
        AutoTitle = string.IsNullOrWhiteSpace(title) ? null : title;

        RoundingMinutes = (RoundingBox.SelectedItem is ComboBoxItem it && it.Tag is string t && int.TryParse(t, out var rm)) ? rm : 0;

        if (ClientBox.SelectedItem is null)
        {
            Warn("Aucun client ne correspond à la recherche : corrigez-la, ou effacez-la et choisissez « (aucun client) ».");
            return;
        }
        Client = ClientBox.SelectedItem as BillingClient;
        if (Client is not null && ReferenceEquals(Client, _orphanItem)) Client = _orphan; // garde le vrai nom
        OrderRef = Nullify(OrderRefBox.Text);
        QuoteRef = Nullify(QuoteRefBox.Text);

        DialogResult = true;
    }

    private void Browse_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog
        {
            Title = "Choisir l'exécutable à suivre",
            Filter = "Exécutables (*.exe)|*.exe|Tous les fichiers (*.*)|*.*",
            CheckFileExists = true,
            InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)
        };
        if (dlg.ShowDialog(this) == true)
        {
            var proc = Path.GetFileNameWithoutExtension(dlg.FileName);
            // Ajoute à la liste existante (sans doublon).
            var existing = ProcBox.Text
                .Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .ToList();
            if (!existing.Any(p => string.Equals(p, proc, StringComparison.OrdinalIgnoreCase)))
                existing.Add(proc);
            ProcBox.Text = string.Join(";", existing);
        }
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    private static string? Nullify(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();

    private static void Warn(string msg) =>
        MessageDialog.Show(msg, "Projet", MessageBoxButton.OK, MessageBoxImage.Warning);
}
