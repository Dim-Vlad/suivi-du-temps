using System.Collections.Generic;
using System.Windows;
using System.Windows.Controls;
using TimeTracker.Services;

namespace TimeTracker;

/// <summary>
/// Petit sélecteur d'année (construit par code, sans XAML) pour l'export annuel
/// des factures. Renvoie l'année choisie dans <see cref="SelectedYear"/>.
/// </summary>
public sealed class InvoiceYearDialog : Window
{
    private readonly ComboBox _combo;

    public int? SelectedYear { get; private set; }

    public InvoiceYearDialog(IReadOnlyList<int> years)
    {
        Title = "Export annuel";
        Width = 320;
        SizeToContent = SizeToContent.Height;
        ResizeMode = ResizeMode.NoResize;
        WindowStartupLocation = WindowStartupLocation.CenterOwner;
        FontFamily = new System.Windows.Media.FontFamily("Segoe UI");
        SetResourceReference(BackgroundProperty, "Bg");

        var root = new StackPanel { Margin = new Thickness(20) };

        var label = new TextBlock
        {
            Text = "Année à exporter :",
            Margin = new Thickness(0, 0, 0, 8)
        };
        label.SetResourceReference(TextBlock.ForegroundProperty, "Text");
        root.Children.Add(label);

        _combo = new ComboBox { Margin = new Thickness(0, 0, 0, 16) };
        foreach (var y in years) _combo.Items.Add(y);
        if (_combo.Items.Count > 0) _combo.SelectedIndex = 0;
        root.Children.Add(_combo);

        var buttons = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right
        };
        var ok = new Button { Content = "Exporter", Width = 110, Margin = new Thickness(0, 0, 8, 0), IsDefault = true };
        ok.SetResourceReference(StyleProperty, "AccentButton");
        ok.Click += (_, _) =>
        {
            SelectedYear = _combo.SelectedItem as int?;
            DialogResult = SelectedYear is not null;
            Close();
        };
        var cancel = new Button { Content = "Annuler", Width = 90, IsCancel = true };
        buttons.Children.Add(ok);
        buttons.Children.Add(cancel);
        root.Children.Add(buttons);

        Content = root;
        SourceInitialized += (_, _) => TitleBar.Apply(this);
    }
}
