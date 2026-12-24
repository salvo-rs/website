---
title: Third-party middleware
description: Community crates that add middleware to Salvo, which Salvo version each of them needs, and how to check a crate before you add it.
---

# Third-party middleware

These crates are developed outside the Salvo repository. Check that a crate supports Salvo 2.0 before you add it: a middleware built for another major version does not implement the `Handler` trait of your `salvo` and does not compile.

## Crates

The table shows the newest release on crates.io in December 2026.

| Crate | Purpose | Works with 2.0.0-rc.3 |
| --- | --- | --- |
| [socketioxide](https://github.com/Totodore/socketioxide) | Socket.IO server | Yes, 0.19.2 as a [Tower service](/guide/features/tower-compat) |
| [protect-salvo](https://github.com/DDtKey/protect-endpoints) | Permission checks with a macro on the handler | No, 0.2.0 requires `salvo` 0.75 |
| [salvo-casbin](https://github.com/apache/casbin-rust-salvo-casbin) | Access control with Casbin policies | No, 0.73.3 requires `>=0.73`, which does not match a release candidate |
| [salvo-captcha](https://crates.io/crates/salvo-captcha) | CAPTCHA | No, 0.4.1 requires `salvo_core` 0.79 or older |

Socketioxide does not depend on Salvo. Create its service with `SocketIo::new_svc()` and mount it under `socket.io/{**rest}` as described in [Services that accept any body type](/guide/features/tower-compat#services-that-accept-any-body-type). Long polling and WebSocket both work.

For permission checks, a small [middleware](/guide/concepts/middleware) of your own after [JWT authentication](/guide/features/jwt-auth) or [Basic authentication](/guide/features/basic-auth) is often enough.

## Check a crate

Look at the requirement on `salvo` or `salvo_core` in the dependency list on crates.io. It has to name version 2. After adding the crate, make sure that only one Salvo version is in the build:

```bash
cargo tree -i salvo_core
```

If the command reports that the specification is ambiguous and lists two versions, the crate needs a different Salvo. Do not work around this with a dependency override; the APIs differ.

- Requirements such as `>=0.73` say nothing about 2.0: Cargo accepts any later final release, whether the crate compiles with it or not.
- Cargo selects a release candidate only if the requirement itself names one, for example `2.0.0-rc.3`.
- Crates that offer a Tower `Layer` or `Service` do not depend on a Salvo version. Use them through [Tower compatibility](/guide/features/tower-compat).

## Related

- [Ecosystem](/guide/ecosystem)
- [Tower compatibility](/guide/features/tower-compat)
- [ECOSYSTEM.md](https://github.com/salvo-rs/salvo/blob/v2.0.0-rc.3/ECOSYSTEM.md): the list to add your own crate to
