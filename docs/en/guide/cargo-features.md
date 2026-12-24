---
title: Cargo features
description: Look up which salvo feature provides a type, what is on by default, what preset contains, how to use ring, and how to build a minimal server.
---

# Cargo features

The `salvo` crate contains the whole framework, and Cargo features select the parts to compile. This page lists every feature with the module and the names it makes available.

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["affix-state", "cors", "logging"] }
```

- The error "cannot find type `Cors`" or "could not find `cors` in `salvo`" usually means that a feature is missing.
- Modules are paths below `salvo`, for example `salvo::cors`. Names in the column "In the prelude" are imported by `use salvo::prelude::*;`. Everything else has to be imported from its module.
- Features only add things. If any crate in the build enables a feature, it is on for all of them.

## Always available

These need no feature. In the prelude: `Router`, `Service`, `FlowCtrl`, `handler` (macro and module), `Handler`, `async_trait`, `Request`, `Response`, `Depot`, `StatusCode`, `StatusError`, `Json`, `Text`, `Redirect`, `Writer`, `Scribe`, `Extractible`, `Listener`, `TcpListener`, `JoinedListener` and `ConnCtrl`.

Modules: `catcher`, `conn`, `extract` (`JsonBody`, `FormBody`, `PathParam`, `QueryParam`, `HeaderParam`), `fuse`, `handler`, `http`, `routing` and `writing`.

## Server and protocols

| Feature | Default | Provides | In the prelude |
| --- | --- | --- | --- |
| `server` | yes | `salvo::server`. Needs at least one of `http1`, `http2` and `quinn` | `Server` |
| `server-handle` | yes | `Server::handle` and `salvo::server::ServerHandle` for [graceful shutdown](/guide/topics/graceful-shutdown) | |
| `http1` | yes | HTTP/1.1 | |
| `http2` | yes | HTTP/2 over TLS | |
| `http2-cleartext` | no | HTTP/2 without TLS, for clients that use it from the start. Includes `http2` | |
| `quinn` | no | HTTP/3 and WebTransport: `salvo::conn::quinn`, `salvo::webtransport`. Includes `rustls` | `QuinnListener` |
| `unix` | no | `salvo::conn::unix` on Unix systems. Includes `http1` | `UnixListener` |
| `socket2` | no | `backlog` on `TcpListener` and `UnixListener` | |
| `fix-http1-request-uri` | yes | `req.uri()` contains scheme and host for HTTP/1.1 too, taken from the `Host` header. Includes `http1` | |

## TLS

| Feature | Default | Provides | In the prelude |
| --- | --- | --- | --- |
| `rustls` | no | `salvo::conn::rustls` (`RustlsConfig`, `Keycert`) | `RustlsListener` |
| `native-tls` | no | `salvo::conn::native_tls` (`NativeTlsConfig`) | `NativeTlsListener` |
| `openssl` | no | `salvo::conn::openssl` (`OpensslConfig`, `Keycert`) | `OpensslListener` |
| `acme` | no | `salvo::acme`: certificates from Let's Encrypt. Includes `http1`, `http2` and `rustls` | `AcmeListener` |
| `tls12` | no | TLS 1.2 for `rustls`, which otherwise speaks only TLS 1.3 | |
| `aws-lc-rs` | yes | AWS-LC as the cryptography provider, see below | |
| `ring` | no | ring as the cryptography provider, see below | |

Usage: [TLS and HTTP/3](/guide/topics/tls-and-http3).

## Requests, responses and routing

| Feature | Default | Provides | In the prelude |
| --- | --- | --- | --- |
| `routing-regex` | yes | Regular expressions and several parameters in one segment of a [path](/guide/concepts/router), such as `{name}.{ext}` | |
| `matched-path` | yes | `Request::matched_path` | |
| `cookie` | yes | `salvo::http::cookie`, cookie methods of `Request` and `Response`, `salvo::extract::CookieParam` | |
| `multipart` | yes | `multipart/form-data`: `Request::file`, `salvo::extract::{FormFile, FormFiles}` | |
| `fs` | yes | `salvo::fs` (`NamedFile`) | |
| `catcher-html` | yes | Error pages in HTML | |
| `catcher-json` | yes | Error bodies in JSON | |
| `catcher-xml` | yes | Error bodies in XML | |
| `rfc9457` | no | Error bodies as `application/problem+json`: `salvo::catcher::ProblemGoal` | `Problem`, `PlainProblem`, `NoExtensions` |
| `anyhow` | no | Handlers can return `anyhow::Error` (500) | |
| `eyre` | no | Handlers can return `eyre::Report` (500) | |
| `test` | no | `salvo::test` (`TestClient`, `ResponseExt`), see [Testing](/guide/topics/testing) | |

The [Catcher](/guide/concepts/catcher) selects the format from the `Accept` header. If the format is not compiled in, it uses HTML, and plain text if there is no HTML either.

## Middleware

| Feature | Module | Main types | In the prelude |
| --- | --- | --- | --- |
| [`affix-state`](/guide/features/affix-state) | `affix_state` | `inject`, `insert` | `affix_state` (module) |
| [`basic-auth`](/guide/features/basic-auth) | `basic_auth` | | `BasicAuth`, `BasicAuthValidator`, `BasicAuthDepotExt` |
| [`cache`](/guide/features/cache) | `cache` | `Cache`, `MokaStore`, `RequestIssuer` | |
| [`caching-headers`](/guide/features/caching-headers) | `caching_headers` | `ETag`, `Modified` | `CachingHeaders` |
| [`catch-panic`](/guide/features/catch-panic) | `catch_panic` | | `CatchPanic` |
| [`compression`](/guide/features/compression) | `compression` | | `Compression`, `CompressionAlgo`, `CompressionLevel` |
| [`concurrency-limiter`](/guide/features/concurrency-limiter) | `concurrency_limiter` | `MaxConcurrency` | `max_concurrency` |
| [`cors`](/guide/features/cors) | `cors` | `Cors`, `AllowOrigin`, `AllowHeaders`, … | |
| [`csrf`](/guide/features/csrf) | `csrf` | `Csrf`, `CookieStore`, `HmacCipher`, `HeaderFinder`, … | `CsrfDepotExt` |
| [`flash`](/guide/features/flash) | `flash` | `FlashDepotExt`, `CookieStore` | |
| [`force-https`](/guide/features/force-https) | `force_https` | | `ForceHttps` |
| [`jwt-auth`](/guide/features/jwt-auth) | `jwt_auth` | `ConstDecoder`, `OidcDecoder`, `HeaderFinder`, … | `JwtAuth`, `JwtAuthDepotExt`, `JwtAuthState` |
| [`logging`](/guide/features/logging) | `logging` | | `Logger` |
| [`otel`](/guide/features/open-telemetry) | `otel` | `Tracing`, `Metrics` | |
| [`rate-limiter`](/guide/features/rate-limiter) | `rate_limiter` | `RateLimiter`, `FixedGuard`, `SlidingGuard`, `MokaStore`, … | |
| [`request-id`](/guide/features/request-id) | `request_id` | `RequestIdDepotExt`, `IdGenerator` | `RequestId` |
| [`session`](/guide/features/session) | `session` | `CookieStore`, `MemoryStore`, `Session` | `SessionHandler`, `SessionDepotExt`, `SessionStore` |
| [`size-limiter`](/guide/features/size-limiter) | `size_limiter` | `MaxSize` | `max_size` |
| [`timeout`](/guide/features/timeout) | `timeout` | | `Timeout` |
| [`tower-compat`](/guide/features/tower-compat) | none | | `TowerLayerCompat`, `TowerServiceCompat` |
| [`trailing-slash`](/guide/features/trailing-slash) | `trailing_slash` | `add_slash`, `remove_slash` | `trailing_slash` (module), `TrailingSlash`, `TrailingSlashAction` |

None of them is on by default. These features extend another one and include it:

| Feature | Adds |
| --- | --- |
| `compression-brotli`, `compression-gzip`, `compression-deflate`, `compression-zstd` | The `compression` module with one algorithm. `compression` enables all four |
| `csrf-bcrypt`, `csrf-aes-gcm`, `csrf-ccp` | `BcryptCipher`, `AesGcmCipher` or `CcpCipher` in `salvo::csrf` |
| `jwt-auth-ring` | The `jwt_auth` module without `aws-lc-rs`. Use it instead of `jwt-auth` |

With `session`, `salvo::csrf` and `salvo::flash` also have a `SessionStore` if their feature is on.

## Handlers and larger building blocks

| Feature | Module | Main types | In the prelude |
| --- | --- | --- | --- |
| [`craft`](/guide/features/craft) | `craft` | | `craft` (macro) |
| [`oapi`](/guide/features/openapi) | `oapi` | `oapi::extract` | `endpoint`, `OpenApi`, `RouterExt`, `ToSchema`, `ToParameter`, `ToParameters`, `ToResponse`, `ToResponses`, `EndpointArgRegister`, `EndpointOutRegister`, `SwaggerUi`, `Scalar`, `RapiDoc`, `ReDoc` |
| `oapi-preset` | | Schemas for types of other crates. Includes `oapi` | |
| [`proxy`](/guide/features/proxy) | `proxy` | `HyperClient`, `UnixSockClient` | `Proxy` |
| `proxy-reqwest` | | `ReqwestClient`. Includes `proxy` | |
| [`serve-static`](/guide/features/serve-static) | `serve_static` | | `StaticDir`, `StaticFile`, `StaticResource`, `StaticResourceAuthorizer`, `SymlinkPolicy` |
| `serve-static-embed` | | `static_embed`, `StaticEmbed`, `EmbeddedFileExt`. Includes `serve-static` | |
| [`sse`](/guide/features/sse) | `sse` | `stream` | `SseEvent`, `SseKeepAlive` |
| [`tus`](/guide/features/tus) | `tus` | `Tus`, `DiskStore` | |
| [`websocket`](/guide/features/websocket) | `websocket` | `WebSocket`, `Message` | `WebSocketUpgrade` |

None of them is on by default. `oapi-preset` enables schemas for `uuid`, `jiff`, `rust_decimal`, `url`, `ulid`, `smallvec`, `indexmap` and `compact_str`, responses for `anyhow` and RFC 9457 problems, and YAML output. Schemas for `chrono` and `time` are features of the `salvo-oapi` crate: add `salvo-oapi = { version = "2.0.0-rc.3", features = ["chrono"] }`.

## Everything at once

`preset` turns on every feature on this page except `eyre`, `tls12`, `ring` and `jwt-auth-ring`. It is convenient for experiments. For an application, list what you use: `preset` compiles more than twice as many crates as the default and needs the OpenSSL library on the machine.

## Cryptography provider

`rustls`, `quinn`, `acme`, `proxy` and `jwt-auth` need a cryptography library. The default feature `aws-lc-rs` selects AWS-LC. To use `ring` instead, turn off the default features and list those you need:

```toml
[dependencies.salvo]
version = "2.0.0-rc.3"
default-features = false
features = [
    # Default features without aws-lc-rs
    "server", "server-handle", "http1", "http2", "fix-http1-request-uri",
    "routing-regex", "matched-path", "cookie", "multipart", "fs",
    "catcher-html", "catcher-json", "catcher-xml",
    # TLS with ring
    "rustls", "ring",
]
```

- For JWT, use `jwt-auth-ring` instead of `jwt-auth`.
- `rustls` without either provider does not compile.
- If both providers are enabled, `rustls` and QUIC listeners use `aws-lc-rs`, while ACME and the proxy client use `ring`.
- A provider that the application installs with `CryptoProvider::install_default` of the `rustls` crate takes precedence over the features. Install it at the start of `main`.
- If `jwt-auth` and `jwt-auth-ring` are both on, call `salvo::jwt_auth::install_crypto_provider()` at the start of `main`.

## Minimal build

Turn off the default features and keep a server with HTTP/1.1:

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", default-features = false, features = ["server", "http1"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

- Routing, extractors for JSON, forms and parameters, middleware and `Json` responses work. Without `routing-regex` a path can contain plain text, `{id}`, `{id:num}`, `{id:hex}` and wildcards.
- Errors have a plain text body. Add `catcher-json` for JSON.
- Without `server-handle` there is no graceful shutdown.
- `http2`, `http2-cleartext`, `acme`, `proxy` and `jwt-auth` bring in the `h2` crate.

## Related

- [Quick start](/guide/quick-start)
- [TLS and HTTP/3](/guide/topics/tls-and-http3)
- [Prelude in the API documentation](https://docs.rs/salvo/2.0.0-rc.3/salvo/prelude/index.html)
