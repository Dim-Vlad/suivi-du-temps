using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Globalization;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Win32;
using TimeTracker.Data;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

/// <summary>
/// Aperçu modifiable de la facture (une ligne par sous-tâche) avant génération du PDF.
/// </summary>
public partial class InvoicePreviewDialog : Window
{
    private static readonly CultureInfo Fr = CultureInfo.GetCultureInfo("fr-FR");

    private readonly Repository _repo;
    private readonly InvoiceService.Data _data;        // projet, période, dates, arrondi
    private readonly InvoiceService.Issuer _issuer;
    private readonly string _defaultFileName;

    public ObservableCollection<LineVm> Lines { get; } = new();

    public InvoicePreviewDialog(Repository repo, InvoiceService.Data data, InvoiceService.Issuer issuer, string defaultFileName)
    {
        _repo = repo;
        _data = data;
        _issuer = issuer;
        _defaultFileName = defaultFileName;
        InitializeComponent();
        SourceInitialized += (_, _) => TitleBar.Apply(this);

        foreach (var l in data.Lines)
            Lines.Add(new LineVm(l.Description, l.RealHours, l.BilledHours, l.Rate, l.SubDescription, l.VatRate));

        foreach (var vm in Lines) vm.PropertyChanged += Line_PropertyChanged;
        Lines.CollectionChanged += (_, e) =>
        {
            if (e.NewItems is not null) foreach (LineVm vm in e.NewItems) vm.PropertyChanged += Line_PropertyChanged;
            if (e.OldItems is not null) foreach (LineVm vm in e.OldItems) vm.PropertyChanged -= Line_PropertyChanged;
            RecomputeTotal();
        };

        LinesGrid.ItemsSource = Lines;

        // Pré-remplissage des champs surchargeables pour cette facture.
        ProjectTitleBox.Text = string.IsNullOrWhiteSpace(data.ProjectTitle) ? data.Project.Name : data.ProjectTitle!;
        PaymentDaysBox.Text = (issuer.PaymentDays > 0 ? issuer.PaymentDays : 30).ToString();

        // Dates de la période de réalisation : « Toute la période » → création du projet
        // (1re session) jusqu'à aujourd'hui ; sinon la plage sélectionnée. Modifiables.
        var fromUtc = data.RealizedFromUtc ?? data.FromUtc;
        var toUtc = data.RealizedToUtc ?? data.ToUtc;
        PeriodFrom.SelectedDate = fromUtc?.ToLocalTime().Date;
        // Les bornes « to » sont exclusives (fin de journée) : on affiche le dernier jour inclus.
        PeriodTo.SelectedDate = toUtc?.ToLocalTime().AddSeconds(-1).Date ?? DateTime.Today;
        UpdatePeriodPreview();

        RecomputeTotal();
    }

    private void Period_Changed(object? sender, SelectionChangedEventArgs e) => UpdatePeriodPreview();

    private void UpdatePeriodPreview()
    {
        if (PeriodPreview is not null) PeriodPreview.Text = "Sur la facture : " + PeriodText();
    }

    /// <summary>Texte « du JJ/MM/AAAA au JJ/MM/AAAA » construit depuis les deux dates saisies.</summary>
    private string PeriodText()
    {
        var f = PeriodFrom.SelectedDate;
        var t = PeriodTo.SelectedDate;
        if (f is null && t is null) return _data.PeriodLabel ?? "";
        var fs = f?.ToString("dd/MM/yyyy", Fr) ?? "début";
        var ts = t?.ToString("dd/MM/yyyy", Fr) ?? "aujourd'hui";
        return $"du {fs} au {ts}";
    }

    /// <summary>Applique au contenu les surcharges saisies (titre, période).</summary>
    private InvoiceService.Data ApplyOverrides(InvoiceService.Data d)
    {
        var title = ProjectTitleBox.Text.Trim();
        var period = PeriodText();
        return d with
        {
            ProjectTitle = string.IsNullOrWhiteSpace(title) ? null : title,
            PeriodText = string.IsNullOrWhiteSpace(period) ? null : period
        };
    }

    /// <summary>Émetteur avec le délai de paiement saisi pour cette facture.</summary>
    private InvoiceService.Issuer IssuerWithOverrides()
    {
        int days = int.TryParse(PaymentDaysBox.Text.Trim(), out var d) && d >= 0 ? d : _issuer.PaymentDays;
        return _issuer with { PaymentDays = days };
    }

