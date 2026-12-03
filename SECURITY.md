# Security

Saffron holds keys and signs Bitcoin transactions, so a vulnerability can cost someone their coins.

## Report a vulnerability

Report it in private: on this repository's **Security** tab, choose **Report a vulnerability**.
Don't open a public issue or pull request for it.

Say what you found, how to reproduce it, the commit or version you tested, and what an attacker gains.

## Scope

Everything in this repository: the extension, the portal, the relay, the collections API, saffron.money (`apps/site`), the packages they are built from and the node/test infrastructure under `infra/`.
Test on regtest, or with wallets of your own.

## Threat model and known limitations

[docs/architecture.md](docs/architecture.md) documents the security model and known, accepted trade-offs in **7. Chain data** (**Collections and floor values**), **10. Portal and relay** (**Untrusted by design**), and **12. Security**, including HTML inscription previews, Chrome's HTTP cache for public inscription content, and unthrottled relay/API endpoints.
Check those sections before reporting a documented trade-off unless you have a stronger attack path.

## Supported versions and disclosure

Security fixes land on `main` and ship in the latest release.
Give us time to investigate, patch and coordinate disclosure before publishing details.
