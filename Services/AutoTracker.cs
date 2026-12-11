using System.Windows.Threading;

namespace TimeTracker.Services;

public class AutoStatus
{
    public string? ForegroundExe { get; init; }
    public string? ForegroundTitle { get; init; }
    public double IdleSeconds { get; init; }
    public bool IsIdle { get; init; }
}

/// <summary>
/// Sonde périodiquement la fenêtre active et l'inactivité, puis notifie l'UI.
/// L'UI décide quel projet associer à l'exécutable et gère les sessions.
/// </summary>
public class AutoTracker
{
    private readonly DispatcherTimer _timer;

    public int IdleThresholdSeconds { get; set; } = 180; // 3 min par défaut

    public bool Enabled
    {
        get => _timer.IsEnabled;
        set { if (value) _timer.Start(); else _timer.Stop(); }
    }

    public event Action<AutoStatus>? StatusChanged;

    public AutoTracker()
    {
        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _timer.Tick += (_, _) => Poll();
    }

    private void Poll()
    {
        var exe = Win32.GetForegroundProcessName();
        var title = Win32.GetForegroundWindowTitle();
        var idle = Win32.GetIdleSeconds();
        StatusChanged?.Invoke(new AutoStatus
        {
            ForegroundExe = exe,
            ForegroundTitle = title,
            IdleSeconds = idle,
            IsIdle = idle >= IdleThresholdSeconds
        });
    }
}
