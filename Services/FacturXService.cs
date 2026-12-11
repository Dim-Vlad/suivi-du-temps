using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using QuestPDF.Fluent;
using TimeTracker.Models;

namespace TimeTracker.Services;

/// <summary>
/// Génère la facture électronique « Factur-X » (profil BASIC, conforme EN 16931) :
/// un XML CII (UN/CEFACT CrossIndustryInvoice) embarqué dans un PDF/A-3b. Zéro
/// dépendance supplémentaire — tout est produit à la main et embarqué via QuestPDF
/// (DocumentOperation). Le profil BASIC porte le détail des lignes et la ventilation
/// de TVA ; en franchise en base, la catégorie de TVA est « E » (exonéré) au taux 0.
///
/// Références de conformité (profil BASIC) :
///   Guideline  = urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic
///   Namespace XMP (fx) = urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#
///   AFRelationship de la pièce jointe = Data
/// La structure XMP (deux blocs rdf:Description + le schéma d'extension PDF/A)
/// reprend celle du test de conformité officiel de QuestPDF (validé veraPDF + Mustang).
/// </summary>
public static class FacturXService
{
    private const string Urn = "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#";
    private const string Guideline = "urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic";
    private const string ConformanceLevel = "BASIC";
    private const string FranchiseExemptionReason = "Franchise en base de TVA, art. 293 B du CGI";
    private const string AttachmentFileName = "factur-x.xml";

    private static readonly CultureInfo Inv = CultureInfo.InvariantCulture;

