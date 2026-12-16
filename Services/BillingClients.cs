using System.Text.Json.Nodes;
using TimeTracker.Data;
using TimeTracker.Models;

namespace TimeTracker.Services;

/// <summary>Fiche client du Gestionnaire de facturation (lue dans le JSON de la facturation).</summary>
public record BillingClient(string Id, string Nom, string Type, string Adresse, string Siren, string Tva, string Email)
{
    /// <summary>Texte affiché dans la liste du dialogue Projet.</summary>
    public override string ToString() => Nom;

    /// <summary>Résumé sous la liste : première ligne d'adresse et SIREN.</summary>
    public string Summary => string.Join(" · ", new[] { Adresse.Split('\n')[0].Trim(), Siren.Length > 0 ? "SIREN/SIRET " + Siren : "" }
        .Where(s => s.Length > 0));
}

/// <summary>
/// Lien entre les projets du suivi du temps et les clients du Gestionnaire de facturation.
/// Les clients ne sont créés et modifiés que dans la facturation ; un projet garde l'id de sa
/// fiche client (projects.client_id) et une copie de ses coordonnées, tenue à jour ici.
/// </summary>
public static class BillingClients
{
    /// <summary>Clients de la facturation, triés par nom. Liste vide si la facturation n'a jamais été ouverte.</summary>
    public static List<BillingClient> List(Repository repo)
    {
        var store = Parse(repo.GetBillingStore());
        if (store?["clients"] is not JsonArray arr) return new();
        return arr.OfType<JsonObject>()
            .Select(ToClient)
            .Where(c => c.Id.Length > 0)
            .OrderBy(c => c.Nom, StringComparer.CurrentCultureIgnoreCase)
            .ToList();
    }

    /// <summary>
    /// Migration (une fois, au démarrage) : rattache chaque projet qui a un nom de client tapé à la
    /// main mais pas encore de fiche. Même nom (sans tenir compte de la casse) = même client ;
    /// sinon une fiche est créée dans la facturation avec l'adresse, le SIRET… du projet.
    /// Renvoie le nombre de projets rattachés et de fiches créées.
    /// </summary>
    public static (int Linked, int Created) MigrateProjects(Repository repo)
    {
        var todo = repo.GetProjects().Where(p => p.ClientId is null && !string.IsNullOrWhiteSpace(p.ClientName)).ToList();
        if (todo.Count == 0) return (0, 0);

        var raw = repo.GetBillingStore();
        // Facturation jamais ouverte : on crée un JSON minimal. « firstRun » demande à la page de
        // reprendre quand même les coordonnées de l'entreprise à sa première ouverture.
        var store = Parse(raw) ?? new JsonObject { ["version"] = 1, ["firstRun"] = true };
        if (store["clients"] is not JsonArray clients) store["clients"] = clients = new JsonArray();

        int linked = 0, created = 0;
        foreach (var p in todo)
        {
            var name = p.ClientName!.Trim();
            var found = clients.OfType<JsonObject>()
                .FirstOrDefault(c => string.Equals(((string?)c["nom"] ?? "").Trim(), name, StringComparison.CurrentCultureIgnoreCase));
            if (found is null)
            {
                found = new JsonObject
                {
                    ["id"] = NewId(),
                    ["nom"] = name,
                    ["type"] = "pro",
                    ["contact"] = "",
                    ["adresse"] = (p.ClientAddress ?? "").Replace("\r\n", "\n").Trim(),
                    ["siren"] = p.ClientSiret ?? "",
                    ["tva"] = p.ClientVat ?? "",
                    ["email"] = p.ClientEmail ?? "",
                    ["tel"] = "",
                    ["notes"] = $"Créé automatiquement depuis le projet « {p.Name} » du suivi du temps."
                };
                clients.Add(found);
                created++;
            }
            p.ClientId = (string?)found["id"];
            repo.UpdateProject(p);
            linked++;
        }
        if (created > 0) repo.SetBillingStoreJson(store.ToJsonString());
        return (linked, created);
    }

    /// <summary>
    /// Après chaque enregistrement de la facturation : recopie le nom, l'adresse, le SIRET… de la
    /// fiche client dans les projets rattachés (un client renommé l'est aussi dans le suivi du temps).
    /// Un client supprimé de la facturation laisse le projet tel quel (dernière copie connue).
    /// </summary>
    public static bool SyncProjects(Repository repo, string storeJson)
    {
        var store = Parse(storeJson);
        if (store?["clients"] is not JsonArray arr) return false;
        var byId = arr.OfType<JsonObject>().Select(ToClient).Where(c => c.Id.Length > 0)
            .GroupBy(c => c.Id).ToDictionary(g => g.Key, g => g.First());
        var changed = false;
        foreach (var p in repo.GetProjects())
        {
            if (p.ClientId is null || !byId.TryGetValue(p.ClientId, out var c)) continue;
            if (Apply(p, c)) { repo.UpdateProject(p); changed = true; }
        }
        return changed;
    }

    /// <summary>Recopie la fiche client dans le projet. Renvoie vrai si quelque chose a changé.</summary>
    public static bool Apply(Project p, BillingClient? c)
    {
        string? n(string s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        var before = (p.ClientId, p.ClientName, p.ClientAddress, p.ClientSiret, p.ClientVat, p.ClientEmail);
        p.ClientId = c?.Id;
        p.ClientName = c is null ? null : n(c.Nom);
        p.ClientAddress = c is null ? null : n(c.Adresse);
        p.ClientSiret = c is null ? null : n(c.Siren);
        p.ClientVat = c is null ? null : n(c.Tva);
        p.ClientEmail = c is null ? null : n(c.Email);
        return before != (p.ClientId, p.ClientName, p.ClientAddress, p.ClientSiret, p.ClientVat, p.ClientEmail);
    }

    // ------------------------------------------------------------------

    private static JsonObject? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonNode.Parse(json) as JsonObject; }
        catch { return null; }
    }

    private static BillingClient ToClient(JsonObject c)
    {
        string s(string k) => c[k] is JsonValue v && v.TryGetValue<string>(out var x) ? x : "";
        return new BillingClient(s("id"), s("nom").Trim(), s("type"), s("adresse"), s("siren"), s("tva"), s("email"));
    }

    /// <summary>Même forme que les identifiants créés par la page de facturation.</summary>
    private static string NewId() => "tt" + Guid.NewGuid().ToString("N")[..12];
}
