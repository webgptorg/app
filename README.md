Hi Pavol,

`owner-handoff.patch` implements the owner setup handoff ([ADR 0023](https://github.com/webgptorg/app/blob/main/docs/adr/0023-owner-setup-handoff.md), [AGENT_BRIEF entry of 2026-11-27](https://github.com/webgptorg/app/blob/main/docs/engine-integration/AGENT_BRIEF.md#2026-11-27-owner-setup-handoff-from-the-pairing-tab-adr-0023)). The dashboard tab that showed the install command keeps its own setup secret and gives you only its SHA-256 in the registration answer. You keep that as a second setup slot for 30 minutes, and once your heartbeat says `ownerHandoff: "ready"` the tab opens `/setup#S` itself, so nobody has to copy a link out of SSH. Apply it with `git am owner-handoff.patch`. It's based on `reborn/2026-10` at `39772f47df9918abb37ee9c630a58b71c32d8152`, and `git apply --check` passes there.

What it does:
- `registration.ts` reads `ownerSetupCommitment` the same way it reads `memberKey`. The value travels next to the registration, never inside the stored one.
- `access.ts` keeps it in `access.json` as `handoff` (hex digest plus expiry), next to `setup`. `setupSecretValid` accepts either slot. `completeSetup` spends both slots and writes `passkey.register` to the audit chain with the client IP, adding `details: { via: 'owner-handoff' }` when the handoff slot was used. `createSetupSecret` (`--setup-link`, DigitalOcean) replaces only `setup`. `resetOwner` drops both.
- `connection.ts` accepts the slot after `pair()` and after the launch-contract registration. The heartbeat carries `ownerHandoff: 'ready'` while the slot is live, there is no owner and `notReadyReason()` is empty. A beat goes out as soon as `changed()` sees that turn on. `setupLink()` marks the link `handoff`, and `showOwnerSetup` then prints it without opening a browser.
- `gateway.ts` writes a warning line naming `ptbk connect --reset-owner` when the owner came in through the handoff. `settings.ts` adds `PTBK_OWNER_HANDOFF=on|off` (anything else is refused). `connect.ts` stores the slot itself when it registers while the engine is stopped.
- Tests: the new `test/app-owner-handoff.test.mjs`, plus additions to `app-connection.test.mjs` and `owner-setup.test.mjs`. I could not run anything here, so please run `npm run typecheck` and `npm test` first.

How to verify:
- Run `ptbk-conformance --suite owner-handoff`. One caveat: `setup.audited` reads `GET /audit`, and the engine doesn't advertise `audit@1` yet. That check stays red until you serve it; the entry is already in `access.json`.
- Check by hand what the suite can't: a commitment older than 30 minutes is refused like a wrong secret, an engine that already has an owner ignores a new commitment (re-link after `ptbk disconnect`), and `ptbk connect --setup-link` leaves the tab's secret working (the unit tests cover all three at store level).

Things I wasn't sure about:
- The engine has no strict mode, so the handoff is on unless `PTBK_OWNER_HANDOFF=off`. When strict mode lands, it should default to off there.
- Your terminal line goes through `options.log`. I assumed that reaches the operator's terminal on a foreground engine.
- I persisted the slot in `access.json` so it survives a restart and `ptbk connect` with the engine stopped. If you'd rather keep it in memory only, drop the `connect.ts` part.
- Every first owner passkey now gets a `passkey.register` audit entry, not only handoff ones. Before this, setup wasn't in the chain at all.
