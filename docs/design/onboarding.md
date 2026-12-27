> Revision of 18 November 2026: the engine-first flow below supersedes Docker-first and mandatory card-before-install recommendations. It completes the existing Reborn onboarding; it does not introduce a second wizard or alter billing adapters. See [the current installation handoff](engine-first-installation.md).

> **13 November 2026 owner revision:** The new website offer follows [website licensing](website-licensing.md) and ADR 0021. Website-first verified account handoff precedes App control. The 14-day no-card Business trial starts explicitly on the website after engine setup; no card or plan is required before linking. Missing/expired/over-capacity licenses show notices only. Preserve all security, role, ownership and rate-limit checks. The older billing-gate descriptions below describe the legacy App flow and are superseded for this offer. Current native Windows/macOS installers, npm and Ubuntu setup come from the real engine; Docker is a development-stack choice.

# Onboarding

Current CLI: `ptbk`. Project commands run in the project folder (or with `--path`). Before a project exists, owner recovery uses `ptbk connect --onboarding <engine-id> --setup-link` / `--reset-owner`, and setup resumes with `ptbk onboarding --id <engine-id>`. The examples of `doctor`, `login --local`, `reset --identity`, `custom-domain` and archive `import` below remain design requirements, not implemented ptbk commands. Docker examples are historical; use the current engine-first installation handoff.

**Someone who runs, or wants to run, the open Promptbook engine pastes one command and creates one passkey in the browser window the engine opens. After that, their engine has an address, a certificate, a tunnel, the signed UI and an owner, and we never held a key to any of it.**