    private void Line_PropertyChanged(object? sender, PropertyChangedEventArgs e) => RecomputeTotal();

    private void RecomputeTotal()
    {
        var totalHt = Lines.Sum(l => l.Amount);
        var totalVat = Lines.Sum(l => System.Math.Round(l.Amount * l.VatRate / 100m, 2));
        if (totalVat > 0m)
            TotalText.Text = totalHt.ToString("0.00", Fr) + " € HT · "
                + (totalHt + totalVat).ToString("0.00", Fr) + " € TTC";
        else
            TotalText.Text = totalHt.ToString("0.00", Fr) + " €";
    }

    private void LinesGrid_CellEditEnding(object? sender, DataGridCellEditEndingEventArgs e)
    {
        // Le binding se met à jour après cet évènement : recalcul au tour suivant.
        Dispatcher.BeginInvoke(new System.Action(RecomputeTotal),
            System.Windows.Threading.DispatcherPriority.Background);
    }

    private void AddLine_Click(object sender, RoutedEventArgs e)
    {
        var last = Lines.LastOrDefault();
        var rate = last?.Rate ?? _data.Project.HourlyRate;
        var vat = last?.VatRate ?? _issuer.VatRate;
        Lines.Add(new LineVm("Nouvelle ligne", 0, 0, rate, null, vat));
    }

    private void RemoveLine_Click(object sender, RoutedEventArgs e)
    {
        var selected = LinesGrid.SelectedItems.OfType<LineVm>().ToList();
        if (selected.Count == 0) { MessageBox.Show("Sélectionnez d'abord une ou plusieurs lignes.", "Aperçu"); return; }
        foreach (var vm in selected) Lines.Remove(vm);
    }

    private void Cancel_Click(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }

    // Valide et construit les lignes de facture à partir de la grille. Renvoie null si vide.
    private List<InvoiceService.Line>? CollectLines()
    {
        LinesGrid.CommitEdit(DataGridEditingUnit.Cell, true);
        LinesGrid.CommitEdit(DataGridEditingUnit.Row, true);
        RecomputeTotal();

        if (Lines.Count == 0) { MessageBox.Show("Ajoutez au moins une ligne.", "Aperçu"); return null; }

        return Lines.Select(vm =>
            new InvoiceService.Line(
                string.IsNullOrWhiteSpace(vm.Description) ? "—" : vm.Description.Trim(),
                vm.RealHours, vm.BilledHours, vm.Rate,
                string.IsNullOrWhiteSpace(vm.SubDescription) ? null : vm.SubDescription.Trim(),
                vm.VatRate)).ToList();
    }

    // Convertit les lignes de facture en lignes enregistrables (pour régénérer le PDF plus tard).
    private static List<InvoiceLine> ToDbLines(IEnumerable<InvoiceService.Line> lines) =>
        lines.Select(l => new InvoiceLine
        {
            Description = l.Description,
            SubDescription = l.SubDescription,
            RealHours = l.RealHours,
            BilledHours = l.BilledHours,
            Rate = l.Rate,
            VatRate = l.VatRate
        }).ToList();

    private void Draft_Click(object sender, RoutedEventArgs e)
    {
        var lines = CollectLines();
        if (lines is null) return;
        var total = lines.Sum(l => l.Amount);

        var r = MessageBox.Show(
            "Enregistrer cette facture en brouillon ?\n\n" +
            "Le temps correspondant est réservé (il ne sera plus proposé dans les prochaines factures), " +
            "mais aucun PDF n'est généré ni numéro attribué. Tu pourras finaliser le brouillon " +
            "plus tard depuis « Factures émises… ».",
            "Brouillon", MessageBoxButton.OKCancel, MessageBoxImage.Question);
        if (r != MessageBoxResult.OK) return;

        var invoice = _repo.CreateInvoiceAndMark(
            _data.Project.Id, PeriodText(), _data.FromUtc, _data.ToUtc, total, pdfPath: null, draft: true);
        _repo.ReplaceInvoiceLines(invoice.Id, ToDbLines(lines));

        DialogResult = true;
        Close();
    }

