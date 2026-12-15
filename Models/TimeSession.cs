namespace TimeTracker.Models;

public enum SessionSource
{
    Manual = 0,
    Auto = 1
}

/// <summary>
/// Une plage de temps travaillée sur un projet. EndUtc null = en cours.
/// Les dates sont stockées en UTC (ISO 8601) et affichées en heure locale.
/// </summary>
public class TimeSession
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public int? TaskId { get; set; }
    public DateTime StartUtc { get; set; }
    public DateTime? EndUtc { get; set; }
    public SessionSource Source { get; set; }
    public string? Note { get; set; }

    /// <summary>Document de facturation qui reprend cette session (n° de facture, ou
    /// « brouillon »). Null = pas encore facturée.</summary>
    public string? BillingDoc { get; set; }

    public bool IsRunning => EndUtc is null;

    public long DurationSeconds(DateTime nowUtc)
    {
        var end = EndUtc ?? nowUtc;
        var secs = (long)(end - StartUtc).TotalSeconds;
        return secs < 0 ? 0 : secs;
    }
}
