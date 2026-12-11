namespace TimeTracker.Models;

/// <summary>
/// Une ligne enregistrée d'une facture (une sous-tâche, ou le projet entier).
/// Conservée pour pouvoir régénérer le PDF — notamment quand on finalise un brouillon.
/// </summary>
public class InvoiceLine
{
    public int Id { get; set; }
    public int InvoiceId { get; set; }
    public string Description { get; set; } = "";
    /// <summary>Détail affiché sous la description (tâches réalisées). Facultatif.</summary>
    public string? SubDescription { get; set; }
    public double RealHours { get; set; }
    public double BilledHours { get; set; }
    public decimal Rate { get; set; }
    /// <summary>Taux de TVA de la ligne en % (0 = franchise / exonéré).</summary>
    public decimal VatRate { get; set; }
    public int Sort { get; set; }
}
