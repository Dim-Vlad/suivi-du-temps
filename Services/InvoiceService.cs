using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using TimeTracker.Models;

namespace TimeTracker.Services;

/// <summary>
/// Génère une facture / un récapitulatif PDF pour un projet et une période.
/// </summary>
public static class InvoiceService
{
    private static readonly CultureInfo Fr = CultureInfo.GetCultureInfo("fr-FR");

    /// <summary>Coordonnées de l'émetteur (mon entreprise), issues des réglages.</summary>
    public record Issuer(
        string? Name = null, string? Address = null, string? Siret = null,
        string? Vat = null, string? Email = null, string? Phone = null, string? Iban = null,
        string? Bic = null, string? LogoPath = null, string? Country = null,
        int PaymentDays = 30, string? Tagline = null, string? Website = null,
        string? LegalForm = null, string? Capital = null, string? Rcs = null,
        string? Insurance = null, decimal VatRate = 0m)
    {
        public bool HasAny =>
            !string.IsNullOrWhiteSpace(Name) || !string.IsNullOrWhiteSpace(Address) ||
            !string.IsNullOrWhiteSpace(Siret) || !string.IsNullOrWhiteSpace(Vat) ||
            !string.IsNullOrWhiteSpace(Email) || !string.IsNullOrWhiteSpace(Phone) ||
            !string.IsNullOrWhiteSpace(Iban);
    }

    /// <summary>Une ligne de la facture (une sous-tâche, ou le projet entier).</summary>
    /// <param name="SubDescription">Détail affiché en gris sous la description (ex. tâches réalisées).</param>
    public record Line(string Description, double RealHours, double BilledHours, decimal Rate,
        string? SubDescription = null, decimal VatRate = 0m)
    {
        public decimal Amount => System.Math.Round((decimal)BilledHours * Rate, 2);
        /// <summary>Montant de TVA de la ligne (arrondi au centime).</summary>
        public decimal VatAmount => System.Math.Round(Amount * VatRate / 100m, 2);
    }

    /// <summary>Un sous-total de TVA regroupé par taux (pour l'affichage et Factur-X).</summary>
    public record VatGroup(decimal Rate, decimal BaseHt, decimal Vat);

    /// <summary>Totaux TVA calculés à partir des lignes (regroupés par taux de TVA).</summary>
    public static IReadOnlyList<VatGroup> VatBreakdown(IReadOnlyList<Line> lines) =>
        lines.GroupBy(l => l.VatRate)
             .OrderBy(g => g.Key)
             .Select(g => new VatGroup(
                 g.Key,
                 g.Sum(l => l.Amount),
                 System.Math.Round(g.Sum(l => l.Amount) * g.Key / 100m, 2)))
             .ToList();

    /// <summary>Contenu complet d'une facture, prêt à être rendu en PDF.</summary>
    public record Data(
        Project Project,
        string PeriodLabel,
        DateTime? FromUtc,
        DateTime? ToUtc,
        int RoundingMinutes,
        IReadOnlyList<Line> Lines,
        string? Number = null,
        string? ProjectTitle = null,
        string? PeriodText = null,
        // Période de réalisation à afficher (pré-remplissage des dates du dialogue).
        // Peut différer de From/To (qui servent au filtrage/marquage des sessions).
        DateTime? RealizedFromUtc = null,
        DateTime? RealizedToUtc = null)
    {
        public decimal Total => Lines.Sum(l => l.Amount);
    }

    static InvoiceService()
    {
        // QuestPDF — licence communautaire (gratuite).
        QuestPDF.Settings.License = LicenseType.Community;
    }

    /// <summary>
    /// Ligne « forme juridique au capital de X € » construite depuis l'émetteur
    /// (null si ni forme juridique ni capital ne sont renseignés).
    /// </summary>
    private static string? LegalLine(Issuer issuer)
    {
        bool hasForm = !string.IsNullOrWhiteSpace(issuer.LegalForm);
        bool hasCap = !string.IsNullOrWhiteSpace(issuer.Capital);
        if (hasForm && hasCap) return $"{issuer.LegalForm!.Trim()} au capital de {issuer.Capital!.Trim()} €";
        if (hasForm) return issuer.LegalForm!.Trim();
        if (hasCap) return $"Capital social : {issuer.Capital!.Trim()} €";
        return null;
    }

