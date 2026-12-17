using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Color = System.Windows.Media.Color;
using Application = System.Windows.Application;

namespace TimeTracker.Services;

/// <summary>
/// Colore la barre de titre native Windows (DWM) pour qu'elle soit assortie
/// au fond sombre de l'application, au lieu de la couleur système claire.
/// </summary>
public static class TitleBar
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_BORDER_COLOR = 34;
    private const int DWMWA_CAPTION_COLOR = 35;
    private const int DWMWA_TEXT_COLOR = 36;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

    /// <summary>
    /// À appeler dans Window.SourceInitialized (le handle natif doit exister).
    /// Conservé pour compatibilité ; applique la palette courante.
    /// </summary>
    public static void ApplyDark(Window window) => Apply(window);

    /// <summary>
    /// Colore la barre de titre selon la palette courante (fond + texte), et
    /// bascule le mode sombre immersif selon la luminosité du fond. Peut être
    /// rappelée après un changement de thème.
    /// </summary>
    public static void Apply(Window window) =>
        Apply(window, GetColor("Bg", Color.FromRgb(0x13, 0x14, 0x1F)), GetColor("Text", Color.FromRgb(0xE8, 0xEA, 0xF2)));

    /// <summary>Colore la barre de titre avec des couleurs données (ex. : le bandeau d'une page web).</summary>
    public static void Apply(Window window, Color bg, Color fg)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;

        var caption = ToColorRef(bg);
        var text = ToColorRef(fg);

        // Luminance perçue : fond clair => texte sombre côté système.
        double lum = (0.299 * bg.R + 0.587 * bg.G + 0.114 * bg.B) / 255.0;
        int dark = lum < 0.5 ? 1 : 0;

        DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
        DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, ref caption, sizeof(int));
        DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, ref caption, sizeof(int));
        DwmSetWindowAttribute(hwnd, DWMWA_TEXT_COLOR, ref text, sizeof(int));
    }

    private static Color GetColor(string key, Color fallback)
    {
        if (Application.Current?.TryFindResource(key) is SolidColorBrush b) return b.Color;
        return fallback;
    }

    // COLORREF = 0x00BBGGRR
    private static int ToColorRef(Color c) => c.R | (c.G << 8) | (c.B << 16);
}
