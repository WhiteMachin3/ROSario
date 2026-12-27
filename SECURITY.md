# Security and physical safety

English · [Español](SECURITY.es.md) · [Where data is stored](PRIVACY.md)

Use ROSario only with explicit authorization from the system owner and
within the agreed scope. A robot can move unexpectedly, lose control or
stop responding. Follow site safety procedures. A software risk rating
cannot establish that a physical environment is safe.

## Language and account access

The sign-in screen starts in English regardless of the browser language.
Choose **Español** at sign-in or when selecting a session. In the main view,
use the selector at the bottom of the sidebar. On small screens, open the
navigation menu first. The browser remembers the choice when local storage
is available. A missing or unrecognized preference selects English.

Open **Safety and privacy** from either location to review the warnings.
The selector also controls the language of account settings, finding review
and report summaries. Address masking does not remove all identifying details.
Review free text, notes and evidence before sharing a document.

In **Admin**, use **Security** to replace the initial password. Choose a
unique password of at least eight characters. Changing it invalidates
previously issued sessions. If sign-in is temporarily restricted after
failed attempts, wait before trying again.

## Physical risk levels

| Level | Potential impact |
| --- | --- |
| N0 | Passive observation. Collected information can still be sensitive. |
| N1 | Active observation without intended changes to the system. |
| N2 | Interaction may interfere with operation. |
| N3 | Possible movement, damage or loss of service. |

N2 and N3 require explicit confirmation. Unknown modules receive N3.
Confirmation does not grant authorization or guarantee physical safety.

## Protect access and records

- Replace the initial operator password before allowing network access.
  Treat the documented default as public information.
- Restrict access to the host, database, broker and backups. Never share
  local environment files, private keys or session cookies.
- Treat logs, reports, network captures and robot recordings as sensitive.
  Remove identifying data before sharing a minimal example.
- Verify the identity of the server before entering credentials. A
  self-signed certificate alone does not establish that identity.

## Report a security issue

Use **Security → Report a vulnerability** on the repository if available.
If the option is absent, ask the maintainer for a private channel without
disclosing details in public. Include the affected version, potential
impact and a minimal example using synthetic data. Do not involve live
robots, third-party systems or real credentials in a report.