    private void Generate_Click(object sender, RoutedEventArgs e)
    {
        var lines = CollectLines();
        if (lines is null) return;
        var total = lines.Sum(l => l.Amount);

        // Confirmation : enregistrer la facture (numéro + suivi) ou simple export de test.
        var nextNumber = _repo.NextInvoiceNumber();
        var choice = MessageBox.Show(
            $"Enregistrer cette facture (n° {nextNumber}) et marquer le temps comme facturé ?\n\n" +
            "« Oui » : la facture est numérotée et son temps ne sera plus proposé dans les prochaines factures.\n" +
            "« Non » : simple export de test, sans numéro ni suivi.",
            "Facture", MessageBoxButton.YesNoCancel, MessageBoxImage.Question);
        if (choice == MessageBoxResult.Cancel) return;

        bool register = choice == MessageBoxResult.Yes;

        // Nom de fichier proposé : basé sur le numéro de facture si on l'enregistre.
        var fileName = register
            ? $"facture_{nextNumber}_{Slug(_data.Project.Name)}.pdf"
            : _defaultFileName;
        var dlg = new SaveFileDialog { Filter = "PDF (*.pdf)|*.pdf", FileName = fileName };
        if (dlg.ShowDialog(this) != true) return;

        Invoice? invoice = null;
        var data = ApplyOverrides(_data) with { Lines = lines };
        if (register)
        {
            invoice = _repo.CreateInvoiceAndMark(
                _data.Project.Id, PeriodText(), _data.FromUtc, _data.ToUtc, total, dlg.FileName);
            _repo.ReplaceInvoiceLines(invoice.Id, ToDbLines(lines));
            data = data with { Number = invoice.Number };
        }

        try
        {
            InvoiceService.Generate(dlg.FileName, data, IssuerWithOverrides());
            // Copie du PDF en base (facture enregistrée uniquement) : rouvrable même si le fichier est perdu.
            if (invoice is not null)
                try { _repo.SaveInvoicePdf(invoice.Id, System.IO.File.ReadAllBytes(dlg.FileName)); } catch { /* non bloquant */ }
            try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(dlg.FileName) { UseShellExecute = true }); }
            catch { /* ouverture facultative */ }
            DialogResult = true;
            Close();
        }
        catch (System.Exception ex)
        {
            // L'enregistrement a réussi mais pas le PDF : on annule la facture pour re-libérer le temps.
            if (invoice is not null) { try { _repo.CancelInvoice(invoice.Id); } catch { } }
            MessageBox.Show("Impossible de générer la facture :\n" + ex.Message, "Facture PDF",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    // Nettoie un nom pour en faire un nom de fichier sûr.
    private static string Slug(string name)
    {
        var invalid = System.IO.Path.GetInvalidFileNameChars();
        var chars = name.Select(c => System.Array.IndexOf(invalid, c) >= 0 || c == ' ' ? '_' : c);
        var s = new string(chars.ToArray()).Trim('_');
        return string.IsNullOrEmpty(s) ? "projet" : s;
    }

    /// <summary>Ligne modifiable dans la grille.</summary>
    public sealed class LineVm : INotifyPropertyChanged
    {
        private string _description;
        private string? _subDescription;
        private double _realHours;
        private double _billedHours;
        private decimal _rate;
        private decimal _vatRate;

        public LineVm(string description, double realHours, double billedHours, decimal rate, string? subDescription = null, decimal vatRate = 0m)
        {
            _description = description;
            _subDescription = subDescription;
            _realHours = realHours;
            _billedHours = billedHours;
            _rate = rate;
            _vatRate = vatRate;
        }

        public string Description { get => _description; set { _description = value; OnChanged(); } }

        /// <summary>Détail affiché en gris sous la description sur la facture. Facultatif.</summary>
        public string? SubDescription { get => _subDescription; set { _subDescription = value; OnChanged(); } }

        /// <summary>Heures réelles (informatif, non facturable).</summary>
        public double RealHours { get => _realHours; set { _realHours = value; OnChanged(); } }

        public double BilledHours
        {
            get => _billedHours;
            set { _billedHours = value < 0 ? 0 : value; OnChanged(); OnChanged(nameof(Amount)); }
        }

        public decimal Rate
        {
            get => _rate;
            set { _rate = value < 0 ? 0 : value; OnChanged(); OnChanged(nameof(Amount)); }
        }

        /// <summary>Taux de TVA de la ligne en % (0 = franchise / exonéré).</summary>
        public decimal VatRate
        {
            get => _vatRate;
            set { _vatRate = value < 0 ? 0 : value; OnChanged(); }
        }

        public decimal Amount => System.Math.Round((decimal)_billedHours * _rate, 2);

        public event PropertyChangedEventHandler? PropertyChanged;
        private void OnChanged([CallerMemberName] string? name = null) =>
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
    }
}
