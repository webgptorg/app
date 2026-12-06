# U-32. One Home action per Wallet request or chat question

- **Lane:** U · **Module:** `apps/engine-ui`, `packages/engine-api` (additive responses) · **Milestone:** M5
- **Depends on:** U-08
- **Status:** in progress (feat/u-32-wallet-attention-context)

A waiting task is context for the action that releases it. Home surfaces each unseen Wallet request or chat question once, with its linked tasks, and keeps independent task actions. Use engine-provided IDs, never titles or domains, to associate them.

- Wallet and chat links target the specific request and message. A visit must not submit or resolve a request.
- Legacy engines can omit the typed links. Permissions still gate Wallet, chat and task details.
- Cover a shared Wallet request, separate requests for one domain, an independent question and task, and a seen request.