This is the product spec for linking an engine to the platform, across every surface the person touches: our dashboard, the engine's terminal and CLI, the engine's open setup and sign-in pages, and the engine UI's first run. It fixes the steps, states, copy, errors and recovery. Visual design follows [ui.md](ui.md); the engine-side requirements behind it are in [installation.md](../engine-integration/installation.md). The spec's [Pairing and identity](../spec/zero-trust-spec.md#pairing-and-identity), [One address for users](../spec/zero-trust-spec.md#one-address-for-users) and [Moving existing deployments](../spec/zero-trust-spec.md#moving-existing-deployments) say why it works this way.

Copy in quotes is the English source text; Czech follows through i18n. Where the copy already exists in the dashboard, this document quotes it and marks changes as gaps.

## Principles

1. **Two actions after sign-up.** Paste a command, confirm a passkey. The engine opens its setup link in the browser itself; only where it cannot (a server over SSH) does the person open the link the terminal prints. Everything else (keys, hostname, certificate, tunnel, UI bundle) happens on its own, and each step reports itself.
2. **Narrate where the person is looking.** The terminal and the dashboard tell the same story in the same order, each from what it can see. Nobody has to switch windows to find out whether something worked.
3. **Every failure has a cause, a meaning and a next step.** An error names what failed, says whether anything is lost, and gives one command or button that fixes it. No stack traces, no "something went wrong".
4. **Zero trust shows as craft, not friction.** The setup link appears only on the engine's computer, because only the engine can make someone its owner. We say that once, warmly, at the moment it matters, and never as a warning wall.
5. **The dashboard says only what it can know.** It sees the link code, the registration, the heartbeat numbers and, through the relays, whether a tunnel is up. It never sees, asks for or shows anything from inside the engine, including the setup link.

## Surfaces

| Surface                                            | Who builds it      | Code                          | Onboarding job                                                                                            |
| -------------------------------------------------- | ------------------ | ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| Dashboard, `app.ptbk.io`                           | Us                 | Private                       | Account eligibility, link code and installation choices, live link progress, engine list                  |
| Installer and engine CLI, on the engine's host     | Engine team        | Open                          | Preflight checks, verified install, key, registration, progress, the setup link and QR, recovery commands |
| Engine gateway pages: `/setup`, sign-in, step-up   | Engine team        | Open                          | Owner's first passkey, later sign-ins                                                                     |
| Engine UI first run, `<engineId>.<engine domain>/` | Us (signed bundle) | Private, served by the engine | Render engine-owned onboarding prompts, then normal project UI                                            |

The gateway pages are engine code by design: anonymous visitors only ever reach open code ([spec, Architecture](../spec/zero-trust-spec.md#architecture)). We specify their behaviour and copy here. So that the first screen an owner sees matches our UI, we publish a small MIT stylesheet with the design tokens, and the mock engine's `/setup` and sign-in pages are portable, CSP-safe MIT reference pages the engine team may copy ([M-08](../plan/tasks/M-08-mock-engine-onboarding.md)). The engine team owns and reviews whatever it ships.

## What each side can observe

The dashboard's live view is built only from signals it already receives or that relays already hold as routing metadata. None of them is engine content.

| Signal                             | Source today                                                | Dashboard shows                                     | Status             |
| ---------------------------------- | ----------------------------------------------------------- | --------------------------------------------------- | ------------------ |
| Link code issued, expiry           | Dashboard (D-03)                                            | Install command and expiry date                     | Built              |
| Link code consumed, engine ID      | Registration `POST /v1/engines/register` (D-03)             | "Engine linked", engine ID, fingerprint             | Built (D-10)       |
| Engine running, version, counts    | Signed heartbeat every 60 s (D-05)                          | "Online", version                                   | Built (D-10)       |
| Owner set up                       | Heartbeat `members` ≥ 1 (0 until the owner's first passkey) | "Owner set up" or "Waiting for the owner's passkey" | Built (D-10)       |
| Reachable through a relay          | Relays report their ready tunnels every 60 s (R-07)         | "Reachable through 2 relays"                        | Built (R-07, D-10) |
| Certificate issued                 | Public Certificate Transparency logs                        | Not shown in v0                                     | Later              |
| Setup link, setup secret, passkeys | Engine only                                                 | Never. The dashboard says where to look instead     | By design          |

The engine sees everything about itself and narrates it in the terminal ([installation.md, first-start output](../engine-integration/installation.md#first-start-output)).

## Journey 1: new person, new engine

The spec's v0 flow. Target from landing on `app.ptbk.io` to a signed-in engine: **under 10 minutes** on a supported host with its published runtime or the supported Ubuntu bootstrap, of which the person actively spends under 3.

```mermaid
sequenceDiagram
    actor P as Person
    participant D as Dashboard
    participant T as Terminal on the engine host
    participant E as Engine
    participant R as Relays
    P->>D: sign up (email link, passkey), subscribe
    D-->>P: install command with a one-time link code
    P->>T: paste the install command
    T->>E: verify and start the signed engine image
    E->>E: create engine key
    E->>D: register (signed, with the link code)
    D-->>E: engine ID, hostname, relays
    D-->>P: live: "Engine linked" with fingerprint
    E->>R: open a tunnel to every relay
    E->>E: certificate through the relay (TLS-ALPN-01), UI bundle verified
    E->>D: first heartbeat (members 0)
    D-->>P: live: "Online, waiting for the owner's passkey"
    T-->>P: setup link and QR, opened in the browser on a local desktop (only here)
    P->>E: open /setup#secret, create passkey
    E->>D: next heartbeat (members 1)
    D-->>P: "Ready", Open engine
```

### Step 1. Sign up (dashboard, built in D-09)

- `/continue` (D-32, D-34; `/signin` and `/signup` redirect here): "Sign in or create an account" → email → Continue → "Check your email" → link (15 min, single use) → "Create your passkey". Lands on `/engines`. A passkey this browser has signs in from the email field's autofill instead, and "Use a passkey" opens the picker on purpose; Continue itself never opens one.
- Target: under 2 minutes. The email round trip dominates.
- The empty state already says: "No engines yet" / "Link an engine to this organization to see it here with its status, fingerprint and address. Linking ties it to the organization for routing and billing only; it grants nothing inside the engine." Action: "Link an engine".

### Step 2. Account eligibility (existing adapters)

The dashboard checks whether this account may issue a link code using the existing eligibility API. This installation change adds no payment, licence enforcement or card step. In the existing billing-off staging configuration the install choices appear directly. An explicitly configured legacy Stripe/fake billing adapter retains its existing eligibility and Checkout behavior; it is not a prerequisite imposed by this installer. Website-owned licensing is a separate integration.

### Step 3. Install command (dashboard, built in D-03, to extend)

The one-time code is issued once on load, expires at its returned `expiresAt`, and is never fetched again. The default tab shows the local terminal command for the browser’s platform. A single tab list offers the other targets, the AI prompts, **Windows EXE** and the configured paths. The one-line Bash/zsh, Windows PowerShell and clean Ubuntu VPS commands fetch `/install.sh`, `/install.ps1` or `/install-server.sh` and pass the code in `PTBK_LINK`; the scripts install one exact published package and verify the CLI before `init --prepare-only --link`. No working directory, agenda, framework-scope question or second interactive init/connect is required.

AI prompts are localized, distinguish this computer from an existing VPS over SSH, and retain the exact issuance-time pairing context. They preserve data/sign-ins and native approvals, run the engine as an ordinary user, and leave agenda/harness choices to the engine's `onboarding@1` UI. The EXE is an actual version-matched asset with its SHA-256 and a checked PowerShell pairing block after installation. There is no invented pairing deep link. macOS DMG remains available through the public catalogue.

`ENGINE_INSTALLATION` contains reviewed release metadata. Its optional `installationOptions` response is a discriminated union of command, AI and download payloads; long prompts never enter the 512-character legacy shell-template schema. `INSTALL_COMMANDS` and `INSTALL_GUIDE_URL` remain supported, with tabs for configured running-project and Compose commands. The running-project tab also offers the raw pairing URL when available. Older configurations keep their existing tabs. The generated Bash command is also retained in `installCommands` for the legacy presentation.

The next step is the owner setup link printed by the engine, followed by passkey, brief/files and harness setup on that engine's origin. The dashboard never receives the owner setup secret or project content. A short muted note under the tabs explains host permissions and indirect access when sharing a project, with a dedicated computer or VPS as alternatives.

Also built in [D-10](../plan/tasks/D-10-live-link-progress.md):

- The link code is created on page load once the person is entitled, so the command is there without an extra click. Leaving and coming back creates a new code; old ones expire after 30 days or when revoked. At most 5 are active per organization: past that the page says "Too many unused link codes" and links to Engines, which lists the unused codes (created, works until) with "Revoke code" in a ⋯ menu. A team's new code ends its earlier one.
- The expiry shown is the code's own `expiresAt`, from the configured lifetime, not a hard-coded number.
- Below the card, the live progress panel (step 4) starts in its first state.

### Step 4. Live link progress (dashboard, built in D-10)

The page polls a link-code status endpoint (by a link-code ID returned at issuance, never the code) every 3 seconds while visible and shows a vertical checklist. Each row is text first, with an icon that is never the only signal ([ui.md, Accessibility](ui.md#accessibility)), and the region is an `aria-live="polite"` region announcing only state changes.

| #   | State                 | Copy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Observed from              |
| --- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| 1   | Waiting               | "Waiting for your engine to link. Run the command above; this page updates by itself."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Code unused, not expired   |
| 2   | Linked                | "Engine linked." Below: engine ID (short, copy full), the address, and the fingerprint at large size: "Your terminal shows the same fingerprint. Compare them: if they differ, this is not your engine."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Code consumed              |
| 3   | Online                | "Engine online, version {version}."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | First heartbeat            |
| 4   | Reachable             | "Reachable through {n} relays."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Relay tunnel report (R-07) |
| 5   | Waiting for the owner | The tab that showed the command opens the engine's setup page by itself once the heartbeat says `ownerHandoff: "ready"` ([ADR 0023](../adr/0023-owner-setup-handoff.md)): "Opening your project's setup…". Any other tab, or an engine without the handoff: "Finish in the browser window that opened on the engine's computer: create your passkey there. Nothing opened? Open the setup link the engine's terminal shows, or run `ptbk connect --setup-link` in the project folder for a new one. During pending setup add `--onboarding <engine-id>`. This page updates when you're done." Screen readers hear "Engine online. Finish in the browser window that opened on the engine's computer, or run `ptbk connect --setup-link` there." | Heartbeat `members` = 0    |
| 6   | Ready                 | "Your engine is ready." Primary button "Open engine" (`https://<hostname>/`, new tab, no referrer). Secondary: "Back to engines".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Heartbeat `members` ≥ 1    |

Rules:

- Rows 3 to 5 may arrive in any order; the list shows them in this order and ticks each when seen.
- After 2 minutes in row 1: add "Nothing yet? The engine reports problems in the terminal. Common causes:" with three links into [Troubleshooting](../engine-integration/installation.md#troubleshooting) (no outbound HTTPS, a proxy, an expired code).
- After 3 minutes in row 2 without row 3: "Linked, but no heartbeat yet. The engine may still be downloading or starting. If the terminal shows an error, it says what to do."
- The command and its expiry go at row 2; the code is used.
- The page remains valid after a reload by keeping the link-code ID (not the code) in the URL, `/engines/new?link=<id>`, so a person who closes the tab can come back to the progress. The command itself is not shown again.
- Row 5's handoff: on "New project" the SPA draws a 128-bit secret `S` before it asks for the code, keeps it only in `sessionStorage` under the code's ID, and sends `SHA-256(S)` with the request. It waits for the code linked, the engine reachable, `members` = 0 and `ownerHandoff: "ready"`, then deletes `S` and goes to `https://<hostname>/setup#<S>` in the same tab, so no popup blocker applies. A reload keeps `S`; another tab, another device or more than 30 minutes falls back to the copy above.
- If the person leaves, the engine list shows the same states as badges: "Waiting for first heartbeat" (built), "Online", and "Owner not set up" (D-10).

An email "Your engine {hostname} is online" goes out at the first heartbeat (built, D-12), so somebody who walked away during the image download gets the nudge. It contains no setup link, only "Finish setup on the engine's terminal". It is skipped when that heartbeat already counts a member (an engine with an owner before linking, Journey 2b), and it also reaches someone who is still on the page, since the dashboard does not track presence.

### Step 5. The terminal (engine installer, engine team)

The installer and the engine narrate the same steps. The exact output contract, what must and must never be printed, and the failure lines are normative in [installation.md](../engine-integration/installation.md#first-start-output). The happy path reads:

```text
Promptbook engine installer

  ✓ Docker 27.3, linux/amd64
  ✓ Outbound HTTPS works (no proxy)
  ✓ Clock in sync
  ✓ Engine 1.9.0 verified: signed by webgptorg/promptbook, in the public release log
  ✓ Engine started, data in volume promptbook-data
  ✓ Linked to your Promptbook account
        Engine ID     k5dq4t…  (26 characters)
        Address       https://<engineId>.<engine domain>
        Fingerprint   7KQ2-M9XD-4TRA-0VHE-PZ3N   (the dashboard shows the same)
  ✓ Connected to 2 of 2 relays
  ✓ Certificate issued for <engineId>.<engine domain>
  ✓ Engine UI 1.9.0 verified

Your engine is ready. Make yourself its owner in your browser:

  https://<engineId>.<engine domain>/setup#<secret>

  <QR code of the same link>

Opened in your browser. Create your passkey there.

This link makes whoever opens it the owner. It works once, until 14:32 (30 minutes).
Do not paste it into chats or tickets. If initialization is still running, the terminal renews the link automatically. Otherwise: ptbk connect --setup-link
```

- On a local desktop the engine opens the link in the default browser, so the paste ends at the passkey prompt. Over SSH, in a container, without a display or with `--no-open` it only prints, and "Opened in your browser" is left out. Which process does this, and when, is in [installation.md](../engine-integration/installation.md#the-setup-link).

- The engine UI comes with the engine: the image carries its own release's UI bundle, so "Engine UI verified" needs no download and no 72-hour wait ([installation.md, The first UI bundle](../engine-integration/installation.md#the-first-ui-bundle)).
- Target: from paste to the setup link in **under 2 minutes** with the image download, **under 30 seconds** once the image is present. The certificate is the slowest step after the download; while it runs, the line reads "… Getting a certificate (usually under 30 s)".
- The setup link is printed only when the address is reachable with a valid certificate and the gateway serves `/setup`. A link that opens onto a certificate error teaches people to click through warnings.
- The QR code is for opening the link on a phone that holds the person's passkeys. It is the same URL; the fragment never leaves the browser.
- The link goes to the interactive terminal only, never to the engine's log stream ([installation.md](../engine-integration/installation.md#the-setup-link)), because container logs get shipped to log services that other people can read.

### Step 6. Owner setup page (engine gateway, engine team)

`https://<engineId>.<engine domain>/setup#<secret>`. The page reads the fragment once, removes it from the address bar (`history.replaceState`), and sends it to the engine only inside the WebAuthn registration request.

| State                             | Heading and copy                                                                                                                                                                                                                                                                                                                                  | Action                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Valid link, no owner yet          | "Set up your project" / "You are about to become the owner of this project. Your passkey stays with you; the project keeps only its public half." Engine address, engine ID, fingerprint.                                                                                                                                                         | "Create passkey"             |
| Passkey prompt open               | "Confirm on your device: fingerprint, face, PIN or security key."                                                                                                                                                                                                                                                                                 | "Reopen passkey prompt"      |
| Passkey cancelled or not allowed  | The same wording as the dashboard's passkey errors ("The passkey prompt was closed or timed out. Try again when you are ready.")                                                                                                                                                                                                                  | "Try again"                  |
| Done                              | "You are the owner." / "Sign in from any device with this passkey. To add a device without synced passkeys, use Security in the project." / "Your passkey is ready. Open your project to continue. If you started on the Promptbook dashboard, its tab shows this project as ready by itself; you can close it." Short trust-mark seal animation. | "Open your project" (to `/`) |
| Link expired                      | "This setup link has expired" / "Setup links work for 30 minutes. If the initialization command is still running in your terminal, open the newest link or scan the newest QR code there. Otherwise, run `ptbk connect --setup-link` on the project's server."                                                                                    | none                         |
| Link already used, owner exists   | "This project already has an owner" / "Sign in with your passkey. If you are the owner and lost every passkey, run `ptbk connect --reset-owner` on the server."                                                                                                                                                                                   | "Sign in"                    |
| No fragment or malformed          | "This page needs the setup link from the project's terminal." Same command hint.                                                                                                                                                                                                                                                                  | none                         |
| No passkey support in the browser | "This browser cannot create passkeys." Routes from the spec's table: Windows Hello PIN, a password manager, a phone nearby, a security key.                                                                                                                                                                                                       | "Try again"                  |

The page never says which of "expired", "used" or "wrong" applies when that would help someone guessing secrets: wrong and expired secrets get the same "expired" answer; "already has an owner" is public anyway (the sign-in page shows it).

While an explicit passkey prompt is open, “Reopen passkey prompt” requests a fresh challenge for the same action. A person who switches away to unlock a password manager can continue in place. The action disappears once verification begins.

The fingerprint and engine ID let a careful owner check, before creating the passkey, that this is the engine their terminal described.

### Step 7. First run in the engine UI (our bundle)

After setup the gateway signs the owner in on the engine origin. An engine advertising `onboarding@1` supplies the current prompt and state: brief and optional `files@1` attachments (including clipboard paste and drag-and-drop on the brief field), available harnesses and their native sign-in, preparation, proposed project name/folder and final confirmation. The UI renders these prompts rather than inventing a provider list or requiring a provider API key. Native subscription sign-in and its terminal fallback stay available where supported. Every answer carries the current `promptId`; stale answers are refused.

When a brief accepts attachments, paste clipboard files into the text field or drop files onto it. Both work like the existing file picker: uploaded files appear below the brief and can be removed before continuing. Pasting plain text still edits the brief.

On sign-in and API-key prompts, actions the engine offers without a link sit next to the main action. If the engine offers “Skip this tool”, it skips only the current tool and keeps setup open.

While preparation runs, the service remains available and the UI shows the actual working state. Continue later saves accepted answers/files, including across a service restart. A pending engine cannot start ordinary agent work. Final confirmation publishes one project under the shared projects home and preserves its engine identity, pairing, passkeys, uploads and verified harness settings. Only then does the normal product UI open; it requires the approved signed bundle. An absent bundle is an actionable readiness problem, never permission to bypass signature checks.

After completion, optional actions include adding another device, inviting a member where supported, and choosing an update policy. Existing engines without a pending initialization keep their normal first-run controls.

Target: first chat reply within 10 minutes of landing on the dashboard.

## Journey 2: an existing engine operator

The realistic first users already run the predecessor, the open `agents-server` (the `promptbook` repository, `apps/agents-server`, a Next.js app). It reaches them today in four shapes, and none of them has an engine key, a setup secret or passkeys:

| How it runs today                                                                                | Data lives in                                               | First admin                   |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- | ----------------------------- |
| VPS installer (`install.sh`: git clone, `npm ci`, pm2, nginx, certbot; Ubuntu 24.04, amd64 only) | SQLite and a local S3 under `/opt/promptbook-agents-server` | `admin` with `ADMIN_PASSWORD` |
| Docker image `hejny/promptbook` (stateless, amd64, port 4440, no TLS)                            | An external Supabase                                        | `ADMIN_PASSWORD`              |
| Vercel with Supabase (deploy button)                                                             | Supabase                                                    | `ADMIN_PASSWORD`              |
| `ptbk agents-server start` from npm                                                              | `.promptbook/` in the working directory                     | `ADMIN_PASSWORD`              |

The spec moves them by import into a fresh engine, not by upgrading in place, because the old server code is what this design replaces ([spec, Moving existing deployments](../spec/zero-trust-spec.md#moving-existing-deployments)). Their agents, books and files must survive; their passwords and their nginx must not.

### 2a. Move a predecessor deployment

1. **Dashboard:** Journey 1, steps 1 to 3. The "Already running Promptbook" tab says: "Moving from an existing Promptbook server? Install the new engine next to it, then import your agents. Your old server keeps running until you switch." and links to [installation.md, Moving an existing deployment](../engine-integration/installation.md#moving-an-existing-deployment).
2. **Old server:** the existing admin backup export (Admin → Backup, a ZIP) is the input. Whether `import` reads that ZIP as is, or the old server gets a dedicated export, is the engine team's call; the operator should not need a shell on the old server for a Vercel deployment.
3. **New engine:** installed with the link code as in Journey 1 (same host or a new one; on the same host the installer warns if nginx already holds 443 and explains that the new engine needs no inbound port at all). Then `promptbook-engine import <archive>`. Terminal: counts per kind ("Imported 14 agents, 212 files, 3 users"), never names or content.
4. **Owner:** the setup link as in Journey 1. Imported users see "Register a passkey" at their next sign-in on the new address; password sign-in ends after the grace period (spec proposal: 14 days), or at once in strict mode. The import cannot carry passwords into passkeys, and it must not keep `ADMIN_PASSWORD` as a way in.
5. **Address:** the old domain stays reachable only as an Enterprise custom domain (Journey 4), or as a redirect from the old nginx to the new address. Everyone else gets `<engineId>.<engine domain>`.
6. **Switch off:** stop the old server, its nginx site and certbot timer, and remove inbound firewall rules.

The terminal and the import report say what changed on purpose, so it reads as an upgrade, not a loss: no admin password, no inbound port, no browser shell, no custom JavaScript in zero-trust mode, no error reporting to a third party and no background sync with other servers unless the owner turns them on.

Servers we host today for customers on the shared Vercel deployment are not self-hosted engines. They move by the same import once the customer runs an engine; how we offer that (a guided migration, a deadline, help with a host) is a business decision outside this spec.

### 2b. Link an engine that already runs without the platform

A new engine started in `local` mode (no link code), or in `direct` mode, joins with:

```sh
ptbk connect --link <code>
```

It creates the engine key if none exists, registers, switches to `tunnel` mode, binds to localhost, and prints the same steps as Journey 1. Data stays. Passkeys are bound to the hostname, so passkeys from the old address do not work on the new one: the CLI prints a link that adds a passkey to the existing owner instead of creating a new owner. The dashboard's live progress is the same as in Journey 1, and row 5 ("Waiting for the owner") is skipped because the heartbeat already reports members.

Decided: in v0 this starts from the CLI only, because shell access is the trust level that changing an engine's address needs. The dashboard's "Already running Promptbook" tab shows the exact one-liner with a copy button, so it is still one paste. A "Connect to Promptbook" form in the engine UI comes in v1, designed together with the passkey handover to the new hostname.

### 2c. Engine first (works, not promoted)

Someone may install the engine before having an account: without a link code it starts in `local` mode, listens on 127.0.0.1 only and prints "Not linked. To reach this engine from anywhere, create an account at app.ptbk.io and run `ptbk connect --link <code>`." The owner can use it through `ssh -L` in the meantime. Linking later is Journey 2b. The dashboard and the marketing pages promote account first; the install guide documents this path.

## Journey 3: another engine for an existing account

`/engines` → "Link an engine" → Journey 1 from step 3. The engine switcher's "Add engine" in the engine UI opens the same page ([ui.md, Shell](ui.md#shell)).

## Journey 4: Enterprise custom domain

Agreed individually; no self-service ([D-08](../plan/tasks/D-08-custom-domains.md), runbook in `apps/dashboard/runbooks/custom-domain.md`).

1. The customer picks a subdomain, for example `agents.example.com`. Never an apex (`example.com`): an apex cannot carry a CNAME. The engine refuses an apex with "Use a subdomain such as agents.example.com; an apex domain cannot point here".
2. On the server: `promptbook-engine custom-domain agents.example.com`. It prints the DNS record to create (a CNAME from `agents.example.com` to `<engineId>.<engine domain>`, never to a relay) and the claim to send us: the hostname and its signature in one copyable block.
3. The customer creates the CNAME and sends the block to their Promptbook contact.
4. A platform admin adds it and checks DNS (built, D-08). The engine page shows it under "Custom addresses" (built).
5. The engine notices the relays now route the name, gets its certificate and prints "✓ agents.example.com is live". The owner registers a passkey for the new address from the engine UI (passkeys are bound to the hostname), using an "add this address" link the engine shows.

Gap: there is no customer-facing status between steps 3 and 5. The engine's terminal and Security page are where the customer sees progress.

## Journey 5: members later

Members are granted on the engine, never by the dashboard ([spec](../spec/zero-trust-spec.md#pairing-and-identity)). People are invited in the dashboard; they ask the engine for access with their own passkey, and someone on the engine approves them with the code on their screen ([teams](../spec/teams.md#adding-a-person)). The engine UI's Members page links to the dashboard for inviting and no longer creates the engine's own invite links (`POST /invites`). The dashboard learns only the member count from the heartbeat. Dashboard organization members (billing colleagues) are a separate, later feature and grant nothing on engines.

## Failures and edge cases

Each row: what the person sees on each surface, and the way out. Engine-side wording is normative in [installation.md](../engine-integration/installation.md#troubleshooting).

### Link code

| Case                                                                                 | Terminal                                                                                                                                                                 | Dashboard                                                                                  | Way out                                                |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Expired, used or mistyped (`invalid-link-code`)                                      | "✗ The link code was not accepted. Codes work once and expire after 30 days. Create a new one at app.ptbk.io → Link an engine, then run: ptbk connect --link <new code>" | Row 1 stays; at expiry "The link code expired" with "Create a new link code" (built)       | New code; the key and data are kept                    |
| Key belongs to another organization (`engine-exists`)                                | "✗ This engine is already linked to another Promptbook organization. Sign in to that account, or reset this engine to give it a new identity."                           | Nothing changes; the code stays unused                                                     | Use the right account, or `reset --identity`           |
| Engine removed or suspended (`engine-suspended`)                                     | "✗ This engine identity was removed or suspended and cannot be linked again. Give it a new identity: promptbook-engine reset --identity"                                 | The old row shows "Removed" or "Suspended"                                                 | New identity ([Identity and data](#identity-and-data)) |
| Not entitled or at the limit                                                         | "✗ Your Promptbook plan does not allow another engine. Check Billing at app.ptbk.io."                                                                                    | Prevented earlier: the plan step (step 2) or "Your plan's engine limit is reached" (built) | Subscribe or upgrade                                   |
| Rate limited                                                                         | "… The platform is busy; retrying in 2 minutes." The engine retries, it does not exit                                                                                    | "Too many attempts. Wait a minute and try again." when creating codes (built)              | Wait                                                   |
| Dashboard unreachable                                                                | "… Cannot reach app.ptbk.io (timeout). Retrying; check outbound HTTPS and proxy settings if this persists." Retries with backoff while the code is valid                 | Row 1 after 2 minutes shows the troubleshooting hint                                       | Fix network; the same code works while it is valid     |
| Engine gets someone else's identity back (`engine-id-mismatch`, `hostname-mismatch`) | "✗ The platform answered with an identity that is not this engine's. Not linked. Report this to security@ with the time."                                                | Nothing                                                                                    | A bug or an attack; never accepted                     |

### Network

| Case                                           | Behaviour                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Behind NAT, no public IP                       | Works without changes: everything is outbound. Nothing to configure; the installer says "Nothing inbound is needed" in its preflight.                                                                                                                                                                |
| Only port 443 outbound                         | Works. Preflight checks HTTPS to the dashboard, every relay and the release store, and names the one that fails.                                                                                                                                                                                     |
| HTTP proxy (`HTTPS_PROXY`)                     | The installer detects proxy variables in the shell and passes them to the engine. Preflight prints "✓ Outbound HTTPS works through proxy http://proxy:3128". A proxy needing credentials goes in the URL; the installer never echoes it.                                                             |
| TLS-inspecting proxy                           | Preflight detects that the relay's certificate is not publicly trusted and stops: "✗ A proxy is inspecting HTTPS. Add its CA certificate with --extra-ca /path/to/ca.pem." The browser still sees the engine's own certificate, end to end; the installer says so in one line, because people worry. |
| Proxy blocks WebSockets                        | Tunnel fails after the upgrade: "✗ The proxy does not allow WebSocket connections to the relays. Ask your network team to allow WebSocket (HTTP upgrade) to the relay hostnames below." with the list.                                                                                               |
| Clock off by more than a minute                | Preflight: "✗ The system clock is {n} s off. Heartbeats and certificates need the right time. Enable NTP (timedatectl set-ntp true)." Later skew shows in the engine's Security page (built in the contract).                                                                                        |
| One relay unreachable                          | "✓ Connected to 1 of 2 relays" with a dim line naming the other and "retrying". Not an error: browsers fall back. The dashboard shows "Reachable through 1 relay".                                                                                                                                   |
| Certificate fails (CA unreachable, rate limit) | "… Certificate not issued yet: {short reason}. Retrying in {time}." The setup link waits. After 10 minutes: a hint to [Troubleshooting](../engine-integration/installation.md#troubleshooting). The dashboard shows Online but not Ready.                                                            |

### Engine offline

- **Never came online after linking:** row 2 stays, then the hint in step 4. The list shows "Waiting for first heartbeat" (built).
- **Went offline later:** the list shows "Offline" after 195 seconds without a heartbeat (built), and one email "Your engine {hostname} is offline" per outage (built). The first heartbeat after that email sends "Your engine {hostname} is back online", with since when and for how long it was offline (built, D-12). The engine page of an offline engine shows "Last seen {time}. If the server is up, run this in the project folder:", `ptbk status` to copy, and a link to the guide's [troubleshooting](../engine-integration/installation.md#troubleshooting) (built, D-12).
- **Online but not reachable:** heartbeats arrive (they go straight to the dashboard) while no tunnel is up. The list and the engine page show Online with "Not reachable: no relay connection" (R-07); on the link page it links to the proxy troubleshooting (D-10).

### Setup and owner

- **Setup link expired before use:** on the server, `ptbk connect --setup-link` prints a fresh one and invalidates the previous one. It works only while the engine has no owner.
- **Somebody else used the setup link first** (for example, it leaked into a shared log): the dashboard turns "Owner set up" although the person did not do it, and the real owner's setup page says "This engine already has an owner". The way out is `ptbk connect --reset-owner` on the server, which revokes every passkey and session and prints a fresh setup link. The engine's audit log records the first setup with its client IP.
- **Owner lost every passkey:** `ptbk connect --reset-owner` (spec). Terminal: "This removes every passkey and signs out every session. Agents and data stay. Type the first 8 characters of the engine ID to continue." Then the setup link as in step 5. The dashboard plays no part and cannot.
- **Remote access is down and the owner needs in:** `promptbook-engine login --local` prints a one-time link for `http://localhost:4440`, reached through `ssh -L 4440:localhost:4440 <server>` (spec, Operations).

### Identity and data

- **Data directory lost, key gone:** the engine is a new identity. Run the installer with a new link code; it gets a new engine ID and address. In the dashboard, the old engine turns Offline; remove it (Remove project) so its address cannot be routed again. Bookmarks and passkeys for the old address stop working. The engine's data is gone unless a backup exists (restore needs the backup and its key; passkeys are re-registered through a setup link).
- **Key kept, registration file lost:** a new link code from the same organization re-links the same identity (idempotent, built in D-03); nothing changes for users.
- **Moved to a new server with the data volume:** nothing to do; the identity travels with `PTBK_DATA_DIR`. Two engines must never run from copies of the same volume: the relays accept one tunnel per engine and relay, and the second replaces the first; the engine logs "replaced by another connection with this engine's key" and stops that link. The dashboard sees one engine.
- **Engine key compromised:** dashboard, engine page, "Remove project" (step-up, permanent; [ADR 0028](../adr/0028-clean-removal.md)), or `ptbk unlink` on the server. Then on the server `promptbook-engine reset --identity`, a new link code, and the owner's setup link. The terminal explains: "A new identity means a new address. Passkeys for the old address will not work here; you will create a new one."

## What we deliberately cannot do

Say these plainly in help and support answers; they are the product.

- We never see the setup link or secret, so we cannot make anyone, including ourselves, owner of an engine, and support cannot "resend the setup link". Only someone with a shell on the server can.
- We cannot reset an owner, add a passkey or a member, or recover an engine's data. `ptbk connect --reset-owner` and backups are on the engine.
- We store nothing from inside the engine, not even encrypted: no agent names, no prompts, no files, no member names. The dashboard can show counts and versions, nothing else.
- We cannot show the engine's own status pages in the dashboard, embed it or prefetch it. "Open engine" is a plain link.
- We cannot move an engine between organizations or rename its address: the address is derived from the engine key.

## Time-to-value targets

| Segment                              | Target   | Dominated by                      |
| ------------------------------------ | -------- | --------------------------------- |
| Landing → account with passkey       | < 2 min  | Email link                        |
| Account → install command            | < 1 min  | Checkout (or trial)               |
| Paste → setup link, image not cached | < 2 min  | Image download                    |
| Paste → setup link, image cached     | < 30 s   | Certificate                       |
| Setup link → signed in               | < 1 min  | Passkey prompt                    |
| Landing → first agent reply          | < 10 min | Provider key and the agent wizard |

X-07 measured the stack's share on the local stack with the mock engine and a cached image, over three runs (#125): landing → account with passkey 1.0–1.4 s, account → install command 0.6–1.7 s, install command → setup link 9.5–9.7 s, setup link → signed in 0.2 s, and landing → ready 20–21 s. Passkeys come from a virtual authenticator, so these leave out the person's own time. The test records them as `timing` annotations and `onboarding-timings.json` in its report. Not measured yet: the uncached image, landing → first agent reply, and the real engine on staging (E-03).

## Follow-up tasks

The gaps between this spec and `main` became these briefs. All have merged: C-11 first, then M-08, then D-10, D-11 and D-12, with R-07 alongside; X-07 closed the flow.

| ID                                                          | Lane        | Scope                                                                                                                                                                                                                                                                                                 | Status                        |
| ----------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| [C-11](../plan/tasks/C-11-onboarding-contract-additions.md) | Contracts   | Additive only: `not-entitled` and `rate-limited` in `REGISTRATION_ERROR_CODE`; the engine fingerprint derivation (`ptbk-fingerprint-v1`) moves from `packages/ui` to `@ptbk/protocol`, so the open engine can print and show it                                                                       | Done (#106)                   |
| [M-08](../plan/tasks/M-08-mock-engine-onboarding.md)        | Mock engine | Setup secret, `/setup` with WebAuthn, `connect`, `setup-link`, `owner --reset`, `status`, the first-start output contract, `members` meaning; MIT reference gateway pages and token stylesheet; registration fixes (401 in the fake dashboard, `not-entitled`, `rate-limited`, retry instead of exit) | Done (#114, #116, #119, #120) |
| [D-10](../plan/tasks/D-10-live-link-progress.md)            | Dashboard   | Trial with a card (once per organization), entitlement-first plan step, return from Checkout to the link page; live link progress with link-code status, states 1–6, `?link=<id>` resume, TTL copy from config, "Owner not set up" state                                                              | Done (#121, #123)             |
| [D-11](../plan/tasks/D-11-install-command-tabs.md)          | Dashboard   | Install command tabs (installer, Compose, already running) from configuration                                                                                                                                                                                                                         | Done (#122)                   |
| [D-12](../plan/tasks/D-12-engine-online-emails.md)          | Dashboard   | "Your engine is online" and "back online" emails, offline page hint                                                                                                                                                                                                                                   | Done (#124)                   |
| [R-07](../plan/tasks/R-07-tunnel-presence.md)               | Relay       | Relays report which engines have a ready tunnel; the dashboard shows "Reachable" or "Not reachable"                                                                                                                                                                                                   | Done (#105)                   |
| [X-07](../plan/tasks/X-07-e2e-onboarding.md)                | E2E         | Journey 1 end to end on the compose stack, with the negative paths and the targets measured                                                                                                                                                                                                           | Done (#125)                   |

X-07 also found that "Open engine" lands on sign-in, because the `SameSite=Strict` session cookie does not travel on a link from another site. The reference sign-in page now resumes an existing session first (#125, [gateway.md](../engine-integration/gateway.md#sessions)). A follow-up made the gateway's redirect to sign-in keep the requested path in `next` (#127, [gateway.md](../engine-integration/gateway.md#anonymous-access)).

Engine-side work is listed in [installation.md](../engine-integration/installation.md) and [checklist.md](../engine-integration/checklist.md) (ENG-100 to ENG-110). The configuration names there are the same ones the test harnesses use ([testing-against-the-platform.md](../engine-integration/testing-against-the-platform.md#engine-settings-the-harness-uses)); C-08's launch contract fixes the subset conformance relies on ([identity-and-registration.md](../engine-integration/identity-and-registration.md#launch-contract)).

## Decisions

Taken 2026-10-26. Seb decided 1, 2, 5 and 7, and delegated 3, 4, 6 and 8 with one priority: "secure as well as seamless and very intuitive".

1. **Link flow:** a link code from the dashboard inside the install command; `connect --link <code>` for an engine that already runs. An engine-shown code approved in the dashboard (a device flow) is revisited after v0: it needs a new engine-facing endpoint, and it lets someone talk a person into approving a stranger's engine into their account.
2. **Distribution (revised 18 November):** published npm/Reborn engine-first setup is the default, alongside paired AI installation and Windows EXE. Clean Ubuntu uses the verified bootstrap; existing configured Docker/Compose remains advanced. macOS DMG remains in the public catalogue.
3. **Connecting a running engine:** from the CLI only in v0, shown in the dashboard as an exact one-liner with a copy button. A connect form in the engine UI comes in v1, with the passkey handover to the new hostname designed then.
4. **Account first** is promoted; engine first (local mode, `connect` later) works and is documented, not promoted (Journey 2c).
5. **Billing (revised 18 November):** this installation flow adds no card or billing prerequisite. Existing explicitly selected billing adapters retain their behavior; website licensing is separate.
6. **No engine contract change** beyond C-11's additive pieces. Progress comes from the registration, the heartbeat (`members` is 0 until the owner's first passkey, normative in installation.md) and the relays' presence reports (R-07).
7. **First UI bundle:** the engine image carries its own release's UI bundle, with the delay counted from the release's trusted log time, and the installer pins only releases already past their delay. Until UI bundles ship inside engine releases, running the installer counts as the owner approving the first bundle by hand. This needs the engine team and the release key holders.
8. **Gateway pages:** we publish a small MIT stylesheet with the design tokens; the mock engine's `/setup` and sign-in pages are portable, CSP-safe MIT reference pages the engine team may copy (M-08). The engine team owns and reviews what it ships.
