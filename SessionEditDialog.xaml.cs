using System.Globalization;
using System.Windows;
using TimeTracker.Data;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

public partial class SessionEditDialog : Window
{
    private readonly Repository _repo;
    private readonly Project _project;
    private readonly TimeSession? _existing;

    public SessionEditDialog(Repository repo, Project project, TimeSession? existing = null)
    {
        _repo = repo;
        _project = project;
        _existing = existing;
        InitializeComponent();
        SourceInitialized += (_, _) => TitleBar.Apply(this);

        DialogTitle.Text = existing is null ? "Ajouter une session" : "Modifier la session";
        PopulateTasks();

        if (existing is null)
        {
            var now = DateTime.Now;
            StartDate.SelectedDate = now.Date;
            StartTime.Text = now.AddHours(-1).ToString("HH:mm");
            EndDate.SelectedDate = now.Date;
            EndTime.Text = now.ToString("HH:mm");
            SelectTask(null);
        }
        else
        {
            var s = existing.StartUtc.ToLocalTime();
            StartDate.SelectedDate = s.Date;
            StartTime.Text = s.ToString("HH:mm");
            if (existing.EndUtc is DateTime end)
            {
                var e = end.ToLocalTime();
                EndDate.SelectedDate = e.Date;
                EndTime.Text = e.ToString("HH:mm");
            }
            else
            {
                EndDate.SelectedDate = s.Date;
                EndTime.Text = "";
            }
            NoteBox.Text = existing.Note ?? "";
            SelectTask(existing.TaskId);
        }
    }

    private void PopulateTasks()
    {
        var items = new List<ProjectTask> { new() { Id = 0, Name = "— Aucune —" } };
        items.AddRange(_repo.GetTasks(_project.Id));
        TaskBox.ItemsSource = items;
    }

    private void SelectTask(int? taskId)
    {
        var items = (IEnumerable<ProjectTask>)TaskBox.ItemsSource;
        TaskBox.SelectedItem = items.FirstOrDefault(t => t.Id == (taskId ?? 0)) ?? items.First();
    }

    private int? SelectedTaskId()
    {
        if (TaskBox.SelectedItem is ProjectTask t && t.Id != 0) return t.Id;
        return null;
    }

    private bool TryBuild(out DateTime startUtc, out DateTime? endUtc)
    {
        startUtc = default;
        endUtc = null;

        if (StartDate.SelectedDate is not DateTime sd || !TryTime(StartTime.Text, out var st))
        {
            Warn("Date ou heure de début invalide. Format de l'heure : HH:mm.");
            return false;
        }
        var startLocal = sd.Date + st;
        startUtc = startLocal.ToUniversalTime();

        var endText = EndTime.Text.Trim();
        if (endText.Length > 0)
        {
            if (EndDate.SelectedDate is not DateTime ed || !TryTime(endText, out var et))
            {
                Warn("Date ou heure de fin invalide. Format de l'heure : HH:mm.");
                return false;
            }
            var endLocal = ed.Date + et;
            if (endLocal <= startLocal)
            {
                Warn("La fin doit être postérieure au début.");
                return false;
            }
            endUtc = endLocal.ToUniversalTime();
        }
        return true;
    }

    private static bool TryTime(string text, out TimeSpan ts)
    {
        text = text.Trim();
        return TimeSpan.TryParseExact(text, @"h\:mm", CultureInfo.InvariantCulture, out ts)
            || TimeSpan.TryParseExact(text, @"hh\:mm", CultureInfo.InvariantCulture, out ts)
            || TimeSpan.TryParse(text, CultureInfo.InvariantCulture, out ts);
    }

    private void Warn(string msg) =>
        MessageDialog.Show(msg, "Session", MessageBoxButton.OK, MessageBoxImage.Warning);

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        if (!TryBuild(out var startUtc, out var endUtc)) return;
        var note = string.IsNullOrWhiteSpace(NoteBox.Text) ? null : NoteBox.Text.Trim();
        var taskId = SelectedTaskId();

        if (_existing is null)
            _repo.AddManualSession(_project.Id, startUtc, endUtc, note, taskId);
        else
            _repo.UpdateSession(_existing.Id, startUtc, endUtc, note, taskId);

        DialogResult = true;
        Close();
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) { DialogResult = false; Close(); }
}
