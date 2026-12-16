using System.ComponentModel;
using System.Runtime.CompilerServices;

namespace TimeTracker.Models;

/// <summary>
/// Un projet facturable. Le temps cumulé est recalculé depuis les sessions
/// (éventuellement filtré sur une période par le repository).
/// </summary>
public class Project : INotifyPropertyChanged
{
    public int Id { get; set; }

    private string _name = "";
    public string Name
    {
        get => _name;
        set { _name = value; OnChanged(); }
    }

    private decimal _hourlyRate;
    /// <summary>Taux horaire en euros.</summary>
    public decimal HourlyRate
    {
        get => _hourlyRate;
        set { _hourlyRate = value; OnChanged(); OnChanged(nameof(Amount)); }
    }

    // --- Suivi automatique ---

    private string? _autoProcesses;
    /// <summary>
    /// Noms de processus (sans « .exe »), séparés par « ; ». Ex. "Code;devenv;chrome".
    /// La fenêtre active déclenche le suivi si son processus est dans la liste.
    /// </summary>
    public string? AutoProcesses
    {
        get => _autoProcesses;
        set { _autoProcesses = Clean(value); OnChanged(); OnChanged(nameof(AutoLabel)); }
    }

    private string? _autoTitle;
    /// <summary>
    /// Si renseigné, le titre de la fenêtre active doit CONTENIR ce texte
    /// (combiné en ET avec la liste de processus si elle est aussi renseignée).
    /// </summary>
    public string? AutoTitle
    {
        get => _autoTitle;
        set { _autoTitle = Clean(value); OnChanged(); OnChanged(nameof(AutoLabel)); }
    }

    // --- Facturation ---

    private double? _budgetHours;
    /// <summary>Budget d'heures (null = pas de budget).</summary>
    public double? BudgetHours
    {
        get => _budgetHours;
        set { _budgetHours = value; OnChanged(); OnChanged(nameof(BudgetLabel)); OnChanged(nameof(BudgetRatio)); OnChanged(nameof(OverBudget)); OnChanged(nameof(NearBudget)); OnChanged(nameof(BudgetProgressLabel)); OnChanged(nameof(BudgetRatioMax)); }
    }

    private decimal? _budgetAmount;
    /// <summary>Budget financier en euros (null = pas de budget).</summary>
    public decimal? BudgetAmount
    {
        get => _budgetAmount;
        set { _budgetAmount = value; OnChanged(); OnChanged(nameof(BudgetAmountLabel)); OnChanged(nameof(AmountBudgetRatio)); OnChanged(nameof(OverBudget)); OnChanged(nameof(NearBudget)); OnChanged(nameof(BudgetProgressLabel)); OnChanged(nameof(BudgetRatioMax)); }
    }

    private int _roundingMinutes;
    /// <summary>Arrondi facturable en minutes (0 = aucun ; 15, 30, 60…). Arrondi au supérieur.</summary>
    public int RoundingMinutes
    {
        get => _roundingMinutes;
        set { _roundingMinutes = value < 0 ? 0 : value; OnChanged(); OnChanged(nameof(BilledHours)); OnChanged(nameof(Amount)); OnChanged(nameof(BilledDisplay)); }
    }

    // --- Client facturé ---
    // Le client est choisi parmi ceux du Gestionnaire de facturation (ClientId = id de la fiche client).
    // Nom, adresse, SIRET… en sont une copie, tenue à jour à chaque enregistrement de la facturation.

    private string? _clientId;
    /// <summary>Identifiant de la fiche client dans le Gestionnaire de facturation (null = aucun client).</summary>
    public string? ClientId { get => _clientId; set { _clientId = Clean(value); OnChanged(); } }

    private string? _clientName;
    /// <summary>Nom du client (entreprise ou personne) facturé pour ce projet.</summary>
    public string? ClientName { get => _clientName; set { _clientName = Clean(value); OnChanged(); } }

    private string? _clientAddress;
    /// <summary>Adresse du client (peut contenir plusieurs lignes).</summary>
    public string? ClientAddress { get => _clientAddress; set { _clientAddress = Clean(value); OnChanged(); } }

    private string? _clientSiret;
    /// <summary>SIRET du client (optionnel).</summary>
    public string? ClientSiret { get => _clientSiret; set { _clientSiret = Clean(value); OnChanged(); } }

    private string? _clientVat;
    /// <summary>N° TVA intracommunautaire du client (optionnel).</summary>
    public string? ClientVat { get => _clientVat; set { _clientVat = Clean(value); OnChanged(); } }

    private string? _clientEmail;
    /// <summary>E-mail du client (optionnel).</summary>
    public string? ClientEmail { get => _clientEmail; set { _clientEmail = Clean(value); OnChanged(); } }

    private string? _orderRef;
    /// <summary>N° de bon de commande / référence client (optionnel).</summary>
    public string? OrderRef { get => _orderRef; set { _orderRef = Clean(value); OnChanged(); } }

    private string? _quoteRef;
    /// <summary>Référence du devis (optionnel).</summary>
    public string? QuoteRef { get => _quoteRef; set { _quoteRef = Clean(value); OnChanged(); } }

    // --- Agrégats (remplis par le repository, pas persistés) ---

    private long _totalSeconds;
    public long TotalSeconds
    {
        get => _totalSeconds;
        set
        {
            _totalSeconds = value;
            OnChanged(); OnChanged(nameof(TotalDisplay)); OnChanged(nameof(Hours));
            OnChanged(nameof(BilledHours)); OnChanged(nameof(BilledDisplay)); OnChanged(nameof(Amount));
            OnChanged(nameof(BudgetRatio)); OnChanged(nameof(AmountBudgetRatio)); OnChanged(nameof(BudgetRatioMax));
            OnChanged(nameof(BudgetProgressLabel)); OnChanged(nameof(OverBudget)); OnChanged(nameof(NearBudget));
        }
    }

