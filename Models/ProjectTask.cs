using System.ComponentModel;
using System.Runtime.CompilerServices;

namespace TimeTracker.Models;

/// <summary>
/// Une sous-tâche d'un projet, pour détailler le temps / la facturation.
/// </summary>
public class ProjectTask : INotifyPropertyChanged
{
    public int Id { get; set; }
    public int ProjectId { get; set; }

    private string _name = "";
    public string Name
    {
        get => _name;
        set { _name = value; OnChanged(); }
    }

    private bool _done;
    public bool Done
    {
        get => _done;
        set { _done = value; OnChanged(); }
    }

    // Agrégat (rempli par le repository, non persisté) : temps passé sur la tâche.
    private long _totalSeconds;
    public long TotalSeconds
    {
        get => _totalSeconds;
        set { _totalSeconds = value; OnChanged(); OnChanged(nameof(TotalDisplay)); }
    }

    public string TotalDisplay
    {
        get
        {
            var t = System.TimeSpan.FromSeconds(_totalSeconds);
            return $"{(int)t.TotalHours:00}:{t.Minutes:00}:{t.Seconds:00}";
        }
    }

    /// <summary>Pour l'affichage dans une liste déroulante (« — Aucune — » = tâche null).</summary>
    public override string ToString() => Name;

    public event PropertyChangedEventHandler? PropertyChanged;
    private void OnChanged([CallerMemberName] string? name = null)
        => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
}
