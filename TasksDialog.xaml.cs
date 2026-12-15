using System.Collections.ObjectModel;
using System.Windows;
using System.Windows.Controls;
using TimeTracker.Data;
using TimeTracker.Models;
using TimeTracker.Services;

namespace TimeTracker;

public partial class TasksDialog : Window
{
    private readonly Repository _repo;
    private readonly Project _project;
    private readonly ObservableCollection<ProjectTask> _tasks = new();

    public TasksDialog(Repository repo, Project project)
    {
        _repo = repo;
        _project = project;
        InitializeComponent();
        SourceInitialized += (_, _) => TitleBar.Apply(this);
        DialogTitle.Text = "Sous-tâches";
        SubTitle.Text = _project.Name;
        TasksList.ItemsSource = _tasks;
        Reload();
    }

    private void Reload()
    {
        _tasks.Clear();
        foreach (var t in _repo.GetTasks(_project.Id))
            _tasks.Add(t);
        EmptyHint.Visibility = _tasks.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void Add_Click(object sender, RoutedEventArgs e)
    {
        var name = NewTaskBox.Text.Trim();
        if (name.Length == 0) return;
        _repo.AddTask(_project.Id, name);
        NewTaskBox.Clear();
        Reload();
    }

    private void Done_Click(object sender, RoutedEventArgs e)
    {
        if (sender is CheckBox cb && cb.DataContext is ProjectTask t)
        {
            t.Done = cb.IsChecked == true;
            _repo.UpdateTask(t);
        }
    }

    private void Rename_Click(object sender, RoutedEventArgs e)
    {
        if (TasksList.SelectedItem is not ProjectTask t)
        {
            MessageDialog.Show("Sélectionne une sous-tâche à renommer.", "Sous-tâches",
                MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        var dlg = new TextPromptDialog("Renommer la sous-tâche", t.Name) { Owner = this };
        if (dlg.ShowDialog() != true) return;
        var name = dlg.Value.Trim();
        if (name.Length == 0) return;
        t.Name = name;
        _repo.UpdateTask(t);
        Reload();
    }

    private void Delete_Click(object sender, RoutedEventArgs e)
    {
        if (TasksList.SelectedItem is not ProjectTask t)
        {
            MessageDialog.Show("Sélectionne une sous-tâche à supprimer.", "Sous-tâches",
                MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        var r = MessageDialog.Show(
            $"Supprimer la sous-tâche « {t.Name} » ?\nLes sessions liées ne seront pas supprimées (elles perdront simplement cette sous-tâche).",
            "Supprimer", MessageBoxButton.YesNo, MessageBoxImage.Warning, "Supprimer", "Annuler");
        if (r != MessageBoxResult.Yes) return;
        _repo.DeleteTask(t.Id);
        Reload();
    }

    private void Close_Click(object sender, RoutedEventArgs e) => Close();
}
