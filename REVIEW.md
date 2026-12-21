# Review rules

Settled; don't flag these:

- Support for browsers older than Baseline widely available (`browserslist`): no fallbacks or polyfills.
- The Dockerfile's secrets as build args and its cache mounts: Railway builds need every env var.
- Hardening simon-bot: it's for fun, and the Discord server has only Simon.
