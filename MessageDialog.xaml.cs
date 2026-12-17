using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace TimeTracker;

/// <summary>
/// Boîte de message au style de l'application (thème clair / sombre), qui remplace
/// MessageBox. Même signature que MessageBox.Show, plus des libellés de boutons au choix.
/// </summary>
public partial class MessageDialog : Window
{
    private MessageBoxResult _result;

    private MessageDialog() { InitializeComponent(); }

    public static MessageBoxResult Show(string message, string title = "DG-Dev Gestion",
        MessageBoxButton buttons = MessageBoxButton.OK, MessageBoxImage image = MessageBoxImage.Information,
        string? yesText = null, string? noText = null)
    {
        var dlg = new MessageDialog();
        var owner = Application.Current?.Windows.OfType<Window>().FirstOrDefault(w => w.IsActive && w != dlg)
                    ?? Application.Current?.MainWindow;
        if (owner is { IsVisible: true } && owner != dlg) dlg.Owner = owner;
        else dlg.WindowStartupLocation = WindowStartupLocation.CenterScreen;

        dlg.Title = title;
        dlg.MessageText.Text = message;

        // Titre en gras : la 1re ligne si c'est une question courte, sinon le titre de la boîte.
        var firstBreak = message.IndexOf('\n');
        if (buttons != MessageBoxButton.OK && firstBreak > 0 && firstBreak < 90)
        {
            dlg.TitleText.Text = message[..firstBreak].Trim();
            dlg.MessageText.Text = message[(firstBreak + 1)..].Trim();
        }
        else if (buttons != MessageBoxButton.OK && firstBreak < 0 && message.Length < 90)
        {
            dlg.TitleText.Text = message;
            dlg.MessageText.Visibility = Visibility.Collapsed;
        }
        else dlg.TitleText.Text = title;

        var (glyph, brushKey) = image switch
        {
            MessageBoxImage.Error => ("", "Danger"),
            MessageBoxImage.Warning => ("", "Warn"),
            MessageBoxImage.Question => ("", "Accent"),
            _ => ("", "Accent"),
        };
        var brush = (Brush)dlg.FindResource(brushKey);
        dlg.IconGlyph.Text = glyph;
        dlg.IconGlyph.Foreground = brush;
        dlg.IconBg.Fill = brush;
        dlg.IconRing.Stroke = brush;
        dlg.TopBand.Background = brush;
        dlg.HeadTint.Background = brush;

        bool destructive = image is MessageBoxImage.Warning or MessageBoxImage.Error;
        switch (buttons)
        {
            case MessageBoxButton.YesNo:
                dlg.AddButton(noText ?? "Non", MessageBoxResult.No, cancel: true);
                dlg.AddButton(yesText ?? "Oui", MessageBoxResult.Yes, primary: true, danger: destructive);
                dlg._result = MessageBoxResult.No;
                break;
            case MessageBoxButton.YesNoCancel:
                dlg.AddButton("Annuler", MessageBoxResult.Cancel, cancel: true);
                dlg.AddButton(noText ?? "Non", MessageBoxResult.No);
                dlg.AddButton(yesText ?? "Oui", MessageBoxResult.Yes, primary: true);
                dlg._result = MessageBoxResult.Cancel;
                break;
            case MessageBoxButton.OKCancel:
                dlg.AddButton(noText ?? "Annuler", MessageBoxResult.Cancel, cancel: true);
                dlg.AddButton(yesText ?? "OK", MessageBoxResult.OK, primary: true, danger: destructive);
                dlg._result = MessageBoxResult.Cancel;
                break;
            default:
                dlg.AddButton(yesText ?? "OK", MessageBoxResult.OK, primary: true, cancel: true);
                dlg._result = MessageBoxResult.OK;
                break;
        }

        dlg.ShowDialog();
        return dlg._result;
    }

    private void AddButton(string text, MessageBoxResult result, bool primary = false, bool cancel = false, bool danger = false)
    {
        var b = new Button { Content = text, MinWidth = 96, Margin = new Thickness(8, 0, 0, 0), IsCancel = cancel, IsDefault = primary };
        if (primary) b.Style = (Style)FindResource(danger ? "DangerButton" : "AccentButton");
        b.Click += (_, _) => { _result = result; Close(); };
        Buttons.Children.Add(b);
        if (primary) Loaded += (_, _) => b.Focus();
    }

    private void Drag(object sender, MouseButtonEventArgs e) { if (e.ButtonState == MouseButtonState.Pressed) DragMove(); }
}
