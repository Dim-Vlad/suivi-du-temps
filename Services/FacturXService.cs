using System.Globalization;
using System.IO;
using System.Security;
using System.Text;
using PdfSharp.Pdf;
using PdfSharp.Pdf.Advanced;
using PdfSharp.Pdf.IO;

namespace TimeTracker.Services;

/// <summary>
/// Transforme le PDF d'une facture (imprimé par WebView2) en Factur-X :
/// PDF/A-3b + XML CII « factur-x.xml » intégré (profil EN 16931).
/// </summary>
public static class FacturXService
{
    public const string XmlName = "factur-x.xml";
    const string tool = "DG-Dev Gestion";
    const string FxNs = "urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#";

    /// <param name="pdfPath">PDF à transformer (réécrit sur place).</param>
    /// <param name="xml">Contenu de factur-x.xml.</param>
    /// <param name="title">Titre du document (métadonnées).</param>
    /// <param name="conformance">Profil Factur-X (« EN 16931 », « BASIC »…).</param>

    public static void Convert(string pdfPath, string xml, string title, string conformance = "EN 16931")
    {
        byte[] output;
        var now = DateTime.Now;
        now = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, now.Second, DateTimeKind.Local);
        using (var doc = PdfReader.Open(pdfPath, PdfDocumentOpenMode.Modify))
        {
            var catalog = doc.Internals.Catalog;
            if (doc.Version < 17) doc.Version = 17;

            // Annotations (liens) : PDF/A exige le drapeau « imprimable » et interdit « caché ».
            foreach (var page in doc.Pages)
            {
                if (page.Elements.GetArray("/Annots") is not { } annots) continue;
                foreach (var item in annots.Elements)
                {
                    var annot = item is PdfReference r ? r.Value as PdfDictionary : item as PdfDictionary;
                    annot?.Elements.SetInteger("/F", 4);
                }
            }

            // Profil colorimétrique de sortie (sRGB) : obligatoire en PDF/A.
            var icc = new PdfDictionary(doc);
            icc.Elements.SetInteger("/N", 3);
            icc.CreateStream(SrgbProfile());
            doc.Internals.AddObject(icc);
            var intent = new PdfDictionary(doc);
            intent.Elements.SetName("/Type", "/OutputIntent");
            intent.Elements.SetName("/S", "/GTS_PDFA1");
            intent.Elements.SetString("/OutputConditionIdentifier", "sRGB IEC61966-2.1");
            intent.Elements.SetString("/Info", "sRGB IEC61966-2.1");
            intent.Elements.SetReference("/DestOutputProfile", icc);
            doc.Internals.AddObject(intent);
            catalog.Elements["/OutputIntents"] = new PdfArray(doc, intent.Reference!);

            // Dates : identiques dans le dictionnaire Info et dans les métadonnées XMP.
            var pdfDate = PdfDate(now);

            // Fichier XML intégré, relation /Data, listé dans /AF et /Names /EmbeddedFiles.
            var xmlBytes = new UTF8Encoding(false).GetBytes(xml);
            var file = new PdfDictionary(doc);
            file.Elements.SetName("/Type", "/EmbeddedFile");
            file.Elements["/Subtype"] = new PdfName("/text/xml");
            var prms = new PdfDictionary(doc);
            prms.Elements.SetString("/ModDate", pdfDate);
            prms.Elements.SetInteger("/Size", xmlBytes.Length);
            file.Elements["/Params"] = prms;
            file.CreateStream(xmlBytes);
            doc.Internals.AddObject(file);

            var spec = new PdfDictionary(doc);
            spec.Elements.SetName("/Type", "/Filespec");
            spec.Elements.SetString("/F", XmlName);
            spec.Elements.SetString("/UF", XmlName);
            spec.Elements.SetString("/Desc", "Factur-X");
            spec.Elements.SetName("/AFRelationship", "/Data");
            var ef = new PdfDictionary(doc);
            ef.Elements.SetReference("/F", file);
            ef.Elements.SetReference("/UF", file);
            spec.Elements["/EF"] = ef;
            doc.Internals.AddObject(spec);

            catalog.Elements["/AF"] = new PdfArray(doc, spec.Reference!);
            var names = catalog.Elements.GetDictionary("/Names");
            if (names == null) { names = new PdfDictionary(doc); catalog.Elements["/Names"] = names; }
            var embedded = new PdfDictionary(doc);
            embedded.Elements["/Names"] = new PdfArray(doc, new PdfString(XmlName), spec.Reference!);
            names.Elements["/EmbeddedFiles"] = embedded;

            // Dictionnaire Info réduit à ce que reprend le XMP.
            doc.Info.Elements.Clear();
            doc.Info.Title = title;
            doc.Info.Creator = tool;
            doc.Info.CreationDate = now;
            doc.Info.ModificationDate = now;

            using var ms = new MemoryStream();
            doc.Save(ms, false);
            output = ms.ToArray();
        }
        // PDFsharp réécrit /Metadata à l'enregistrement : on remplace ce flux par une mise à jour
        // incrémentale portant le XMP PDF/A-3 + Factur-X (Producer identique au dictionnaire Info).
        output = ReplaceMetadata(output, info => Xmp(title, tool, info, now, conformance));
        File.WriteAllBytes(pdfPath, output);
    }

    static byte[] ReplaceMetadata(byte[] pdf, Func<string, string> xmpForProducer)
    {
        var text = Encoding.Latin1.GetString(pdf);
        int t = text.LastIndexOf("trailer", StringComparison.Ordinal);
        int sx = text.LastIndexOf("startxref", StringComparison.Ordinal);
        if (t < 0 || sx < t) throw new InvalidOperationException("Structure PDF inattendue (trailer).");
        var trailer = text[t..sx];
        string Grab(string src, string pattern) =>
            System.Text.RegularExpressions.Regex.Match(src, pattern) is { Success: true } m ? m.Groups[1].Value
            : throw new InvalidOperationException("Structure PDF inattendue : " + pattern);
        var size = int.Parse(Grab(trailer, @"/Size (\d+)"));
        var root = Grab(trailer, @"/Root (\d+) 0 R");
        var info = Grab(trailer, @"/Info (\d+) 0 R");
        var id = Grab(trailer, @"(/ID\s*\[[^\]]*\])");
        var prev = Grab(text[sx..], @"startxref\s+(\d+)");
        string Obj(string num)
        {
            int o = text.LastIndexOf("\n" + num + " 0 obj", StringComparison.Ordinal);
            if (o < 0) throw new InvalidOperationException("Objet introuvable : " + num);
            return text.Substring(o, text.IndexOf("endobj", o, StringComparison.Ordinal) - o);
        }
        var metaNum = Grab(Obj(root), @"/Metadata (\d+) 0 R");
        var producer = Grab(Obj(info), @"/Producer\(([^)]*)\)");

        var xmp = Encoding.UTF8.GetBytes(xmpForProducer(producer));
        using var ms = new MemoryStream();
        ms.Write(pdf);
        void W(string s) => ms.Write(Encoding.Latin1.GetBytes(s));
        if (pdf[^1] != (byte)'\n') W("\n");
        long objPos = ms.Position;
        W($"{metaNum} 0 obj\n<</Type/Metadata/Subtype/XML/Length {xmp.Length}>>\nstream\n");
        ms.Write(xmp);
        W("\nendstream\nendobj\n");
        long xrefPos = ms.Position;
        W($"xref\n{metaNum} 1\n{objPos:D10} 00000 n\r\n");
        W($"trailer\n<</Size {size}/Root {root} 0 R/Info {info} 0 R{id}/Prev {prev}>>\nstartxref\n{xrefPos}\n%%EOF\n");
        return ms.ToArray();
    }

    static byte[] SrgbProfile()
    {
        var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "spool", "drivers", "color", "sRGB Color Space Profile.icm");
        return File.ReadAllBytes(path);
    }

    /// <summary>Format de date PDF : D:AAAAMMJJHHmmSS+hh'mm'.</summary>
    static string PdfDate(DateTime d)
    {
        var off = TimeZoneInfo.Local.GetUtcOffset(d);
        var sign = off < TimeSpan.Zero ? "-" : "+";
        off = off.Duration();
        return $"D:{d:yyyyMMddHHmmss}{sign}{off.Hours:00}'{off.Minutes:00}'";
    }

    static string XmpDate(DateTime d) => d.ToString("yyyy-MM-ddTHH:mm:sszzz", CultureInfo.InvariantCulture);

    static string Xmp(string title, string tool, string producer, DateTime date, string conformance)
    {
        string E(string s) => SecurityElement.Escape(s) ?? "";
        string Prop(string name, string desc) =>
            $"<rdf:li rdf:parseType=\"Resource\"><pdfaProperty:name>{name}</pdfaProperty:name><pdfaProperty:valueType>Text</pdfaProperty:valueType><pdfaProperty:category>external</pdfaProperty:category><pdfaProperty:description>{desc}</pdfaProperty:description></rdf:li>";
        return "<?xpacket begin=\"﻿\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?>\n" +
            "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">\n<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">\n" +
            "<rdf:Description rdf:about=\"\" xmlns:pdfaid=\"http://www.aiim.org/pdfa/ns/id/\"><pdfaid:part>3</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description>\n" +
            $"<rdf:Description rdf:about=\"\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang=\"x-default\">{E(title)}</rdf:li></rdf:Alt></dc:title></rdf:Description>\n" +
            $"<rdf:Description rdf:about=\"\" xmlns:pdf=\"http://ns.adobe.com/pdf/1.3/\"><pdf:Producer>{E(producer)}</pdf:Producer></rdf:Description>\n" +
            $"<rdf:Description rdf:about=\"\" xmlns:xmp=\"http://ns.adobe.com/xap/1.0/\"><xmp:CreatorTool>{E(tool)}</xmp:CreatorTool><xmp:CreateDate>{XmpDate(date)}</xmp:CreateDate><xmp:ModifyDate>{XmpDate(date)}</xmp:ModifyDate><xmp:MetadataDate>{XmpDate(date)}</xmp:MetadataDate></rdf:Description>\n" +
            "<rdf:Description rdf:about=\"\" xmlns:pdfaExtension=\"http://www.aiim.org/pdfa/ns/extension/\" xmlns:pdfaSchema=\"http://www.aiim.org/pdfa/ns/schema#\" xmlns:pdfaProperty=\"http://www.aiim.org/pdfa/ns/property#\">" +
            "<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType=\"Resource\">" +
            "<pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>" +
            $"<pdfaSchema:namespaceURI>{FxNs}</pdfaSchema:namespaceURI><pdfaSchema:prefix>fx</pdfaSchema:prefix>" +
            "<pdfaSchema:property><rdf:Seq>" +
            Prop("DocumentFileName", "The name of the embedded XML document") +
            Prop("DocumentType", "The type of the hybrid document in capital letters, e.g. INVOICE or ORDER") +
            Prop("Version", "The actual version of the standard applying to the embedded XML document") +
            Prop("ConformanceLevel", "The conformance level of the embedded XML document") +
            "</rdf:Seq></pdfaSchema:property></rdf:li></rdf:Bag></pdfaExtension:schemas></rdf:Description>\n" +
            $"<rdf:Description rdf:about=\"\" xmlns:fx=\"{FxNs}\"><fx:DocumentType>INVOICE</fx:DocumentType><fx:DocumentFileName>{XmlName}</fx:DocumentFileName><fx:Version>1.0</fx:Version><fx:ConformanceLevel>{E(conformance)}</fx:ConformanceLevel></rdf:Description>\n" +
            "</rdf:RDF>\n</x:xmpmeta>\n" + new string(' ', 2000) + "\n<?xpacket end=\"w\"?>";
    }
}
