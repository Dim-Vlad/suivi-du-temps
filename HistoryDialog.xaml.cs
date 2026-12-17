using System.Collections.ObjectModel;
using System.Windows;
using TimeTracker.Data;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

public partial class HistoryDialog : Window
{
    private readonly Repository _repo;
    private readonly Project _project;
    private readonly ObservableCollection<Row> _rows = new();

    public HistoryDialog(Repository repo, Project project)
    {
        _repo = repo;
        _project = project;
        InitializeComponent();
        SourceInitialized += (_, _) => TitleBar.Apply(this);
        DialogTitle.Text = "Historique";
        SubTitle.Text = _project.Name;
        SessionsList.ItemsSource = _rows;
        Reload();
    }

    private void Reload()
    {
        var tasks = _repo.GetTasks(_project.Id).ToDictionary(t => t.Id, t => t.Name);
        var now = DateTime.UtcNow;
        _rows.Clear();
        foreach (var s in _repo.GetSessions(_project.Id))
        {
            string? taskName = s.TaskId is int id && tasks.TryGetValue(id, out var n) ? n : null;
            _rows.Add(new Row(s, taskName, now));
        }
        EmptyHint.Visibility = _rows.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void Add_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new SessionEditDialog(_repo, _project) { Owner = this };
        if (dlg.ShowDialog() == true) Reload();
    }

    private void Edit_Click(object sender, RoutedEventArgs e) => EditSelected();

    /// <summary>Une session sélectionnée : « Modifier » passe en couleur d'accent pour montrer qu'il agit sur elle.</summary>
    private void SessionsList_SelectionChanged(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
    {
        if (SessionsList.SelectedItem is null) EditBtn.ClearValue(StyleProperty);
        else EditBtn.Style = (Style)FindResource("WarnButton");
    }

    private void SessionsList_DoubleClick(object sender, System.Windows.Input.MouseButtonEventArgs e) => EditSelected();

    private void EditSelected()
    {
        if (SessionsList.SelectedItem is not Row row)
        {
            MessageDialog.Show("Sélectionne une session à modifier.", "Historique",
                MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        var dlg = new SessionEditDialog(_repo, _project, row.Session) { Owner = this };
        if (dlg.ShowDialog() == true) Reload();
    }

    private void Delete_Click(object sender, RoutedEventArgs e)
    {
        if (SessionsList.SelectedItem is not Row row)
        {
            MessageDialog.Show("Sélectionne une session à supprimer.", "Historique",
                MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        var r = MessageDialog.Show(
            $"Supprimer cette session ({row.DateText} {row.TimeText}) ?",
            "Supprimer", MessageBoxButton.YesNo, MessageBoxImage.Warning, "Supprimer", "Annuler");
        if (r != MessageBoxResult.Yes) return;
        _repo.DeleteSession(row.Session.Id);
        Reload();
    }

    private void Close_Click(object sender, RoutedEventArgs e) => Close();

    /// <summary>Ligne d'affichage pour une session.</summary>
    public sealed class Row
    {
        public TimeSession Session { get; }
        public string DateText { get; }
        public string TimeText { get; }
        public string DurationText { get; }
        public string SourceText { get; }
        public string TaskText { get; }
        public string? Note { get; }

        public Row(TimeSession s, string? taskName, DateTime nowUtc)
        {
            Session = s;
            var start = s.StartUtc.ToLocalTime();
            DateText = start.ToString("dd/MM/yy");
            var end = s.EndUtc?.ToLocalTime();
            TimeText = end is null
                ? $"{start:HH:mm} → …"
                : $"{start:HH:mm}–{end:HH:mm}";
            var secs = s.DurationSeconds(nowUtc);
            DurationText = $"{secs / 3600:00}:{secs % 3600 / 60:00}";
            SourceText = s.Source == SessionSource.Auto ? "Auto" : "Manuel";
            TaskText = taskName ?? "";
            Note = s.Note;
        }
    }
}
