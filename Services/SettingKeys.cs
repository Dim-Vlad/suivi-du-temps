namespace TimeTracker.Services;

/// <summary>Clés de la table « settings » (persistées en base).</summary>
public static class SettingKeys
{
    public const string Theme = "theme";        // "dark" | "light"
    public const string Tray = "tray";          // "1" = fermer réduit dans la zone de notification
    public const string Hotkey = "hotkey";      // ex. "Ctrl+Alt+S" ; vide = désactivé
    public const string Autostart = "autostart"; // info ; la vérité fait foi dans le registre
    public const string BackupDir = "backup_dir";   // dossier des sauvegardes de la base ; vide = Documents\DG-Dev Gestion\Sauvegardes
    public const string DashboardSince = "dashboard_since"; // tableau de bord : cumul compté depuis cette date (UTC, ISO) ; vide = depuis le début
    public const string ArchiveDir = "archive_dir"; // dossier des archives PDF ; vide = Documents\DG-Dev Gestion\Archives
    public const string ReportDir = "report_dir";           // rapports mensuels (vide = dossier par défaut)
    public const string MaintenanceDir = "maintenance_dir"; // dossier « Maintenance des sites » (contrôles mensuels) ; vide = aucun
    public const string PageSpeedKey = "pagespeed_key";     // clé API PageSpeed, chiffrée par Windows (jamais en clair)
    public const string GmailAccount = "gmail_account";     // adresse + mot de passe d'application, chiffrés par Windows

    // --- Taille/position de la fenêtre principale (restaurées à l'ouverture) ---
    public const string WindowWidth = "window_width";   // largeur en unités WPF (DIP)
    public const string WindowHeight = "window_height";  // hauteur en unités WPF (DIP)
    public const string WindowLeft = "window_left";     // position X (DIP)
    public const string WindowTop = "window_top";       // position Y (DIP)

    // --- Émetteur (mon entreprise) : en-tête des factures ---
    public const string Company = "company";              // raison sociale / nom
    public const string CompanyTagline = "company_tagline"; // sous-titre (ex. « DG-Dev · Développeur web »)
    public const string CompanyAddress = "company_address"; // adresse (multi-lignes)
    public const string CompanySiret = "company_siret";     // SIRET
    public const string CompanyVat = "company_vat";         // N° TVA intracommunautaire
    public const string CompanyEmail = "company_email";     // e-mail
    public const string CompanyPhone = "company_phone";     // téléphone
    public const string CompanyIban = "company_iban";       // IBAN (coordonnées de paiement)
    public const string CompanyBic = "company_bic";         // BIC / SWIFT (coordonnées de paiement)
    public const string CompanyPaymentDays = "company_payment_days"; // délai de paiement en jours (échéance), défaut 30
    public const string CompanyWebsite = "company_website"; // site web (ex. « dg-dev.pro »)
    public const string CompanyLogo = "company_logo";       // chemin du logo (copié dans %APPDATA%\SuiviTemps)
    public const string CompanyCountry = "company_country"; // code pays ISO de l'émetteur (Factur-X), défaut "FR"
    public const string CompanyLegalForm = "company_legal_form"; // forme juridique (ex. « EI », « SASU », « SARL »)
    public const string CompanyCapital = "company_capital";      // capital social (ex. « 1 000 »)
    public const string CompanyRcs = "company_rcs";              // RCS + ville (ex. « RCS Lyon 123 456 789 »)
    public const string CompanyInsurance = "company_insurance";  // assurance RC Pro (texte libre, facultatif)
    public const string CompanyVatRate = "company_vat_rate";     // taux de TVA par défaut en % (ex. « 20 » ; vide/0 = franchise)
}
