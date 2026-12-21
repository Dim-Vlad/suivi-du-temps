using System.IO;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using MailKit;
using MailKit.Net.Imap;
using MailKit.Security;
using MimeKit;
using TimeTracker.Data;

namespace TimeTracker.Services;

/// <summary>Un message à déposer en brouillon. Les pièces jointes sont des chemins trouvés par le logiciel, jamais par la page.</summary>
public sealed record MailDraft(string From, string FromName, string To, string Subject, string Text, string? Html, IReadOnlyList<string> Files);

/// <summary>
/// Dépose des BROUILLONS dans Gmail. Le logiciel ne sait pas envoyer : il ne parle que IMAP (le protocole des
/// dossiers de messagerie), et aucun code SMTP (le protocole d'envoi) n'existe ici. C'est toujours l'utilisateur
/// qui relit et envoie depuis Gmail.
///
/// Le mot de passe d'application est un secret : il est chiffré par Windows (DPAPI) avec l'adresse du compte, et
/// n'est jamais renvoyé à la page.
/// </summary>
public static class GmailService
{
    private const string Host = "imap.gmail.com";
    private const int Port = 993;

    // ---------------- Compte ----------------

    /// <summary>Vérifie le compte auprès de Gmail puis l'enregistre (chiffré).</summary>
    public static async Task SetAccountAsync(Repository repo, string? user, string? password)
    {
        user = user?.Trim() ?? "";
        // Google affiche le mot de passe en quatre groupes de lettres : les espaces n'en font pas partie.
        password = string.Concat((password ?? "").Where(c => !char.IsWhiteSpace(c)));
        if (!MailboxAddress.TryParse(user, out var box) || box.Address != user || !user.Contains('@'))
            throw new ArgumentException("L'adresse Gmail n'est pas valable.");
        if (password.Length != 16 || !password.All(char.IsAsciiLetterOrDigit))
            throw new ArgumentException("Ce n'est pas un mot de passe d'application : il comporte 16 lettres. N'utilisez pas le mot de passe habituel de votre compte Google.");

        await TestAsync(user, password);
        var secret = ProtectedData.Protect(Encoding.UTF8.GetBytes(user + "\n" + password), null, DataProtectionScope.CurrentUser);
        repo.SetSetting(SettingKeys.GmailAccount, Convert.ToBase64String(secret));
    }

    public static void RemoveAccount(Repository repo) => repo.SetSetting(SettingKeys.GmailAccount, null);

    /// <summary>Adresse du compte enregistré, ou null.</summary>
    public static string? User(Repository repo) => ReadAccount(repo)?.User;

