# Where ROSario keeps data

English · [Español](PRIVACY.es.md) · [Security](SECURITY.md) · [Project overview](README.md)

Use this guide before sharing a workstation, a report or a support request.
The examples describe the application defaults. A deployment may retain
additional copies in backups, browser profiles or external services.

## What stays on the device?

| Data | What happens when you sign out? |
| --- | --- |
| Signed session cookie | A successful sign-out response tells this browser to remove the cookie. Other devices keep their own sessions. |
| Language and display preferences | The browser can keep them across visits. The language key is `rosario.language`. |
| Reports and other downloads | Files remain wherever the browser saved them. |
| Clipboard contents | Copied values can remain available to other applications or clipboard history. |

A failed sign-out request can still return you to the sign-in screen.
On a shared workstation, check that sign-out succeeded and close the
browser profile before handing over the device.

**If the language keeps reverting to English**, check whether the browser
permits site storage. With storage blocked, the language selection lasts
for the current page. The language selector does not translate recorded
evidence, identifiers or external messages.

## What stays on the server?

The application stores records and account settings in its database.
Redis holds task and activity data. Recordings, captures and exported files
can have separate storage locations. Signing out leaves these records in
place. Ask the system owner which retention rules apply to the records
and their backups.

The application uses a single operator password. After a password change
in **Admin → Security**, previous session cookies are invalid and the
browser making the change receives a replacement. A password set in the
interface takes precedence over the initial environment setting.

## What can leave the server?

When a session has a webhook, its recipient can receive the module name,
severity, findings count, report summary and report link. The generic
format also includes the success flag. A summary can contain identifying
details. The webhook URL itself can contain a secret.

The session list hides the URL until you choose **Show webhook URL**.
Editing a session also displays the address. This only prevents accidental
on-screen disclosure. The browser still receives the URL. Hide it and
leave the editor before sharing your screen.

Check the recipient and its retention policy before using sensitive data.
Treat copies in chat channels, notifications and backups as separate
records. Deleting a local session does not recall those messages.

## Before sharing a support request

1. Reproduce the display issue with a synthetic record.
2. Include the version, selected language, browser and expected result.
3. Check screenshots for names, addresses, identifiers and other open tabs.
4. Keep cookies, credentials, private keys, raw logs and recordings out of
   public discussions. Follow the [private reporting guidance](SECURITY.md)
   for suspected security issues.
