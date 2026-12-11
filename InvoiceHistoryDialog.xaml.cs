using System.Collections.ObjectModel;
using System.Linq;
using System.Windows;
using Microsoft.Win32;
using TimeTracker.Data;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

/// <summary>
/// Liste des factures émises pour un projet, avec ouverture du PDF et annulation
/// (l'annulation re-libère le temps facturé pour qu'il soit de nouveau facturable).
/// </summary>
public partial class InvoiceHistoryDialog : Window
{
    private readonly Repository _repo;
    private readonly Project _project;
    private readonly ObservableCollection<Invoice> _rows = new();

    public InvoiceHistoryDialog(Repository repo, Project project)
    {
        _repo = repo;
        _project = project;
        InitializeComponent();
        SourceInitialized += (_, _) => TitleBar.Apply(this);
        SubTitle.Text = _project.Name;
        InvoicesList.ItemsSource = _rows;
        Reload();
    }

    private void Reload()
    {
        _rows.Clear();
        foreach (var inv in _repo.GetInvoices(_project.Id)) _rows.Add(inv);
        EmptyHint.Visibility = _rows.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        UpdateButtons();
    }

    private Invoice? Selected => InvoicesList.SelectedItem as Invoice;

    private void InvoicesList_SelectionChanged(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
        => UpdateButtons();

    // Active/désactive les boutons selon la facture sélectionnée et son statut.
    private void UpdateButtons()
    {
        var inv = Selected;
        BtnFinalize.IsEnabled = inv is { IsDraft: true };
        BtnTogglePaid.IsEnabled = inv is not null && !inv.IsDraft;
        BtnTogglePaid.Content = inv is { IsPaid: true } ? "Marquer non payée" : "Marquer payée";
    }

    private void InvoicesList_DoubleClick(object sender, RoutedEventArgs e) => OpenPdf_Click(sender, e);

    private void OpenPdf_Click(object sender, RoutedEventArgs e)
    {
        var inv = Selected;
        if (inv is null) { MessageBox.Show("Sélectionne d'abord une facture.", "Factures"); return; }
        try
        {
            // 1) Fichier d'origine toujours là ⇒ on l'ouvre.
            // 2) Sinon, copie enregistrée en base ⇒ on la restaure dans un dossier
            //    de cache de l'appli et on l'ouvre (le fichier d'origine peut avoir
            //    été déplacé ou supprimé).
            var toOpen = inv.HasPdf ? inv.PdfPath! : RestoreStoredPdf(inv);
            if (toOpen is null)
            {
                MessageBox.Show("Le PDF de cette facture est introuvable : le fichier d'origine a été déplacé ou supprimé, " +
                    "et aucune copie n'a été enregistrée dans le logiciel (facture émise avant cette fonction, ou brouillon).",
                    "Factures", MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }
            System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(toOpen) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            MessageBox.Show("Impossible d'ouvrir le PDF :\n" + ex.Message, "Factures",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    /// <summary>Restaure la copie PDF stockée en base dans un dossier de cache et renvoie
    /// son chemin, ou null si aucune copie n'est enregistrée.</summary>
    private string? RestoreStoredPdf(Invoice inv)
    {
        var bytes = _repo.GetInvoicePdf(inv.Id);
        if (bytes is null) return null;
        var dir = System.IO.Path.Combine(
            System.IO.Path.GetDirectoryName(_repo.DbPath) ?? System.IO.Path.GetTempPath(), "pdf-cache");
        System.IO.Directory.CreateDirectory(dir);
        var name = $"facture_{(string.IsNullOrWhiteSpace(inv.Number) ? inv.Id.ToString() : inv.Number)}.pdf";
        var path = System.IO.Path.Combine(dir, name);
        System.IO.File.WriteAllBytes(path, bytes);
        return path;
    }

    private void SavePdfAs_Click(object sender, RoutedEventArgs e)
    {
        var inv = Selected;
        if (inv is null) { MessageBox.Show("Sélectionne d'abord une facture.", "Factures"); return; }

        // Source des octets : fichier d'origine si présent, sinon copie en base.
        byte[]? bytes = null;
        try
        {
            if (inv.HasPdf) bytes = System.IO.File.ReadAllBytes(inv.PdfPath!);
            else bytes = _repo.GetInvoicePdf(inv.Id);
        }
        catch { /* on retombe sur la copie en base ci-dessous */ bytes = _repo.GetInvoicePdf(inv.Id); }

        if (bytes is null)
        {
            MessageBox.Show("Aucun PDF disponible pour cette facture (ni fichier, ni copie enregistrée).",
                "Factures", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        var dlg = new SaveFileDialog
        {
            Filter = "PDF (*.pdf)|*.pdf",
            FileName = $"facture_{(string.IsNullOrWhiteSpace(inv.Number) ? inv.Id.ToString() : inv.Number)}.pdf"
        };
        if (dlg.ShowDialog(this) != true) return;
        try
        {
            System.IO.File.WriteAllBytes(dlg.FileName, bytes);
            MessageBox.Show("PDF enregistré :\n" + dlg.FileName, "Factures",
                MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch (Exception ex)
        {
            MessageBox.Show("Impossible d'enregistrer le PDF :\n" + ex.Message, "Factures",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void TogglePaid_Click(object sender, RoutedEventArgs e)
    {
        var inv = Selected;
        if (inv is null) { MessageBox.Show("Sélectionne d'abord une facture.", "Factures"); return; }
        if (inv.IsDraft)
        {
            MessageBox.Show("Finalise d'abord ce brouillon avant de le marquer payé.", "Factures");
            return;
        }
        _repo.SetInvoicePaid(inv.Id, !inv.IsPaid);
        Reload();
    }

    private void Finalize_Click(object sender, RoutedEventArgs e)
    {
        var inv = Selected;
        if (inv is null) { MessageBox.Show("Sélectionne d'abord une facture.", "Factures"); return; }
        if (!inv.IsDraft)
        {
            MessageBox.Show("Cette facture est déjà finalisée.", "Factures");
            return;
        }

        var dbLines = _repo.GetInvoiceLines(inv.Id);
        if (dbLines.Count == 0)
        {
            MessageBox.Show("Ce brouillon n'a aucune ligne enregistrée ; impossible de générer le PDF.",
                "Factures", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        var lines = dbLines
            .Select(l => new InvoiceService.Line(l.Description, l.RealHours, l.BilledHours, l.Rate, l.SubDescription, l.VatRate))
            .ToList();
        var total = lines.Sum(l => l.Amount);

        var nextNumber = _repo.NextInvoiceNumber();
        var dlg = new SaveFileDialog
        {
            Filter = "PDF (*.pdf)|*.pdf",
            FileName = $"facture_{nextNumber}_{Slug(_project.Name)}.pdf"
        };
        if (dlg.ShowDialog(this) != true) return;

        // Attribue le numéro, enregistre le chemin et passe en « émise ».
        var finalized = _repo.FinalizeInvoice(inv.Id, total, dlg.FileName);

        var data = new InvoiceService.Data(
            _project, inv.PeriodLabel ?? "", inv.FromUtc, inv.ToUtc, _project.RoundingMinutes,
            lines, finalized.Number);

        try
        {
            InvoiceService.Generate(dlg.FileName, data, BuildIssuer());
            // Copie du PDF en base : rouvrable même si le fichier d'origine est perdu.
            try { _repo.SaveInvoicePdf(finalized.Id, System.IO.File.ReadAllBytes(dlg.FileName)); } catch { /* non bloquant */ }
            try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(dlg.FileName) { UseShellExecute = true }); }
            catch { /* ouverture facultative */ }
            Reload();
        }
        catch (Exception ex)
        {
            // Le PDF a échoué : on remet le brouillon dans son état initial (sans numéro).
            try { _repo.RevertInvoiceToDraft(inv.Id); } catch { }
            Reload();
            MessageBox.Show("Impossible de générer la facture :\n" + ex.Message, "Facture PDF",
                MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private InvoiceService.Issuer BuildIssuer() => new(
        Name: _repo.GetSetting(SettingKeys.Company),
        Address: _repo.GetSetting(SettingKeys.CompanyAddress),
        Siret: _repo.GetSetting(SettingKeys.CompanySiret),
        Vat: _repo.GetSetting(SettingKeys.CompanyVat),
        Email: _repo.GetSetting(SettingKeys.CompanyEmail),
        Phone: _repo.GetSetting(SettingKeys.CompanyPhone),
        Iban: _repo.GetSetting(SettingKeys.CompanyIban),
        Bic: _repo.GetSetting(SettingKeys.CompanyBic),
        LogoPath: _repo.GetSetting(SettingKeys.CompanyLogo),
        Country: _repo.GetSetting(SettingKeys.CompanyCountry),
        PaymentDays: int.TryParse(_repo.GetSetting(SettingKeys.CompanyPaymentDays), out var pd) && pd >= 0 ? pd : 30,
        Tagline: _repo.GetSetting(SettingKeys.CompanyTagline),
        Website: _repo.GetSetting(SettingKeys.CompanyWebsite),
        LegalForm: _repo.GetSetting(SettingKeys.CompanyLegalForm),
        Capital: _repo.GetSetting(SettingKeys.CompanyCapital),
        Rcs: _repo.GetSetting(SettingKeys.CompanyRcs),
        Insurance: _repo.GetSetting(SettingKeys.CompanyInsurance),
        VatRate: MainWindow.ParseVatRate(_repo.GetSetting(SettingKeys.CompanyVatRate)));

    private static string Slug(string name)
    {
        var invalid = System.IO.Path.GetInvalidFileNameChars();
        var chars = name.Select(c => System.Array.IndexOf(invalid, c) >= 0 || c == ' ' ? '_' : c);
        var s = new string(chars.ToArray()).Trim('_');
        return string.IsNullOrEmpty(s) ? "projet" : s;
    }

    private void Cancel_Click(object sender, RoutedEventArgs e)
    {
        var inv = Selected;
        if (inv is null) { MessageBox.Show("Sélectionne d'abord une facture.", "Factures"); return; }

        var r = MessageBox.Show(
            inv.IsDraft
                ? "Supprimer ce brouillon ?\n\nLe temps qu'il réservait redeviendra facturable."
                : $"Annuler la facture n° {inv.Number} ?\n\n" +
            "Le temps qu'elle a facturé redeviendra facturable et pourra être inclus " +
            "dans une prochaine facture. Le fichier PDF déjà généré n'est pas supprimé.",
            "Annuler la facture", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (r != MessageBoxResult.Yes) return;

        _repo.CancelInvoice(inv.Id);
        Reload();
    }

    /// <summary>
    /// Export annuel : copie dans un dossier tous les PDF des factures émises d'une année
    /// (tous projets confondus) et écrit un index CSV (archivage comptable).
    /// </summary>
    private void ExportYear_Click(object sender, RoutedEventArgs e)
    {
        // Choix de l'année : par défaut l'année la plus récente ayant une facture émise.
        var all = _repo.GetInvoices()
            .Where(i => !i.IsDraft && !string.IsNullOrWhiteSpace(i.Number))
            .ToList();
        if (all.Count == 0)
        {
            MessageBox.Show("Aucune facture émise à exporter.", "Export annuel",
                MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        int YearOf(Invoice i) =>
            (i.Number.Length >= 4 && int.TryParse(i.Number[..4], out var y)) ? y : i.CreatedUtc.ToLocalTime().Year;

        var years = all.Select(YearOf).Distinct().OrderByDescending(y => y).ToList();
        var ask = new InvoiceYearDialog(years) { Owner = this };
        if (ask.ShowDialog() != true || ask.SelectedYear is not int year) return;

        var dlg = new OpenFolderDialog { Title = $"Dossier d'export des factures {year}" };
        if (dlg.ShowDialog(this) != true) return;

        // Sous-dossier dédié à l'année, pour ne pas mélanger les exports.
        var target = System.IO.Path.Combine(dlg.FolderName, $"Factures_{year}");
        System.IO.Directory.CreateDirectory(target);

        var names = _repo.GetProjects().ToDictionary(p => p.Id, p => p.Name);
        var invoices = all.Where(i => YearOf(i) == year)
            .OrderBy(i => i.Number, StringComparer.Ordinal).ToList();

        int copied = 0, missing = 0;
        var fr = System.Globalization.CultureInfo.GetCultureInfo("fr-FR");
        var csv = new System.Text.StringBuilder();
        csv.AppendLine("Numero;Date;Projet;Periode;Total;Statut;PDF");
        foreach (var inv in invoices)
        {
            var projet = names.TryGetValue(inv.ProjectId, out var n) ? n : "(projet supprimé)";
            string pdfName = "";
            pdfName = $"{inv.Number}_{Slug(projet)}.pdf";
            var dest = System.IO.Path.Combine(target, pdfName);
            if (inv.HasPdf)
            {
                try { System.IO.File.Copy(inv.PdfPath!, dest, overwrite: true); copied++; }
                catch { pdfName = "(copie échouée)"; }
            }
            else
            {
                // Fichier d'origine absent : on retombe sur la copie enregistrée en base.
                var bytes = _repo.GetInvoicePdf(inv.Id);
                if (bytes is not null)
                {
                    try { System.IO.File.WriteAllBytes(dest, bytes); copied++; }
                    catch { pdfName = "(copie échouée)"; }
                }
                else { pdfName = "(PDF introuvable)"; missing++; }
            }

            csv.Append(Csv(inv.Number)).Append(';')
               .Append(Csv(inv.CreatedUtc.ToLocalTime().ToString("dd/MM/yyyy", fr))).Append(';')
               .Append(Csv(projet)).Append(';')
               .Append(Csv(inv.PeriodText)).Append(';')
               .Append(Csv(inv.Total.ToString("0.00", fr))).Append(';')
               .Append(Csv(inv.StatusText)).Append(';')
               .Append(Csv(pdfName)).AppendLine();
        }

        var csvPath = System.IO.Path.Combine(target, $"factures_{year}.csv");
        // BOM UTF-8 pour qu'Excel ouvre correctement les accents.
        System.IO.File.WriteAllText(csvPath, csv.ToString(), new System.Text.UTF8Encoding(true));

        var msg = $"{invoices.Count} facture(s) {year} exportée(s).\n" +
                  $"{copied} PDF copié(s)" + (missing > 0 ? $", {missing} PDF introuvable(s)" : "") + ".\n\n" +
                  $"Dossier :\n{target}";
        MessageBox.Show(msg, "Export annuel", MessageBoxButton.OK, MessageBoxImage.Information);
        try { System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(target) { UseShellExecute = true }); }
        catch { /* ouverture facultative */ }
    }

    // Échappe une valeur pour le CSV (séparateur « ; », guillemets doublés).
    private static string Csv(string? v)
    {
        v ??= "";
        return v.Contains(';') || v.Contains('"') || v.Contains('\n')
            ? "\"" + v.Replace("\"", "\"\"") + "\""
            : v;
    }

    private void Close_Click(object sender, RoutedEventArgs e) => Close();
}
