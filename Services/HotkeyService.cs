using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;

namespace TimeTracker.Services;

/// <summary>
/// Raccourci clavier global (actif même quand la fenêtre n'a pas le focus) via
/// RegisterHotKey. Déclenche l'action fournie. La chaîne est de la forme
/// « Ctrl+Alt+S » (modificateurs : Ctrl, Alt, Shift, Win).
/// </summary>
public sealed class HotkeyService : IDisposable
{
    private const int WM_HOTKEY = 0x0312;
    private const int HOTKEY_ID = 0xB17E;

    [Flags]
    private enum Mod : uint { None = 0, Alt = 1, Control = 2, Shift = 4, Win = 8, NoRepeat = 0x4000 }

    [DllImport("user32.dll")]
    private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

    [DllImport("user32.dll")]
    private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

    private readonly Window _window;
    private HwndSource? _source;
    private Action? _action;
    private bool _registered;

    public HotkeyService(Window window) => _window = window;

    /// <summary>(Ré)enregistre le raccourci. combo vide/null = désactivé.</summary>
    public void Register(string? combo, Action onPressed)
    {
        _action = onPressed;
        Unregister();

        if (string.IsNullOrWhiteSpace(combo)) return;
        if (!TryParse(combo, out var mods, out var vk)) return;

        var hwnd = new WindowInteropHelper(_window).Handle;
        if (hwnd == IntPtr.Zero) return;

        _source = HwndSource.FromHwnd(hwnd);
        _source?.AddHook(WndProc);
        _registered = RegisterHotKey(hwnd, HOTKEY_ID, mods | (uint)Mod.NoRepeat, vk);
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == WM_HOTKEY && wParam.ToInt32() == HOTKEY_ID)
        {
            _action?.Invoke();
            handled = true;
        }
        return IntPtr.Zero;
    }

    private void Unregister()
    {
        if (!_registered) return;
        var hwnd = new WindowInteropHelper(_window).Handle;
        if (hwnd != IntPtr.Zero) UnregisterHotKey(hwnd, HOTKEY_ID);
        _source?.RemoveHook(WndProc);
        _registered = false;
    }

    /// <summary>Analyse « Ctrl+Alt+S » en modificateurs + code de touche virtuel.</summary>
    public static bool TryParse(string combo, out uint mods, out uint vk)
    {
        var m = Mod.None;
        mods = 0;
        vk = 0;
        var parts = combo.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (parts.Length == 0) return false;

        Key key = Key.None;
        foreach (var raw in parts)
        {
            var p = raw.ToLowerInvariant();
            switch (p)
            {
                case "ctrl" or "control": m |= Mod.Control; break;
                case "alt": m |= Mod.Alt; break;
                case "shift": m |= Mod.Shift; break;
                case "win" or "windows": m |= Mod.Win; break;
                default:
                    if (!Enum.TryParse<Key>(raw, ignoreCase: true, out key)) return false;
                    break;
            }
        }
        if (key == Key.None) return false;
        if (m == Mod.None) return false; // un raccourci global exige au moins un modificateur

        mods = (uint)m;
        vk = (uint)KeyInterop.VirtualKeyFromKey(key);
        return vk != 0;
    }

    public void Dispose() => Unregister();
}
