using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using TimeTracker.Data;

namespace TimeTracker.Services;

/// <summary>
/// Mesure d'un site avec Google PageSpeed Insights (version mobile), pour le rapport mensuel.
///
/// La clé API est un secret : elle est chiffrée par Windows (DPAPI, liée au compte de l'utilisateur) avant
/// d'aller dans la base. Copiée sur un autre PC, elle est illisible : il suffit de la saisir à nouveau.
/// Elle n'est jamais renvoyée à la page, ni écrite dans une adresse ou un message d'erreur.
/// </summary>
public static class PageSpeedService
{
    private const string Endpoint = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
    private static readonly string[] Categories = { "performance", "accessibility", "best-practices", "seo" };

    // Une mesure prend couramment 20 à 60 secondes : Google charge vraiment le site.
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(120) };

    /// <summary>Enregistre la clé (chiffrée) ; vide = suppression.</summary>
    public static void SetKey(Repository repo, string? key)
    {
        key = key?.Trim();
        if (string.IsNullOrEmpty(key)) { repo.SetSetting(SettingKeys.PageSpeedKey, null); return; }
        if (key.Length > 200 || key.Any(c => c <= ' ' || c > '~'))
            throw new ArgumentException("Cette clé contient des caractères inattendus. Copiez-la à nouveau depuis Google Cloud.");
        var secret = ProtectedData.Protect(Encoding.UTF8.GetBytes(key), null, DataProtectionScope.CurrentUser);
        repo.SetSetting(SettingKeys.PageSpeedKey, Convert.ToBase64String(secret));
    }

    public static bool HasKey(Repository repo) => ReadKey(repo) is not null;

    private static string? ReadKey(Repository repo)
    {
        var stored = repo.GetSetting(SettingKeys.PageSpeedKey);
        if (string.IsNullOrWhiteSpace(stored)) return null;
        try { return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(stored), null, DataProtectionScope.CurrentUser)); }
        catch (Exception ex) when (ex is CryptographicException or FormatException) { return null; } // autre PC ou autre compte
    }

    /// <summary>
    /// Mesure une page. Renvoie la réponse de Google réduite aux notes et au LCP (la réponse complète pèse
    /// plusieurs centaines de Ko) ; rapport.js la lit et vérifie qu'elle est complète.
    /// </summary>
    public static async Task<JsonObject> MeasureAsync(Repository repo, string? url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var site) || (site.Scheme != Uri.UriSchemeHttp && site.Scheme != Uri.UriSchemeHttps))
            throw new ArgumentException("L'adresse du site n'est pas valable.");
        var key = ReadKey(repo) ?? throw new InvalidOperationException("La clé PageSpeed manque. Ajoutez-la dans Réglages → Rapports mensuels.");

        var query = "?strategy=mobile&locale=fr&url=" + Uri.EscapeDataString(site.AbsoluteUri)
                    + string.Concat(Categories.Select(c => "&category=" + c.Replace('-', '_').ToUpperInvariant()));
        using var req = new HttpRequestMessage(HttpMethod.Get, Endpoint + query);
        req.Headers.Add("X-goog-api-key", key); // en-tête plutôt qu'adresse : une adresse finit dans des journaux

        try
        {
            using var res = await Http.SendAsync(req);
            var body = await res.Content.ReadAsStringAsync();
            if (!res.IsSuccessStatusCode) throw new InvalidOperationException(Explain(res.StatusCode, body));
            return Reduce(body);
        }
        catch (OperationCanceledException) { throw new InvalidOperationException("Google n'a pas répondu à temps. Recommencez dans quelques minutes."); }
        catch (HttpRequestException) { throw new InvalidOperationException("Impossible de joindre Google. Vérifiez la connexion Internet."); }
        catch (JsonException) { throw new InvalidOperationException("La réponse de Google est illisible. Recommencez dans quelques minutes."); }
    }

    private static JsonObject Reduce(string body)
    {
        var lh = JsonNode.Parse(body)?["lighthouseResult"];
        var cats = new JsonObject();
        foreach (var c in Categories)
            cats[c] = new JsonObject { ["score"] = lh?["categories"]?[c]?["score"]?.DeepClone() };
        const string lcp = "largest-contentful-paint";
        return new JsonObject
        {
            ["lighthouseResult"] = new JsonObject
            {
                ["categories"] = cats,
                ["audits"] = new JsonObject { [lcp] = new JsonObject { ["numericValue"] = lh?["audits"]?[lcp]?["numericValue"]?.DeepClone() } },
                ["runtimeError"] = lh?["runtimeError"]?.DeepClone()
            }
        };
    }

    /// <summary>Traduit un refus de Google en une phrase qui dit quoi faire.</summary>
    private static string Explain(HttpStatusCode status, string body)
    {
        if (body.Contains("API_KEY_INVALID") || status == HttpStatusCode.Unauthorized)
            return "Google refuse la clé PageSpeed. Vérifiez-la dans Réglages → Rapports mensuels.";
        return status switch
        {
            HttpStatusCode.Forbidden => "La clé n'a pas accès à PageSpeed. Dans Google Cloud, activez « PageSpeed Insights API » et vérifiez les restrictions de la clé.",
            HttpStatusCode.TooManyRequests => "Trop de mesures demandées à Google. Recommencez dans quelques minutes.",
            HttpStatusCode.BadRequest or HttpStatusCode.InternalServerError => "Google n'a pas réussi à mesurer ce site. Vérifiez qu'il est en ligne et que son adresse est juste, puis recommencez.",
            _ => $"Google a répondu par une erreur ({(int)status}). Recommencez dans quelques minutes."
        };
    }
}
