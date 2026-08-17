# Cloudflare Access and Tunnel subdomain

Cloudflare Tunnel is optional. For a local organization, put Cloudflare Access
in front of the hostname before creating the public route. Without Access,
anyone on the Internet can reach the signup form, create an account, and consume
storage. The app's own login is still required, but it is not an Internet-facing
membership allowlist.

Start with the local-only installation. Register the configured administrator,
make a backup, and set the final hosted values in `.env`:

```dotenv
APP_BASE_URL=https://plays.example.org
COOKIE_SECURE=true
PLAYBOOK_SOURCE_URL=https://github.com/hel-206/local-flag-football-playbook
```

Rebuild after changing the source URL because it is embedded in the web UI:

```bash
docker compose up -d --build
```

## 1. Create the Access gate first

Cloudflare recommends creating the Access application before the tunnel route;
otherwise the published hostname is available to everyone on the Internet.

1. In Cloudflare Zero Trust, go to **Access controls > Applications**.
2. Create a **Self-hosted and private** application and add the intended public
   hostname, such as `plays.example.org`.
3. Add an **Allow** policy whose Include rule contains either the organization's
   exact approved email addresses or its controlled email domain.
4. Do not use **Everyone** or an unrestricted one-time-PIN login method. Either
   choice allows any Internet user through the Access gate.
5. Save the application and use Cloudflare's policy tester for an allowed and a
   denied address.

Cloudflare Access applications are deny-by-default: a user must match an Allow
policy. Keep the allowlist aligned with the organization's membership.

Current Cloudflare references:

- [Publish a self-hosted application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)
- [Common Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/common-policies/)

## 2. Create the tunnel and route

Cloudflare currently recommends a remotely managed tunnel for most deployments:

1. Go to **Networking > Tunnels** and create a named tunnel.
2. Follow the displayed installation command on the Docker host. Treat its
   tunnel token as a secret; do not paste it into Git, `.env`, logs, or an AI
   prompt.
3. Add the public hostname route and point its HTTP service to
   `http://127.0.0.1:4180`.
4. Confirm the connector is healthy, then visit the HTTPS hostname. An
   unapproved address should stop at Cloudflare Access; an approved member may
   continue to the app login.

The Compose service remains bound to loopback. A tunnel uses outbound
connections, so do not open an inbound router port for this app.

## Locally managed alternative

For testing or legacy setups, a locally managed tunnel is also supported:

```bash
cloudflared tunnel login
cloudflared tunnel create local-flag-football-playbook
cloudflared tunnel route dns local-flag-football-playbook plays.example.org
```

Create `config.yml` outside this repository using the generated tunnel ID and
credential path:

```yaml
tunnel: YOUR_TUNNEL_ID
credentials-file: /private/path/YOUR_TUNNEL_ID.json
ingress:
  - hostname: plays.example.org
    service: http://127.0.0.1:4180
  - service: http_status:404
```

Validate and run it interactively before installing it as an OS service:

```bash
cloudflared tunnel ingress validate
cloudflared tunnel --config /private/path/config.yml run
```

Cloudflare recommends remotely managed tunnels for most use cases; locally
managed tunnels are mainly for development, testing, or legacy configuration.
See [Cloudflare's locally managed tunnel documentation](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/local-management/).

## Verification and maintenance

- Confirm the Access allowlist blocks an unapproved email before inviting users.
- Confirm `COOKIE_SECURE=true` and that login survives a page reload over HTTPS.
- Confirm the sidebar Source code link opens the exact deployed source version.
- Test password-reset links after any hostname change.
- Keep tunnel credentials and Cloudflare API tokens outside the repository.
- If the organization intentionally removes Access, document that public signup
  is open and accept the storage and account-abuse risk explicitly.