    /// <summary>Ancienne API : une seule ligne pour tout le projet.</summary>
    public static void Generate(string path, Project project, string periodLabel,
        DateTime? fromUtc, DateTime? toUtc, Issuer? issuer = null)
    {
        var line = new Line(project.Name, project.Hours, project.BilledHours, project.HourlyRate);
        var data = new Data(project, periodLabel, fromUtc, toUtc, project.RoundingMinutes, new[] { line });
        Generate(path, data, issuer);
    }

    /// <summary>Génère le PDF à partir d'un contenu de facture (lignes éventuellement éditées).</summary>
    public static void Generate(string path, Data data, Issuer? issuer = null)
    {
        issuer ??= new Issuer();
        var project = data.Project;
        bool hasClient =
            !string.IsNullOrWhiteSpace(project.ClientName) || !string.IsNullOrWhiteSpace(project.ClientAddress) ||
            !string.IsNullOrWhiteSpace(project.ClientSiret) || !string.IsNullOrWhiteSpace(project.ClientVat) ||
            !string.IsNullOrWhiteSpace(project.ClientEmail);

        string Money(decimal d) => d.ToString("0.00", Fr) + " €";
        string Hrs(double h) => h.ToString("0.00", Fr) + " h";
        string Pct(decimal r) => r.ToString("0.##", Fr) + " %";
        string D(DateTime d) => d.ToString("dd/MM/yyyy", Fr);
        string Flat(string? s) => string.IsNullOrWhiteSpace(s)
            ? "" : s.Replace("\r\n", " · ").Replace("\r", " · ").Replace("\n", " · ").Trim();

        // Dates : émission aujourd'hui, échéance selon le délai de paiement (défaut 30 j ;
        // 0 = paiement à réception, échéance le jour même).
        var paymentDays = issuer.PaymentDays >= 0 ? issuer.PaymentDays : 30;
        var emission = DateTime.Now;
        var echeance = emission.AddDays(paymentDays);
        bool onReceipt = paymentDays == 0;
        string echeanceText = onReceipt ? "À réception" : D(echeance);

        // Titre du projet et période affichés (surchargeables à la génération).
        var projectTitle = string.IsNullOrWhiteSpace(data.ProjectTitle) ? project.Name : data.ProjectTitle!.Trim();
        string periodText;
        if (!string.IsNullOrWhiteSpace(data.PeriodText))
            periodText = data.PeriodText!.Trim();
        else if (data.FromUtc is not null || data.ToUtc is not null)
        {
            var pf = data.FromUtc?.ToLocalTime().ToString("dd/MM/yyyy", Fr) ?? "début";
            var pt = data.ToUtc?.ToLocalTime().AddSeconds(-1).ToString("dd/MM/yyyy", Fr) ?? "aujourd'hui";
            periodText = $"du {pf} au {pt}";
        }
        else periodText = string.IsNullOrWhiteSpace(data.PeriodLabel) ? "—" : data.PeriodLabel;

        // TVA : calculée à partir des taux par ligne (regroupés par taux). Aucun taux > 0
        // ⇒ franchise en base de TVA (mention art. 293 B du CGI), « Net à payer » = Total HT.
        var vatGroups = VatBreakdown(data.Lines);
        decimal totalHt = data.Total;
        decimal totalVat = vatGroups.Sum(g => g.Vat);
        decimal totalTtc = totalHt + totalVat;
        bool hasVat = totalVat > 0m;
        bool franchise = !hasVat;

        // Références facultatives (bon de commande / réf. client, réf. devis).
        bool hasRefs = !string.IsNullOrWhiteSpace(project.OrderRef) || !string.IsNullOrWhiteSpace(project.QuoteRef);

        // Palette du modèle normalisé DG-Dev.
        const string Navy = "#1B1F3B", Teal = "#1F9E89", Grey = "#5B6075",
                     Line = "#E3E5EE", BgSoft = "#F6F7FB", White = "#FFFFFF";

        var doc = Document.Create(container =>
        {
            container.Page(page =>
            {
                page.Margin(40);
                page.Size(PageSizes.A4);
                page.DefaultTextStyle(x => x.FontSize(10.5f).FontColor(Navy).LineHeight(1.35f));

                // Logo (facultatif) : chargé en mémoire pour ne pas verrouiller le fichier.
                byte[]? logoBytes = null;
                if (!string.IsNullOrWhiteSpace(issuer.LogoPath) && File.Exists(issuer.LogoPath))
                {
                    try { logoBytes = File.ReadAllBytes(issuer.LogoPath); } catch { logoBytes = null; }
                }

                // ---------- EN-TÊTE ----------
                page.Header().Row(header =>
                {
                    header.RelativeItem().Column(col =>
                    {
                        col.Item().Text("Facture").FontSize(26).Bold().FontColor(Navy);
                        col.Item().PaddingTop(6).Column(m =>
                        {
                            if (!string.IsNullOrWhiteSpace(data.Number))
                                m.Item().Text(t => { t.Span("N° ").FontColor(Grey); t.Span(data.Number!).SemiBold(); });
                            m.Item().Text(t => { t.Span("Date d'émission : ").FontColor(Grey); t.Span(D(emission)).SemiBold(); });
                            m.Item().Text(t => { t.Span("Date d'échéance : ").FontColor(Grey); t.Span(echeanceText).SemiBold(); });
                        });
                    });

                    if (logoBytes is not null)
                        header.ConstantItem(200).AlignRight().AlignTop()
                              .MaxHeight(64).Image(logoBytes).FitArea();
                });

                page.Content().PaddingTop(22).Column(col =>
                {
                    col.Spacing(18);

                    // ---------- PARTIES (Émetteur / Facturé à) ----------
                    col.Item().Row(row =>
                    {
                        row.RelativeItem().Background(BgSoft).Padding(14).Column(c =>
                        {
                            c.Item().PaddingBottom(4).Text("ÉMETTEUR").FontSize(8).FontColor(Grey).SemiBold();

                            // Infos perso : nom (gras) + sous-titre + adresse.
                            c.Item().Column(g =>
                            {
                                g.Spacing(1);
                                if (!string.IsNullOrWhiteSpace(issuer.Name)) g.Item().Text(issuer.Name!).FontSize(11.5f).Bold();
                                // Forme juridique (+ capital social si renseigné).
                                var legal = LegalLine(issuer);
                                if (!string.IsNullOrWhiteSpace(legal)) g.Item().Text(legal!).FontColor(Grey);
                                if (!string.IsNullOrWhiteSpace(issuer.Tagline)) g.Item().Text(issuer.Tagline!).FontColor(Grey);
                                if (!string.IsNullOrWhiteSpace(issuer.Address)) g.Item().Text(issuer.Address!);
                            });

                            // Identité fiscale : SIRET + RCS + TVA.
                            if (!string.IsNullOrWhiteSpace(issuer.Siret) || !string.IsNullOrWhiteSpace(issuer.Rcs)
                                || !string.IsNullOrWhiteSpace(issuer.Vat))
                                c.Item().PaddingTop(8).Column(g =>
                                {
                                    g.Spacing(1);
                                    if (!string.IsNullOrWhiteSpace(issuer.Siret)) g.Item().Text($"SIRET : {issuer.Siret}");
                                    if (!string.IsNullOrWhiteSpace(issuer.Rcs)) g.Item().Text(issuer.Rcs!);
                                    if (!string.IsNullOrWhiteSpace(issuer.Vat)) g.Item().Text($"TVA : {issuer.Vat}");
                                });

                            // Contact + site web.
                            var contact = string.Join(" · ",
                                new[] { issuer.Email, issuer.Phone }.Where(s => !string.IsNullOrWhiteSpace(s)));
                            if (!string.IsNullOrWhiteSpace(contact) || !string.IsNullOrWhiteSpace(issuer.Website))
                                c.Item().PaddingTop(8).Column(g =>
                                {
                                    g.Spacing(1);
                                    if (!string.IsNullOrWhiteSpace(contact)) g.Item().Text(contact);
                                    if (!string.IsNullOrWhiteSpace(issuer.Website)) g.Item().Text(issuer.Website!);
                                });
                        });
                        row.ConstantItem(20);
                        row.RelativeItem().Border(1).BorderColor(Line).Padding(14).Column(c =>
                        {
                            c.Spacing(1);
                            c.Item().PaddingBottom(4).Text("FACTURÉ À").FontSize(8).FontColor(Grey).SemiBold();
                            if (hasClient)
                            {
                                if (!string.IsNullOrWhiteSpace(project.ClientName)) c.Item().Text(project.ClientName!).FontSize(11.5f).Bold();
                                if (!string.IsNullOrWhiteSpace(project.ClientAddress)) c.Item().Text(project.ClientAddress!);
                                if (!string.IsNullOrWhiteSpace(project.ClientSiret)) c.Item().Text($"SIRET : {project.ClientSiret}");
                                if (!string.IsNullOrWhiteSpace(project.ClientVat)) c.Item().Text($"TVA : {project.ClientVat}");
                                if (!string.IsNullOrWhiteSpace(project.ClientEmail)) c.Item().Text(project.ClientEmail!);
                            }
                            else c.Item().Text("—").FontColor(Grey);
                        });
                    });

                    // ---------- OBJET / PÉRIODE ----------
                    col.Item().BorderTop(2).BorderColor(Navy).PaddingTop(8).Row(row =>
                    {
                        row.RelativeItem().Column(c =>
                        {
                            c.Item().Text("PROJET").FontSize(8).FontColor(Grey).SemiBold();
                            c.Item().Text(projectTitle);
                        });
                        row.RelativeItem().Column(c =>
                        {
                            c.Item().Text("PÉRIODE DE RÉALISATION").FontSize(8).FontColor(Grey).SemiBold();
                            c.Item().Text(periodText);
                        });
                    });

                    // ---------- RÉFÉRENCES (bon de commande / client, devis) ----------
                    if (hasRefs)
                        col.Item().Row(row =>
                        {
                            row.RelativeItem().Column(c =>
                            {
                                c.Item().Text("COMMANDE / RÉF. CLIENT").FontSize(8).FontColor(Grey).SemiBold();
                                c.Item().Text(string.IsNullOrWhiteSpace(project.OrderRef) ? "—" : project.OrderRef!);
                            });
                            row.RelativeItem().Column(c =>
                            {
                                c.Item().Text("RÉFÉRENCE DEVIS").FontSize(8).FontColor(Grey).SemiBold();
                                c.Item().Text(string.IsNullOrWhiteSpace(project.QuoteRef) ? "—" : project.QuoteRef!);
                            });
                        });

                    // ---------- TABLEAU DES PRESTATIONS ----------
                    col.Item().Table(table =>
                    {
                        table.ColumnsDefinition(c =>
                        {
                            c.RelativeColumn(5);
                            c.RelativeColumn(2);
                            c.RelativeColumn(2);
                            if (hasVat) c.RelativeColumn(1.4f);
                            c.RelativeColumn(2);
                        });

                        void Head(string s, bool right)
                        {
                            var cell = table.Cell().BorderBottom(1).BorderColor(Navy)
                                            .PaddingVertical(8).PaddingHorizontal(4);
                            (right ? cell.AlignRight() : cell)
                                .Text(s.ToUpperInvariant()).FontSize(8.5f).FontColor(Grey).SemiBold();
                        }

                        Head("Description", false);
                        Head("Quantité", true);
                        Head("Prix unitaire HT", true);
                        if (hasVat) Head("TVA", true);
                        Head("Total HT", true);

                        void Num(string s, bool strong = false)
                        {
                            table.Cell().BorderBottom(0.5f).BorderColor(Line)
                                 .PaddingVertical(9).PaddingHorizontal(4).AlignRight()
                                 .Text(t => { var sp = t.Span(s); if (strong) sp.SemiBold(); });
                        }

                        foreach (var line in data.Lines)
                        {
                            table.Cell().BorderBottom(0.5f).BorderColor(Line)
                                 .PaddingVertical(9).PaddingHorizontal(4).Column(dc =>
                            {
                                dc.Item().Text(line.Description);
                                if (!string.IsNullOrWhiteSpace(line.SubDescription))
                                    dc.Item().Text(line.SubDescription!.Trim())
                                      .FontSize(9).FontColor(Grey);
                            });
                            Num(Hrs(line.BilledHours));
                            Num(line.Rate > 0 ? Money(line.Rate) : "—");
                            if (hasVat) Num(Pct(line.VatRate));
                            Num(Money(line.Amount), strong: true);
                        }
                    });

                    // ---------- TOTAUX ----------
                    col.Item().Row(row =>
                    {
                        row.RelativeItem();
                        row.ConstantItem(300).Column(tot =>
                        {
                            tot.Item().PaddingVertical(2).Row(x =>
                            {
                                x.RelativeItem().Text("Total HT").FontColor(Grey);
                                x.RelativeItem().AlignRight().Text(Money(totalHt));
                            });
                            if (hasVat)
                            {
                                foreach (var g in vatGroups.Where(g => g.Rate > 0m || g.Vat != 0m))
                                    tot.Item().PaddingVertical(2).Row(x =>
                                    {
                                        x.RelativeItem().Text($"TVA ({Pct(g.Rate)})").FontColor(Grey);
                                        x.RelativeItem().AlignRight().Text(Money(g.Vat));
                                    });
                                tot.Item().PaddingVertical(2).Row(x =>
                                {
                                    x.RelativeItem().Text("Total TTC").FontColor(Grey);
                                    x.RelativeItem().AlignRight().Text(Money(totalTtc));
                                });
                            }
                            tot.Item().PaddingTop(6).Background(Navy).Padding(10).Row(x =>
                            {
                                x.RelativeItem().AlignMiddle().Text("Net à payer").FontColor(White).SemiBold();
                                x.RelativeItem().AlignRight().AlignMiddle()
                                 .Text(Money(totalTtc)).FontColor(White).Bold().FontSize(12.5f);
                            });
                        });
                    });

                    if (franchise)
                        col.Item().AlignRight()
                           .Text("TVA non applicable, art. 293 B du CGI").FontSize(9).FontColor(Grey);

                    // ---------- CONDITIONS ----------
                    col.Item().PaddingTop(6).Row(row =>
                    {
                        row.RelativeItem().Column(c =>
                        {
                            c.Spacing(3);
                            c.Item().Text("RÈGLEMENT").FontSize(9).FontColor(Teal).SemiBold();
                            c.Item().Text(onReceipt
                                ? "Paiement par virement à réception de la facture."
                                : $"Paiement par virement avant le {D(echeance)}.").FontSize(9);
                            if (!string.IsNullOrWhiteSpace(issuer.Name)) c.Item().Text($"Titulaire : {issuer.Name}").FontSize(9);
                            if (!string.IsNullOrWhiteSpace(issuer.Iban)) c.Item().Text($"IBAN : {issuer.Iban}").FontSize(9);
                            if (!string.IsNullOrWhiteSpace(issuer.Bic)) c.Item().Text($"BIC : {issuer.Bic}").FontSize(9);
                            if (!string.IsNullOrWhiteSpace(data.Number))
                                c.Item().Text($"Merci d'indiquer le n° {data.Number} en référence du virement.").FontSize(9);
                        });
                        row.ConstantItem(24);
                        row.RelativeItem().Column(c =>
                        {
                            c.Spacing(3);
                            c.Item().Text("CONDITIONS").FontSize(9).FontColor(Teal).SemiBold();
                            c.Item().Text("Pas d'escompte pour paiement anticipé.").FontSize(9);
                            c.Item().Text("En cas de retard de paiement, des pénalités sont exigibles au taux de 3 fois le taux d'intérêt légal.").FontSize(9);
                            c.Item().Text("Pour les clients professionnels, une indemnité forfaitaire de 40 € pour frais de recouvrement est due en cas de retard (art. L441-10 du Code de commerce).").FontSize(9);
                            if (!string.IsNullOrWhiteSpace(issuer.Insurance))
                                c.Item().PaddingTop(2).Text(issuer.Insurance!).FontSize(9).FontColor(Grey);
                        });
                    });
                });

                // ---------- PIED DE PAGE ----------
                page.Footer().BorderTop(1).BorderColor(Line).PaddingTop(8).AlignCenter().Text(t =>
                {
                    var identity = string.Join(" – ",
                        new[] { issuer.Name, issuer.Tagline }.Where(s => !string.IsNullOrWhiteSpace(s)));
                    // SIRET et RCS figurent déjà dans le bloc émetteur en haut de page :
                    // on ne les répète pas ici pour éviter le doublon.
                    var parts = new[]
                    {
                        string.IsNullOrWhiteSpace(identity) ? null : identity,
                        LegalLine(issuer),
                        Flat(issuer.Address),
                        issuer.Email
                    }.Where(s => !string.IsNullOrWhiteSpace(s));
                    t.Span(string.Join(" · ", parts)).FontSize(8).FontColor(Grey);
                });
            });
        });

        // Métadonnées + PDF/A-3b (prérequis Factur-X : archivage normalisé + pièce jointe).
        doc = doc
            .WithMetadata(new DocumentMetadata
            {
                Title = string.IsNullOrWhiteSpace(data.Number) ? "Facture" : $"Facture {data.Number}",
                Author = issuer.Name ?? "",
                Subject = "Facture"
            })
            .WithSettings(new DocumentSettings { PdfA = true });

        // On génère d'abord le PDF/A-3b dans un fichier temporaire, puis on y embarque
        // le XML Factur-X (profil BASIC) pour produire le PDF hybride final.
        var tmpPdf = Path.Combine(Path.GetTempPath(), "facture-" + Guid.NewGuid().ToString("N") + ".pdf");
        try
        {
            doc.GeneratePdf(tmpPdf);
            FacturXService.Embed(tmpPdf, path, data, issuer);
        }
        finally
        {
            try { if (File.Exists(tmpPdf)) File.Delete(tmpPdf); } catch { /* nettoyage best-effort */ }
        }
    }
}
