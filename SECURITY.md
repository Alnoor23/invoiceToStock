# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Use GitHub's private reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Include
what you found, how to reproduce it and what it could allow. You should get an acknowledgement within a few days.

## Supported versions

The project is pre-release. Only the latest commit on the default branch receives fixes.

## Known limitations

- There is one owner account per installation, no two-factor sign-in and no email-based password reset (the reset is a
  command run on the server). The project has not had an outside security review. See the note in
  [docs/self-hosting.md](docs/self-hosting.md#security-note-read-this-first).
- Do not run a public demo and a real installation against the same database. Demo mode turns sign-in off.
- Invoices contain business and tax information. If you use a hosted AI provider, the invoice content is sent to that
  provider under its terms. Use a local model (`AI_PROVIDER=ollama`) if that is not acceptable.

## For people running an instance

Keep it behind HTTPS, keep the default localhost binding unless a reverse proxy is in front, use a strong database
password, and back up your data.
