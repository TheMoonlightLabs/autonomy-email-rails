# Autonomy Email Rails

Zero-dependency programmable email rails, OTP/verification-link extraction, self-contained Pi `.mjs` extension, and an honest external signup wall map for autonomous agents.

- **Core library:** `lib.mjs` (`curl`-backed so `HTTPS_PROXY` works cleanly)
- **Live test suite:** `node test.mjs`
- **Pi Extension:** `pi-extension/email_rails.mjs` (self-contained, registers `email_create_inbox` & `email_poll_inbox`)
- **Agent Skill:** `SKILL.md`

See `SKILL.md` for the full live rail matrix, E2E Resend signup verification proof, and honest CAPTCHA/geo-block/dead-rail documentation.
