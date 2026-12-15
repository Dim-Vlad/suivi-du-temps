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
        ["Bg"] = "#0F172A",
        ["Surface"] = "#1E293B",
        ["Surface2"] = "#273449",
        ["Surface2Hover"] = "#2F3E55",
        ["Border"] = "#334155",
        ["Text"] = "#E2E8F0",
        ["TextMuted"] = "#94A3B8",
        ["Accent"] = "#2F7AB4",       // bleu « brand » du portfolio
        ["AccentText"] = "#FFFFFF",
        ["Success"] = "#34D399",
        ["Danger"] = "#F87171",
        ["Invoice"] = "#9C2A5A",      // bordeaux « accent » du portfolio
        ["InvoiceText"] = "#FFFFFF",
        ["HoverOverlay"] = "#FFFFFF", // voile clair : éclaircit au survol
    };

    private static readonly Dictionary<string, string> Light = new()
    {
        ["Bg"] = "#EEF2F7",
        ["Surface"] = "#FFFFFF",
        ["Surface2"] = "#E7EDF4",
        ["Surface2Hover"] = "#D7E0EC",
        ["Border"] = "#CBD5E1",
        ["Text"] = "#0F172A",
        ["TextMuted"] = "#64748B",
        ["Accent"] = "#2A6EA8",       // bleu « brand » du portfolio (clair)
        ["AccentText"] = "#FFFFFF",
        ["Success"] = "#059669",
        ["Danger"] = "#DC2626",
        ["Invoice"] = "#8A234F",      // bordeaux « accent » du portfolio (clair)
        ["InvoiceText"] = "#FFFFFF",
        ["HoverOverlay"] = "#0F172A", // voile foncé : assombrit au survol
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
