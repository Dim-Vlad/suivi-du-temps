using System.Globalization;

namespace TimeTracker.Models;

/// <summary>
/// Une facture émise pour un projet et une période. Les sessions rattachées
/// (via sessions.invoice_id) ne sont plus proposées dans les factures suivantes.
/// </summary>
public class Invoice
{
    private static readonly CultureInfo Fr = CultureInfo.GetCultureInfo("fr-FR");

    public int Id { get; set; }
    public int ProjectId { get; set; }

    /// <summary>Numéro séquentiel par année, ex. « 2026-001 ».</summary>
    public string Number { get; set; } = "";

    public DateTime CreatedUtc { get; set; }
    public string? PeriodLabel { get; set; }
    public DateTime? FromUtc { get; set; }
    public DateTime? ToUtc { get; set; }
    public decimal Total { get; set; }
    public string? PdfPath { get; set; }

    /// <summary>« draft » (brouillon), « issued » (émise) ou « paid » (payée).</summary>
    public string Status { get; set; } = "issued";

    /// <summary>Date de règlement (si payée).</summary>
    public DateTime? PaidUtc { get; set; }

    // ---- Aides d'affichage ----
    public string CreatedText => CreatedUtc.ToLocalTime().ToString("dd/MM/yyyy HH:mm", Fr);
    public string TotalText => Total.ToString("0.00", Fr) + " €";
    public string PeriodText => string.IsNullOrWhiteSpace(PeriodLabel) ? "—" : PeriodLabel!;
    public bool HasPdf => !string.IsNullOrWhiteSpace(PdfPath) && System.IO.File.Exists(PdfPath);

    public bool IsDraft => string.Equals(Status, "draft", StringComparison.OrdinalIgnoreCase);
    public bool IsPaid => string.Equals(Status, "paid", StringComparison.OrdinalIgnoreCase);

    /// <summary>Numéro affiché (« — (brouillon) » tant que la facture n'est pas finalisée).</summary>
    public string NumberText => string.IsNullOrWhiteSpace(Number) ? "— (brouillon)" : Number;

    /// <summary>Libellé du statut, ex. « Payée le 05/12/2026 ».</summary>
    public string StatusText => Status switch
    {
        "draft" => "Brouillon",
        "paid"  => PaidUtc is null ? "Payée" : "Payée le " + PaidUtc.Value.ToLocalTime().ToString("dd/MM/yyyy", Fr),
        _        => "Émise"
    };
}