    /// <summary>Heures réelles travaillées.</summary>
    public double Hours => _totalSeconds / 3600.0;

    /// <summary>Heures facturées (après arrondi au supérieur selon RoundingMinutes).</summary>
    public double BilledHours
    {
        get
        {
            if (_roundingMinutes <= 0) return Hours;
            double blockSeconds = _roundingMinutes * 60.0;
            double units = Math.Ceiling(_totalSeconds / blockSeconds);
            return units * (_roundingMinutes / 60.0);
        }
    }

    public string TotalDisplay
    {
        get
        {
            var t = System.TimeSpan.FromSeconds(_totalSeconds);
            return $"{(int)t.TotalHours:00}:{t.Minutes:00}:{t.Seconds:00}";
        }
    }

    /// <summary>Heures facturées en texte court (ex. "2,50 h").</summary>
    public string BilledDisplay =>
        BilledHours.ToString("0.00", System.Globalization.CultureInfo.GetCultureInfo("fr-FR")) + " h";

    /// <summary>Montant basé sur les heures facturées (arrondi inclus).</summary>
    public decimal Amount => Math.Round((decimal)BilledHours * _hourlyRate, 2);

    public string AutoLabel
    {
        get
        {
            var parts = new List<string>();
            var procs = ProcessList.ToList();
            if (procs.Count > 0) parts.Add(string.Join(", ", procs));
            if (!string.IsNullOrWhiteSpace(AutoTitle)) parts.Add($"titre ~ « {AutoTitle} »");
            return parts.Count == 0 ? "—" : string.Join(" + ", parts);
        }
    }

    private static readonly System.Globalization.CultureInfo Fr =
        System.Globalization.CultureInfo.GetCultureInfo("fr-FR");

    public string BudgetLabel => _budgetHours is null
        ? "—"
        : _budgetHours.Value.ToString("0.##", Fr) + " h";

    public string BudgetAmountLabel => _budgetAmount is null
        ? "—"
        : _budgetAmount.Value.ToString("0.##", Fr) + " €";

    /// <summary>Progression vs budget d'heures (0..1+), ou null si pas de budget d'heures.</summary>
    public double? BudgetRatio => _budgetHours is > 0 ? Hours / _budgetHours.Value : null;

    /// <summary>Progression vs budget financier (0..1+), ou null si pas de budget financier.</summary>
    public double? AmountBudgetRatio => _budgetAmount is > 0 ? (double)(Amount / _budgetAmount.Value) : null;

    /// <summary>Plus forte progression des deux budgets (heures et financier), pour le tri et l'affichage.</summary>
    public double? BudgetRatioMax
    {
        get
        {
            double? h = BudgetRatio, a = AmountBudgetRatio;
            if (h is null) return a;
            if (a is null) return h;
            return Math.Max(h.Value, a.Value);
        }
    }

    /// <summary>Libellé combiné « réalisé / budget » pour les budgets définis (heures et/ou €).</summary>
    public string BudgetProgressLabel
    {
        get
        {
            var parts = new List<string>();
            if (_budgetHours is > 0)
                parts.Add($"{Hours.ToString("0.0", Fr)} / {_budgetHours.Value.ToString("0.##", Fr)} h");
            if (_budgetAmount is > 0)
                parts.Add($"{Amount.ToString("0.##", Fr)} / {_budgetAmount.Value.ToString("0.##", Fr)} €");
            return parts.Count == 0 ? "—" : string.Join("  •  ", parts);
        }
    }

    private bool OverHoursBudget => _budgetHours is > 0 && Hours > _budgetHours.Value;
    private bool OverAmountBudget => _budgetAmount is > 0 && Amount > _budgetAmount.Value;

    /// <summary>Dépassement de l'un ou l'autre budget (heures ou financier).</summary>
    public bool OverBudget => OverHoursBudget || OverAmountBudget;

    /// <summary>Proche de l'un ou l'autre budget (≥ 80 %) sans l'avoir encore dépassé.</summary>
    public bool NearBudget
    {
        get
        {
            if (OverBudget) return false;
            bool nearHours = _budgetHours is > 0 && Hours / _budgetHours.Value >= 0.8;
            bool nearAmount = _budgetAmount is > 0 && (double)(Amount / _budgetAmount.Value) >= 0.8;
            return nearHours || nearAmount;
        }
    }

    /// <summary>Liste des processus déclarés pour le suivi auto.</summary>
    public IEnumerable<string> ProcessList =>
        (_autoProcesses ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    /// <summary>Vrai si la fenêtre active (processus + titre) correspond à ce projet.</summary>
    public bool MatchesAuto(string? exe, string? title)
    {
        var procs = ProcessList.ToList();
        bool hasProc = procs.Count > 0;
        bool hasTitle = !string.IsNullOrWhiteSpace(AutoTitle);
        if (!hasProc && !hasTitle) return false;

        bool procOk = !hasProc ||
            (exe is not null && procs.Any(p => string.Equals(p, exe, StringComparison.OrdinalIgnoreCase)));
        bool titleOk = !hasTitle ||
            (title is not null && title.Contains(AutoTitle!, StringComparison.OrdinalIgnoreCase));
        return procOk && titleOk;
    }

    private static string? Clean(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();

    public event PropertyChangedEventHandler? PropertyChanged;
    private void OnChanged([CallerMemberName] string? name = null)
        => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
}
