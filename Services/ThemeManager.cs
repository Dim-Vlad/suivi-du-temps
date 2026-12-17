using System.Windows;
using System.Windows.Media;

namespace TimeTracker.Services;

/// <summary>
/// Bascule entre thème sombre et thème clair en mutant les couleurs des
/// SolidColorBrush partagés (ressources de l'application). Comme les pinceaux
/// sont référencés par StaticResource, modifier leur Color se propage à tout
/// l'UI sans recharger les fenêtres.
/// </summary>
public static class ThemeManager
{
    public enum Theme { Dark, Light }

    public static Theme Current { get; private set; } = Theme.Dark;

    /// <summary>Levé après chaque changement de thème (la fenêtre Facturation le suit).</summary>
    public static event Action<Theme>? Changed;

    private static readonly Dictionary<string, string> Dark = new()
    {
        ["Bg"] = "#13141F", // fond de page (facturation --bg)
        ["Surface"] = "#1B1D2B", // cadres (--panel)
        ["Surface2"] = "#151724", // champs, boutons, cartes (--field)
        ["Surface2Hover"] = "#222538",
        ["Selected"] = "#21373F", // ligne sélectionnée (teinte de l'accent)
        ["SelectedWarn"] = "#3E362F", // ligne sélectionnée de l'historique (teinte orange)
        ["Border"] = "#2D3142", // contours (--line)
        ["Text"] = "#E8EAF2", // texte (--ink)
        ["TextMuted"] = "#A0A6B8", // texte secondaire (--muted)
        ["Accent"] = "#3FBFA6", // sarcelle DG-Dev (--accent)
        ["AccentText"] = "#0C1F1B",
        ["Success"] = "#3FBFA6", // montants, chrono (--ok)
        ["Warn"] = "#E0A640", // --warn
        ["Danger"] = "#E07070", // --danger
        ["Invoice"] = "#F07FB2", // bouton Facturer (--c-pink)
        ["InvoiceText"] = "#2A0F1C",
        ["HoverOverlay"] = "#FFFFFF",
        ["CTeal"] = "#3FBFA6",
        ["CSky"] = "#6EA8F5",
        ["CSun"] = "#F2C14E",
        ["CCoral"] = "#F48A6C",
        ["CViolet"] = "#A98CF5",
        ["CPink"] = "#F07FB2", // palette « joyeuse » de la facturation
    };

    private static readonly Dictionary<string, string> Light = new()
    {
        ["Bg"] = "#EFF1F5", // fond de page (facturation --bg)
        ["Surface"] = "#FFFFFF", // cadres (--panel)
        ["Surface2"] = "#F6F7FA", // champs, boutons, cartes (--field)
        ["Surface2Hover"] = "#ECEEF3",
        ["Selected"] = "#DCEFEA", // ligne sélectionnée (teinte de l'accent)
        ["SelectedWarn"] = "#F2E8D9", // ligne sélectionnée de l'historique (teinte orange)
        ["Border"] = "#E0E2EA", // contours (--line)
        ["Text"] = "#1D1F3B", // texte (--ink)
        ["TextMuted"] = "#5B6275", // texte secondaire (--muted)
        ["Accent"] = "#17806E", // sarcelle DG-Dev (--accent)
        ["AccentText"] = "#FFFFFF",
        ["Success"] = "#17806E", // montants, chrono (--ok)
        ["Warn"] = "#A86A00", // --warn
        ["Danger"] = "#B23A3A", // --danger
        ["Invoice"] = "#CF4A86", // bouton Facturer (--c-pink)
        ["InvoiceText"] = "#FFFFFF",
        ["HoverOverlay"] = "#1D1F3B",
        ["CTeal"] = "#17806E",
        ["CSky"] = "#2F74D0",
        ["CSun"] = "#D98E04",
        ["CCoral"] = "#E05A3A",
        ["CViolet"] = "#7A54D0",
        ["CPink"] = "#CF4A86",
    };

    public static void Apply(Theme theme)
    {
        var map = theme == Theme.Light ? Light : Dark;
        foreach (var (key, hex) in map)
        {
            if (Application.Current?.TryFindResource(key) is SolidColorBrush b)
            {
                var c = (Color)ColorConverter.ConvertFromString(hex)!;
                // Pinceau éventuellement figé : on remplace la valeur de ressource.
                if (b.IsFrozen)
                    Application.Current.Resources[key] = new SolidColorBrush(c);
                else
                    b.Color = c;
            }
        }
        Current = theme;

        // Réapplique la couleur de barre de titre à toutes les fenêtres ouvertes.
        if (Application.Current is not null)
            foreach (Window w in Application.Current.Windows)
                TitleBar.Apply(w);

        Changed?.Invoke(theme);
    }

    public static void Toggle() => Apply(Current == Theme.Dark ? Theme.Light : Theme.Dark);
}
