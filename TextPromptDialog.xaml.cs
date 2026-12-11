using System.Windows;
using TimeTracker.Services;

namespace TimeTracker;

public partial class TextPromptDialog : Window
{
    public string Value => InputBox.Text;

    public TextPromptDialog(string prompt, string initial = "")
    {
        InitializeComponent();
        SourceInitialized += (_, _) => TitleBar.Apply(this);
        PromptLabel.Text = prompt;
        InputBox.Text = initial;
        Loaded += (_, _) => { InputBox.SelectAll(); InputBox.Focus(); };
    }

    private void Ok_Click(object sender, RoutedEventArgs e) { DialogResult = true; Close(); }
    private void Cancel_Click(object sender, RoutedEventArgs e) { DialogResult = false; Close(); }
}
