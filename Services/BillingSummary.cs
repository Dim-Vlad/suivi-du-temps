using System.Globalization;
using System.Text.Json;

namespace TimeTracker.Services;

/// <summary>
/// Totaux des factures de l'outil de facturation (JSON de la table billing_store),
/// pour le tableau de bord. Même calcul que la page : HT = Σ arrondi(qté × PU),
/// TVA si le document est soumis à la TVA, TTC = HT + TVA.
/// </summary>
public static class BillingSummary
{
    public record Bucket(int Count, decimal Total);
    public record Result(Bucket Unpaid, Bucket Drafts, Bucket Paid);

    public static Result Compute(string? json)
    {
        var unpaid = (0, 0m); var drafts = (0, 0m); var paid = (0, 0m);
        if (!string.IsNullOrWhiteSpace(json))
        {
            try
            {
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                var defRegime = Str(root, "emetteur", "regime") ?? "franchise";
                var defRate = Num(root.TryGetProperty("emetteur", out var em) && em.TryGetProperty("tauxTva", out var t) ? t : default);

                if (root.TryGetProperty("docs", out var docs) && docs.ValueKind == JsonValueKind.Array)
                {
                    foreach (var d in docs.EnumerateArray())
                    {
                        if (Str(d, "type") != "facture") continue;
                        var total = Ttc(d, defRegime, defRate);
                        switch (Str(d, "statut"))
                        {
                            case "brouillon": drafts = (drafts.Item1 + 1, drafts.Item2 + total); break;
                            case "payee": paid = (paid.Item1 + 1, paid.Item2 + total); break;
                            default: unpaid = (unpaid.Item1 + 1, unpaid.Item2 + total); break;
                        }
                    }
                }
            }
            catch (JsonException) { /* données illisibles : totaux à zéro */ }
        }
        return new Result(new(unpaid.Item1, unpaid.Item2), new(drafts.Item1, drafts.Item2), new(paid.Item1, paid.Item2));
    }

    private static decimal Ttc(JsonElement d, string defRegime, decimal defRate)
    {
        decimal ht = 0;
        if (d.TryGetProperty("lignes", out var lines) && lines.ValueKind == JsonValueKind.Array)
            foreach (var l in lines.EnumerateArray())
                ht += Math.Round(Num(l.TryGetProperty("qte", out var q) ? q : default)
                                 * Num(l.TryGetProperty("pu", out var p) ? p : default), 2, MidpointRounding.AwayFromZero);
        ht = Math.Round(ht, 2, MidpointRounding.AwayFromZero);

        var regime = Str(d, "tva", "regime") ?? defRegime;
        var rate = d.TryGetProperty("tva", out var tv) && tv.TryGetProperty("taux", out var tx) ? Num(tx) : defRate;
        var tva = regime == "tva" ? Math.Round(ht * rate / 100m, 2, MidpointRounding.AwayFromZero) : 0m;
        return ht + tva;
    }

    private static string? Str(JsonElement e, params string[] path)
    {
        foreach (var p in path)
        {
            if (e.ValueKind != JsonValueKind.Object || !e.TryGetProperty(p, out e)) return null;
        }
        return e.ValueKind == JsonValueKind.String ? e.GetString() : null;
    }

    /// <summary>Nombre saisi dans la page : nombre JSON ou texte (« 12,5 »).</summary>
    private static decimal Num(JsonElement e) => e.ValueKind switch
    {
        JsonValueKind.Number => e.TryGetDecimal(out var v) ? v : 0m,
        JsonValueKind.String => decimal.TryParse(e.GetString()?.Replace(',', '.'), NumberStyles.Number,
                                    CultureInfo.InvariantCulture, out var s) ? s : 0m,
        _ => 0m
    };
}