    private static (string User, string Password)? ReadAccount(Repository repo)
    {
        var stored = repo.GetSetting(SettingKeys.GmailAccount);
        if (string.IsNullOrWhiteSpace(stored)) return null;
        try
        {
            var parts = Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(stored), null, DataProtectionScope.CurrentUser)).Split('\n');
            return parts.Length == 2 ? (parts[0], parts[1]) : null;
        }
        catch (Exception ex) when (ex is CryptographicException or FormatException) { return null; } // autre PC ou autre compte
    }

    // ---------------- Brouillon ----------------

    public static Task CreateDraftAsync(Repository repo, MailDraft draft)
    {
        var account = ReadAccount(repo) ?? throw new InvalidOperationException("Le compte Gmail n'est pas configuré. Ajoutez-le dans Réglages → Brouillons Gmail.");
        return AppendAsync(account.User, account.Password, Build(draft));
    }

    /// <summary>Fabrique le message : texte simple, version mise en forme et PDF joints.</summary>
    public static MimeMessage Build(MailDraft d)
    {
        var msg = new MimeMessage();
        msg.From.Add(Address(d.From, d.FromName, "L'adresse e-mail de votre entreprise manque ou n'est pas valable (Réglages → Émetteur)."));
        msg.To.Add(Address(d.To, "", "L'adresse e-mail du client manque ou n'est pas valable."));
        if (string.IsNullOrWhiteSpace(d.Subject) || string.IsNullOrWhiteSpace(d.Text)) throw new ArgumentException("L'objet ou le message est vide.");
        msg.Subject = d.Subject.ReplaceLineEndings(" ").Trim();

        var body = new BodyBuilder { TextBody = d.Text, HtmlBody = string.IsNullOrWhiteSpace(d.Html) ? null : d.Html };
        foreach (var file in d.Files)
            body.Attachments.Add(Path.GetFileName(file), File.ReadAllBytes(file), new ContentType("application", "pdf"));
        msg.Body = body.ToMessageBody();
        return msg;
    }

    private static MailboxAddress Address(string? value, string? name, string error)
    {
        value = value?.Trim() ?? "";
        if (!value.Contains('@') || !MailboxAddress.TryParse(value, out var box) || box.Address != value) throw new ArgumentException(error);
        return new MailboxAddress(name?.Trim() ?? "", value);
    }

    // ---------------- Connexion (hôte modifiable pour les tests seulement) ----------------

    public static Task TestAsync(string user, string password, string host = Host, int port = Port, SecureSocketOptions tls = SecureSocketOptions.SslOnConnect)
        => WithDraftsAsync(user, password, host, port, tls, (_, _) => Task.CompletedTask);

    public static Task AppendAsync(string user, string password, MimeMessage msg, string host = Host, int port = Port, SecureSocketOptions tls = SecureSocketOptions.SslOnConnect)
        => WithDraftsAsync(user, password, host, port, tls, (drafts, ct) => drafts.AppendAsync(msg, MessageFlags.Draft | MessageFlags.Seen, ct));

    private static async Task WithDraftsAsync(string user, string password, string host, int port, SecureSocketOptions tls, Func<IMailFolder, CancellationToken, Task> action)
    {
        using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(90)); // les PDF joints peuvent prendre un moment
        using var imap = new ImapClient();
        try
        {
            await imap.ConnectAsync(host, port, tls, stop.Token);
            await imap.AuthenticateAsync(user, password, stop.Token);
            // Le dossier s'appelle « Brouillons », « Drafts »… selon la langue : on le reconnaît à son rôle.
            var drafts = (imap.Capabilities & (ImapCapabilities.SpecialUse | ImapCapabilities.XList)) != 0 ? imap.GetFolder(SpecialFolder.Drafts) : null;
            if (drafts is null)
                throw new InvalidOperationException("Le dossier Brouillons est introuvable. Dans Gmail : Paramètres → Libellés → Brouillons, cochez « Afficher dans IMAP ».");
            await action(drafts, stop.Token);
        }
        catch (AuthenticationException) { throw new InvalidOperationException("Gmail refuse la connexion. Vérifiez l'adresse, ou créez un nouveau mot de passe d'application."); }
        catch (OperationCanceledException) { throw new InvalidOperationException("Gmail n'a pas répondu à temps. Regardez dans vos brouillons avant de recommencer."); }
        catch (SslHandshakeException) { throw new InvalidOperationException("La connexion sécurisée à Gmail a échoué. Un antivirus ou un pare-feu la bloque peut-être."); }
        catch (Exception ex) when (ex is SocketException or IOException or ServiceNotConnectedException)
        { throw new InvalidOperationException("Impossible de joindre Gmail, ou connexion coupée. Vérifiez Internet, puis regardez dans vos brouillons avant de recommencer."); }
        catch (Exception ex) when (ex is ImapCommandException or ImapProtocolException)
        { throw new InvalidOperationException("Gmail a refusé le brouillon. Recommencez dans quelques minutes."); }

        // Le brouillon est déposé : une déconnexion ratée ou trop lente n'est pas une erreur.
        using var bye = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        try { await imap.DisconnectAsync(true, bye.Token); } catch { }
    }
}
