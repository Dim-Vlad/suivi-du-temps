using System.Windows;
using System.Windows.Input;

namespace TimeTracker;

public partial class TextPromptDialog : Window
{
    public string Value => InputBox.Text;

    public TextPromptDialog(string prompt, string initial = "")
    {
        InitializeComponent();
        PromptLabel.Text = prompt;
        InputBox.Text = initial;
        Loaded += (_, _) => { InputBox.SelectAll(); InputBox.Focus(); };
    }

    private void Ok_Click(object sender, RoutedEventArgs e) { DialogResult = true; Close(); }
    private void Cancel_Click(object sender, RoutedEventArgs e) { DialogResult = false; Close(); }
    // Fenêtre sans barre de titre : on la déplace en tirant l’en-tête.
    private void Drag(object sender, MouseButtonEventArgs e) { if (e.ButtonState == MouseButtonState.Pressed) DragMove(); }
}
