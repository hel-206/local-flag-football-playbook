# Security policy

Do not report security vulnerabilities in public issues. Contact the repository
maintainer privately through the contact method listed in the repository’s
public profile, with steps to reproduce and affected versions. Do not include
passwords, SMTP credentials, database dumps, or user data.

Operators should keep Docker and the host updated, use a strong unique
Postgres password in `.env`, retain restrictive backups, and leave the default
loopback-only bind in place unless an HTTPS reverse proxy or tunnel is
configured. SMTP credentials belong in a local secret file, never Git.

The application allows public signup. Put an identity-aware allowlist such as
Cloudflare Access in front of an organization-facing hostname; a tunnel alone
does not restrict who may register.