    /// <summary>
    /// Embarque le XML Factur-X (profil BASIC) et les métadonnées XMP dans un PDF
    /// déjà généré en PDF/A-3b. <paramref name="pdfInPath"/> et <paramref name="pdfOutPath"/>
    /// peuvent différer (le PDF d'entrée n'est pas modifié).
    /// </summary>
    public static void Embed(string pdfInPath, string pdfOutPath, InvoiceService.Data data, InvoiceService.Issuer issuer)
    {
        var xml = BuildCii(data, issuer);

        // L'API d'embarquement lit la pièce jointe depuis un fichier : on écrit le XML
        // dans un fichier temporaire (UTF-8 sans BOM) le temps de l'opération.
        var tmpXml = Path.Combine(Path.GetTempPath(), "facturx-" + Guid.NewGuid().ToString("N") + ".xml");
        File.WriteAllText(tmpXml, xml, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
        try
        {
            DocumentOperation
                .LoadFile(pdfInPath)
                .AddAttachment(new DocumentOperation.DocumentAttachment
                {
                    // Le nom dans /Names/EmbeddedFiles doit être exactement « factur-x.xml »
                    // (QuestPDF 2024.12.3 utilise Key comme clé de l'arbre des noms).
                    Key = AttachmentFileName,
                    FilePath = tmpXml,
                    AttachmentName = AttachmentFileName,
                    MimeType = "text/xml",
                    Description = "Factur-X Invoice",
                    Relationship = DocumentOperation.DocumentAttachmentRelationship.Data,
                    CreationDate = DateTime.UtcNow,
                    ModificationDate = DateTime.UtcNow
                })
                .ExtendMetadata(XmpFragment())
                .Save(pdfOutPath);
        }
        finally
        {
            try { File.Delete(tmpXml); } catch { /* fichier temporaire : nettoyage best-effort */ }
        }
    }

    /// <summary>
    /// Construit le XML CII (CrossIndustryInvoice), profil BASIC conforme EN 16931 :
    /// lignes détaillées, ventilation de TVA par taux et totaux HT / TVA / TTC.
    /// En franchise en base (aucun taux &gt; 0), la TVA vaut 0 et la catégorie est « E ».
    /// </summary>
    public static string BuildCii(InvoiceService.Data data, InvoiceService.Issuer issuer)
    {
        var project = data.Project;
        string number = string.IsNullOrWhiteSpace(data.Number) ? "SANS-NUMERO" : data.Number!.Trim();
        var emission = DateTime.Now;
        string issueDate = emission.ToString("yyyyMMdd", Inv);
        int paymentDays = issuer.PaymentDays >= 0 ? issuer.PaymentDays : 30;
        string dueDate = emission.AddDays(paymentDays).ToString("yyyyMMdd", Inv);

        // Ventilation de TVA par taux + totaux.
        var vatGroups = InvoiceService.VatBreakdown(data.Lines);
        decimal totalHt = data.Total;
        decimal totalVat = vatGroups.Sum(g => g.Vat);
        decimal totalTtc = totalHt + totalVat;
        bool franchise = totalVat <= 0m;   // aucune TVA appliquée → exonéré art. 293 B
        // Catégorie TVA d'un taux : « E » (exonéré) en franchise, sinon « S » (taux normal).
        string Cat(decimal rate) => franchise ? "E" : "S";

        string M(decimal d) => d.ToString("0.00", Inv);
        string Q(double h) => h.ToString("0.####", Inv);
        string P(decimal r) => r.ToString("0.00", Inv);

        string sellerName = NonEmpty(issuer.Name, "Émetteur");
        string? sellerSiren = Siren(issuer.Siret);
        string country = NonEmpty(issuer.Country, "FR").ToUpperInvariant();
        var (sellerPost, sellerCity, sellerLine) = SplitAddress(issuer.Address);
        // BT-31 : n'émettre le n° de TVA que s'il est valide (préfixe pays ISO 3166-1
        // alpha-2). Micro-entreprise en franchise de TVA : pas de n° → pas de BT-31.
        string? sellerVat = NormalizeVat(issuer.Vat);

        string buyerName = NonEmpty(project.ClientName, "Client");
        string? buyerSiren = Siren(project.ClientSiret);
        var (buyerPost, buyerCity, buyerLine) = SplitAddress(project.ClientAddress);
        string? orderRef = string.IsNullOrWhiteSpace(project.OrderRef) ? null : project.OrderRef!.Trim();

        var sb = new StringBuilder(4096);
        sb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
        sb.Append("<rsm:CrossIndustryInvoice");
        sb.Append(" xmlns:rsm=\"urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100\"");
        sb.Append(" xmlns:qdt=\"urn:un:unece:uncefact:data:standard:QualifiedDataType:100\"");
        sb.Append(" xmlns:ram=\"urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100\"");
        sb.Append(" xmlns:udt=\"urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100\"");
        sb.Append(" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">\n");

        // Contexte : processus métier (A1) + profil BASIC (EN 16931).
        sb.Append("  <rsm:ExchangedDocumentContext>\n");
        sb.Append("    <ram:BusinessProcessSpecifiedDocumentContextParameter>\n");
        sb.Append("      <ram:ID>A1</ram:ID>\n");
        sb.Append("    </ram:BusinessProcessSpecifiedDocumentContextParameter>\n");
        sb.Append("    <ram:GuidelineSpecifiedDocumentContextParameter>\n");
        sb.Append("      <ram:ID>").Append(Guideline).Append("</ram:ID>\n");
        sb.Append("    </ram:GuidelineSpecifiedDocumentContextParameter>\n");
        sb.Append("  </rsm:ExchangedDocumentContext>\n");

        // En-tête : n° de facture, type 380 (facture commerciale), date d'émission.
        sb.Append("  <rsm:ExchangedDocument>\n");
        sb.Append("    <ram:ID>").Append(Esc(number)).Append("</ram:ID>\n");
        sb.Append("    <ram:TypeCode>380</ram:TypeCode>\n");
        sb.Append("    <ram:IssueDateTime>\n");
        sb.Append("      <udt:DateTimeString format=\"102\">").Append(issueDate).Append("</udt:DateTimeString>\n");
        sb.Append("    </ram:IssueDateTime>\n");
        sb.Append("  </rsm:ExchangedDocument>\n");

        sb.Append("  <rsm:SupplyChainTradeTransaction>\n");

        // --- Lignes détaillées (BG-25) ---
        int lineNo = 0;
        foreach (var line in data.Lines)
        {
            lineNo++;
            sb.Append("    <ram:IncludedSupplyChainTradeLineItem>\n");
            sb.Append("      <ram:AssociatedDocumentLineDocument>\n");
            sb.Append("        <ram:LineID>").Append(lineNo).Append("</ram:LineID>\n");
            sb.Append("      </ram:AssociatedDocumentLineDocument>\n");
            sb.Append("      <ram:SpecifiedTradeProduct>\n");
            sb.Append("        <ram:Name>").Append(Esc(NonEmpty(line.Description, "Prestation"))).Append("</ram:Name>\n");
            sb.Append("      </ram:SpecifiedTradeProduct>\n");
            sb.Append("      <ram:SpecifiedLineTradeAgreement>\n");
            sb.Append("        <ram:NetPriceProductTradePrice>\n");
            sb.Append("          <ram:ChargeAmount>").Append(M(line.Rate)).Append("</ram:ChargeAmount>\n");
            sb.Append("        </ram:NetPriceProductTradePrice>\n");
            sb.Append("      </ram:SpecifiedLineTradeAgreement>\n");
            sb.Append("      <ram:SpecifiedLineTradeDelivery>\n");
            sb.Append("        <ram:BilledQuantity unitCode=\"HUR\">").Append(Q(line.BilledHours)).Append("</ram:BilledQuantity>\n");
            sb.Append("      </ram:SpecifiedLineTradeDelivery>\n");
            sb.Append("      <ram:SpecifiedLineTradeSettlement>\n");
            sb.Append("        <ram:ApplicableTradeTax>\n");
            sb.Append("          <ram:TypeCode>VAT</ram:TypeCode>\n");
            sb.Append("          <ram:CategoryCode>").Append(Cat(line.VatRate)).Append("</ram:CategoryCode>\n");
            sb.Append("          <ram:RateApplicablePercent>").Append(P(line.VatRate)).Append("</ram:RateApplicablePercent>\n");
            sb.Append("        </ram:ApplicableTradeTax>\n");
            sb.Append("        <ram:SpecifiedTradeSettlementLineMonetarySummation>\n");
            sb.Append("          <ram:LineTotalAmount>").Append(M(line.Amount)).Append("</ram:LineTotalAmount>\n");
            sb.Append("        </ram:SpecifiedTradeSettlementLineMonetarySummation>\n");
            sb.Append("      </ram:SpecifiedLineTradeSettlement>\n");
            sb.Append("    </ram:IncludedSupplyChainTradeLineItem>\n");
        }

        // --- Accord : vendeur (moi) + acheteur (client) + réf. commande ---
        sb.Append("    <ram:ApplicableHeaderTradeAgreement>\n");
        if (orderRef is not null)
            sb.Append("      <ram:BuyerReference>").Append(Esc(orderRef)).Append("</ram:BuyerReference>\n");

        sb.Append("      <ram:SellerTradeParty>\n");
        sb.Append("        <ram:Name>").Append(Esc(sellerName)).Append("</ram:Name>\n");
        if (sellerSiren is not null)
        {
            sb.Append("        <ram:SpecifiedLegalOrganization>\n");
            sb.Append("          <ram:ID schemeID=\"0002\">").Append(sellerSiren).Append("</ram:ID>\n");
            sb.Append("        </ram:SpecifiedLegalOrganization>\n");
        }
        sb.Append("        <ram:PostalTradeAddress>\n");
        if (sellerPost is not null) sb.Append("          <ram:PostcodeCode>").Append(Esc(sellerPost)).Append("</ram:PostcodeCode>\n");
        if (sellerLine is not null) sb.Append("          <ram:LineOne>").Append(Esc(sellerLine)).Append("</ram:LineOne>\n");
        if (sellerCity is not null) sb.Append("          <ram:CityName>").Append(Esc(sellerCity)).Append("</ram:CityName>\n");
        sb.Append("          <ram:CountryID>").Append(Esc(country)).Append("</ram:CountryID>\n");
        sb.Append("        </ram:PostalTradeAddress>\n");
        if (sellerVat is not null)
        {
            sb.Append("        <ram:SpecifiedTaxRegistration>\n");
            sb.Append("          <ram:ID schemeID=\"VA\">").Append(Esc(sellerVat)).Append("</ram:ID>\n");
            sb.Append("        </ram:SpecifiedTaxRegistration>\n");
        }
        sb.Append("      </ram:SellerTradeParty>\n");

        sb.Append("      <ram:BuyerTradeParty>\n");
        sb.Append("        <ram:Name>").Append(Esc(buyerName)).Append("</ram:Name>\n");
        if (buyerSiren is not null)
        {
            sb.Append("        <ram:SpecifiedLegalOrganization>\n");
            sb.Append("          <ram:ID schemeID=\"0002\">").Append(buyerSiren).Append("</ram:ID>\n");
            sb.Append("        </ram:SpecifiedLegalOrganization>\n");
        }
        // BG-8 : l'adresse de l'acheteur exige au moins le code pays (BT-55).
        sb.Append("        <ram:PostalTradeAddress>\n");
        if (buyerPost is not null) sb.Append("          <ram:PostcodeCode>").Append(Esc(buyerPost)).Append("</ram:PostcodeCode>\n");
        if (buyerLine is not null) sb.Append("          <ram:LineOne>").Append(Esc(buyerLine)).Append("</ram:LineOne>\n");
        if (buyerCity is not null) sb.Append("          <ram:CityName>").Append(Esc(buyerCity)).Append("</ram:CityName>\n");
        sb.Append("          <ram:CountryID>").Append(Esc(country)).Append("</ram:CountryID>\n");
        sb.Append("        </ram:PostalTradeAddress>\n");
        sb.Append("      </ram:BuyerTradeParty>\n");

        if (orderRef is not null)
        {
            sb.Append("      <ram:BuyerOrderReferencedDocument>\n");
            sb.Append("        <ram:IssuerAssignedID>").Append(Esc(orderRef)).Append("</ram:IssuerAssignedID>\n");
            sb.Append("      </ram:BuyerOrderReferencedDocument>\n");
        }
        sb.Append("    </ram:ApplicableHeaderTradeAgreement>\n");

        // Livraison : date non renseignée en BASIC.
        sb.Append("    <ram:ApplicableHeaderTradeDelivery/>\n");

        // --- Règlement : devise, ventilation de TVA, échéance, totaux ---
        sb.Append("    <ram:ApplicableHeaderTradeSettlement>\n");
        sb.Append("      <ram:InvoiceCurrencyCode>EUR</ram:InvoiceCurrencyCode>\n");

        foreach (var g in vatGroups)
        {
            sb.Append("      <ram:ApplicableTradeTax>\n");
            sb.Append("        <ram:CalculatedAmount>").Append(M(g.Vat)).Append("</ram:CalculatedAmount>\n");
            sb.Append("        <ram:TypeCode>VAT</ram:TypeCode>\n");
            if (Cat(g.Rate) == "E")
                sb.Append("        <ram:ExemptionReason>").Append(Esc(FranchiseExemptionReason)).Append("</ram:ExemptionReason>\n");
            sb.Append("        <ram:BasisAmount>").Append(M(g.BaseHt)).Append("</ram:BasisAmount>\n");
            sb.Append("        <ram:CategoryCode>").Append(Cat(g.Rate)).Append("</ram:CategoryCode>\n");
            sb.Append("        <ram:RateApplicablePercent>").Append(P(g.Rate)).Append("</ram:RateApplicablePercent>\n");
            sb.Append("      </ram:ApplicableTradeTax>\n");
        }

        sb.Append("      <ram:SpecifiedTradePaymentTerms>\n");
        sb.Append("        <ram:DueDateDateTime>\n");
        sb.Append("          <udt:DateTimeString format=\"102\">").Append(dueDate).Append("</udt:DateTimeString>\n");
        sb.Append("        </ram:DueDateDateTime>\n");
        sb.Append("      </ram:SpecifiedTradePaymentTerms>\n");

        sb.Append("      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>\n");
        sb.Append("        <ram:LineTotalAmount>").Append(M(totalHt)).Append("</ram:LineTotalAmount>\n");
        sb.Append("        <ram:TaxBasisTotalAmount>").Append(M(totalHt)).Append("</ram:TaxBasisTotalAmount>\n");
        sb.Append("        <ram:TaxTotalAmount currencyID=\"EUR\">").Append(M(totalVat)).Append("</ram:TaxTotalAmount>\n");
        sb.Append("        <ram:GrandTotalAmount>").Append(M(totalTtc)).Append("</ram:GrandTotalAmount>\n");
        sb.Append("        <ram:DuePayableAmount>").Append(M(totalTtc)).Append("</ram:DuePayableAmount>\n");
        sb.Append("      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>\n");
        sb.Append("    </ram:ApplicableHeaderTradeSettlement>\n");

        sb.Append("  </rsm:SupplyChainTradeTransaction>\n");
        sb.Append("</rsm:CrossIndustryInvoice>\n");
        return sb.ToString();
    }

    /// <summary>
    /// Décompose une adresse libre (multi-lignes) en (code postal, ville, 1re ligne)
    /// pour l'adresse postale CII. Best-effort : on cherche une ligne « 75001 Paris ».
    /// </summary>
    private static (string? Postcode, string? City, string? LineOne) SplitAddress(string? address)
    {
        if (string.IsNullOrWhiteSpace(address)) return (null, null, null);
        var lines = address.Replace("\r\n", "\n").Replace("\r", "\n")
            .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (lines.Length == 0) return (null, null, null);

        string? postcode = null, city = null;
        foreach (var l in lines)
        {
            var m = System.Text.RegularExpressions.Regex.Match(l, @"^(\d{5})\s+(.+)$");
            if (m.Success) { postcode = m.Groups[1].Value; city = m.Groups[2].Value.Trim(); break; }
        }
        // La 1re ligne (hors ligne code postal/ville) sert de LineOne.
        string? lineOne = lines.FirstOrDefault(l =>
            !System.Text.RegularExpressions.Regex.IsMatch(l, @"^\d{5}\s+"));
        return (postcode, city, lineOne);
    }

    /// <summary>
    /// Fragment XMP passé à ExtendMetadata : deux éléments rdf:Description (propriétés fx:
    /// + schéma d'extension PDF/A), insérés dans le rdf:RDF existant par QuestPDF.
    /// </summary>
    private static string XmpFragment()
    {
        return
            "<rdf:Description xmlns:fx=\"" + Urn + "\" rdf:about=\"\">\n" +
            "    <fx:DocumentType>INVOICE</fx:DocumentType>\n" +
            "    <fx:DocumentFileName>" + AttachmentFileName + "</fx:DocumentFileName>\n" +
            "    <fx:Version>1.0</fx:Version>\n" +
            "    <fx:ConformanceLevel>" + ConformanceLevel + "</fx:ConformanceLevel>\n" +
            "</rdf:Description>\n" +
            "<rdf:Description xmlns:pdfaExtension=\"http://www.aiim.org/pdfa/ns/extension/\"\n" +
            "                 xmlns:pdfaProperty=\"http://www.aiim.org/pdfa/ns/property#\"\n" +
            "                 xmlns:pdfaSchema=\"http://www.aiim.org/pdfa/ns/schema#\"\n" +
            "                 rdf:about=\"\">\n" +
            "<pdfaExtension:schemas>\n" +
            "    <rdf:Bag>\n" +
            "        <rdf:li rdf:parseType=\"Resource\">\n" +
            "            <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>\n" +
            "            <pdfaSchema:namespaceURI>" + Urn + "</pdfaSchema:namespaceURI>\n" +
            "            <pdfaSchema:prefix>fx</pdfaSchema:prefix>\n" +
            "            <pdfaSchema:property>\n" +
            "                <rdf:Seq>\n" +
            Prop("DocumentFileName", "name of the embedded XML invoice file") +
            Prop("DocumentType", "INVOICE") +
            Prop("Version", "The actual version of the Factur-X XML schema") +
            Prop("ConformanceLevel", "The conformance level of the embedded Factur-X data") +
            "                </rdf:Seq>\n" +
            "            </pdfaSchema:property>\n" +
            "        </rdf:li>\n" +
            "    </rdf:Bag>\n" +
            "</pdfaExtension:schemas>\n" +
            "</rdf:Description>\n";
    }

    private static string Prop(string name, string description) =>
        "                    <rdf:li rdf:parseType=\"Resource\">\n" +
        "                        <pdfaProperty:name>" + name + "</pdfaProperty:name>\n" +
        "                        <pdfaProperty:valueType>Text</pdfaProperty:valueType>\n" +
        "                        <pdfaProperty:category>external</pdfaProperty:category>\n" +
        "                        <pdfaProperty:description>" + description + "</pdfaProperty:description>\n" +
        "                    </rdf:li>\n";

    /// <summary>SIREN (9 chiffres) déduit du SIRET : on garde les chiffres, on prend les 9 premiers.</summary>
    private static string? Siren(string? siret)
    {
        if (string.IsNullOrWhiteSpace(siret)) return null;
        var digits = new string(siret.Where(char.IsDigit).ToArray());
        return digits.Length >= 9 ? digits.Substring(0, 9) : null;
    }

    /// <summary>
    /// Normalise un n° de TVA pour le BT-31 : supprime les espaces, met en majuscules,
    /// et ne le retient que s'il commence par un préfixe pays ISO 3166-1 alpha-2
    /// (2 lettres) suivi d'au moins un caractère — sinon null (règle BR-CO-09).
    /// </summary>
    private static string? NormalizeVat(string? vat)
    {
        if (string.IsNullOrWhiteSpace(vat)) return null;
        var v = new string(vat.Where(c => !char.IsWhiteSpace(c)).ToArray()).ToUpperInvariant();
        if (v.Length < 3 || !char.IsLetter(v[0]) || !char.IsLetter(v[1])) return null;
        return v;
    }

    private static string NonEmpty(string? value, string fallback) =>
        string.IsNullOrWhiteSpace(value) ? fallback : value!.Trim();

    /// <summary>Échappe le texte pour un contenu XML.</summary>
    private static string Esc(string s) => s
        .Replace("&", "&amp;")
        .Replace("<", "&lt;")
        .Replace(">", "&gt;")
        .Replace("\"", "&quot;")
        .Replace("'", "&apos;");
}
