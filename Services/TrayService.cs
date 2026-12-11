using System.Windows;
using Forms = System.Windows.Forms;
using Drawing = System.Drawing;

namespace TimeTracker.Services;

/// <summary>
/// Icône dans la zone de notification (system tray). Double-clic = afficher ;
/// menu contextuel : Afficher / Démarrer-Arrêter / Quitter.
/// </summary>
public sealed class TrayService : IDisposable
{
    private readonly Window _window;
    private Forms.NotifyIcon? _icon;

    public Action? ShowRequested { get; set; }
    public Action? QuitRequested { get; set; }
    public Action? ToggleRequested { get; set; }

    public TrayService(Window window) => _window = window;

    public void SetEnabled(bool enabled)
    {
        if (enabled) EnsureCreated();
        else Dispose();
    }

    private void EnsureCreated()
    {
        if (_icon is not null) return;

        _icon = new Forms.NotifyIcon
        {
            Text = "Suivi du temps",
            Visible = true,
            Icon = LoadIcon()
        };
        _icon.DoubleClick += (_, _) => ShowRequested?.Invoke();

        var menu = new Forms.ContextMenuStrip();
        menu.Items.Add("Afficher", null, (_, _) => ShowRequested?.Invoke());
        menu.Items.Add("Démarrer / Arrêter", null, (_, _) => ToggleRequested?.Invoke());
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("Quitter", null, (_, _) => QuitRequested?.Invoke());
        _icon.ContextMenuStrip = menu;
    }

    private Drawing.Icon LoadIcon()
    {
        try
        {
            var exe = Environment.ProcessPath;
            if (exe is not null)
            {
                var ico = Drawing.Icon.ExtractAssociatedIcon(exe);
                if (ico is not null) return ico;
            }
        }
        catch { /* repli ci-dessous */ }
        return Drawing.SystemIcons.Application;
    }

    public void Dispose()
    {
        if (_icon is null) return;
        _icon.Visible = false;
        _icon.Dispose();
        _icon = null;
    }
}
