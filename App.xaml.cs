using System.Windows;

namespace TimeTracker;

/// <summary>
/// Démarrage : le Gestionnaire de facturation s'ouvre en premier. Le Suivi du temps (MainWindow)
/// est créé en arrière-plan, sans être affiché : chrono, suivi automatique, raccourci clavier et
/// icône de la zone de notification fonctionnent dès le lancement. Il s'affiche par le bouton
/// « ⏱ Suivi du temps » du Gestionnaire. Fermer le Gestionnaire quitte l'application.
/// </summary>
public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        var timeTracker = new MainWindow();
        timeTracker.StartInBackground();
        timeTracker.OpenBilling(null);
    }
}
