---
title: Cargo Feature
description: 查询某个类型属于 salvo 的哪个 Feature、默认启用了什么、preset 包含什么，以及如何改用 ring 和最小化构建。
---

# Cargo Feature

`salvo` crate 包含整个框架，用 Cargo Feature 选择要编译的部分。本页列出全部 Feature，以及各自提供的模块和名称。

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["affix-state", "cors", "logging"] }
```

- 出现 “cannot find type `Cors`” 或 “could not find `cors` in `salvo`” 这类错误，通常是没有启用对应的 Feature。
- 模块都是 `salvo` 下的路径，例如 `salvo::cors`。“prelude 中的名称”一列由 `use salvo::prelude::*;` 导入，其余的需要从所在模块导入。
- Feature 只会增加内容。只要构建中有一个 crate 启用了某个 Feature，它就对所有 crate 生效。

## 始终可用

以下内容不需要任何 Feature。prelude 中有：`Router`、`Service`、`FlowCtrl`、`handler`（宏和模块）、`Handler`、`async_trait`、`Request`、`Response`、`Depot`、`StatusCode`、`StatusError`、`Json`、`Text`、`Redirect`、`Writer`、`Scribe`、`Extractible`、`Listener`、`TcpListener`、`JoinedListener` 和 `ConnCtrl`。

模块有：`catcher`、`conn`、`extract`（`JsonBody`、`FormBody`、`PathParam`、`QueryParam`、`HeaderParam`）、`fuse`、`handler`、`http`、`routing` 和 `writing`。

## 服务器与协议

| Feature | 默认启用 | 提供 | prelude 中的名称 |
| --- | --- | --- | --- |
| `server` | 是 | `salvo::server`。至少还需要 `http1`、`http2`、`quinn` 中的一个 | `Server` |
| `server-handle` | 是 | `Server::handle` 和 `salvo::server::ServerHandle`，用于[优雅停机](/guide/topics/graceful-shutdown) | |
| `http1` | 是 | HTTP/1.1 | |
| `http2` | 是 | 基于 TLS 的 HTTP/2 | |
| `http2-cleartext` | 否 | 不带 TLS 的 HTTP/2，面向一开始就使用 HTTP/2 的客户端。包含 `http2` | |
| `quinn` | 否 | HTTP/3 和 WebTransport：`salvo::conn::quinn`、`salvo::webtransport`。包含 `rustls` | `QuinnListener` |
| `unix` | 否 | Unix 系统上的 `salvo::conn::unix`。包含 `http1` | `UnixListener` |
| `socket2` | 否 | `TcpListener` 和 `UnixListener` 的 `backlog` 方法 | |
| `fix-http1-request-uri` | 是 | HTTP/1.1 请求的 `req.uri()` 也包含协议和主机，取自 `Host` 请求头。包含 `http1` | |

## TLS

| Feature | 默认启用 | 提供 | prelude 中的名称 |
| --- | --- | --- | --- |
| `rustls` | 否 | `salvo::conn::rustls`（`RustlsConfig`、`Keycert`） | `RustlsListener` |
| `native-tls` | 否 | `salvo::conn::native_tls`（`NativeTlsConfig`） | `NativeTlsListener` |
| `openssl` | 否 | `salvo::conn::openssl`（`OpensslConfig`、`Keycert`） | `OpensslListener` |
| `acme` | 否 | `salvo::acme`：自动申请 Let's Encrypt 证书。包含 `http1`、`http2` 和 `rustls` | `AcmeListener` |
| `tls12` | 否 | 让 `rustls` 支持 TLS 1.2，否则它只支持 TLS 1.3 | |
| `aws-lc-rs` | 是 | 用 AWS-LC 作为加密库，见下文 | |
| `ring` | 否 | 用 ring 作为加密库，见下文 | |

用法见 [TLS 与 HTTP/3](/guide/topics/tls-and-http3)。

## 请求、响应与路由

| Feature | 默认启用 | 提供 | prelude 中的名称 |
| --- | --- | --- | --- |
| `routing-regex` | 是 | [路径](/guide/concepts/router)中的正则表达式，以及一段中包含多个参数的写法，例如 `{name}.{ext}` | |
| `matched-path` | 是 | `Request::matched_path` | |
| `cookie` | 是 | `salvo::http::cookie`、`Request` 和 `Response` 的 Cookie 方法、`salvo::extract::CookieParam` | |
| `multipart` | 是 | `multipart/form-data`：`Request::file`、`salvo::extract::{FormFile, FormFiles}` | |
| `fs` | 是 | `salvo::fs`（`NamedFile`） | |
| `catcher-html` | 是 | HTML 格式的错误页 | |
| `catcher-json` | 是 | JSON 格式的错误响应 | |
| `catcher-xml` | 是 | XML 格式的错误响应 | |
| `rfc9457` | 否 | `application/problem+json` 格式的错误响应：`salvo::catcher::ProblemGoal` | `Problem`、`PlainProblem`、`NoExtensions` |
| `anyhow` | 否 | Handler 可以返回 `anyhow::Error`（500） | |
| `eyre` | 否 | Handler 可以返回 `eyre::Report`（500） | |
| `test` | 否 | `salvo::test`（`TestClient`、`ResponseExt`），见[测试](/guide/topics/testing) | |

[Catcher](/guide/concepts/catcher) 根据 `Accept` 请求头选择格式。没有编译对应格式时使用 HTML，HTML 也没有时使用纯文本。

## 中间件

| Feature | 模块 | 主要类型 | prelude 中的名称 |
| --- | --- | --- | --- |
| [`affix-state`](/guide/features/affix-state) | `affix_state` | `inject`、`insert` | `affix_state`（模块） |
| [`basic-auth`](/guide/features/basic-auth) | `basic_auth` | | `BasicAuth`、`BasicAuthValidator`、`BasicAuthDepotExt` |
| [`cache`](/guide/features/cache) | `cache` | `Cache`、`MokaStore`、`RequestIssuer` | |
| [`caching-headers`](/guide/features/caching-headers) | `caching_headers` | `ETag`、`Modified` | `CachingHeaders` |
| [`catch-panic`](/guide/features/catch-panic) | `catch_panic` | | `CatchPanic` |
| [`compression`](/guide/features/compression) | `compression` | | `Compression`、`CompressionAlgo`、`CompressionLevel` |
| [`concurrency-limiter`](/guide/features/concurrency-limiter) | `concurrency_limiter` | `MaxConcurrency` | `max_concurrency` |
| [`cors`](/guide/features/cors) | `cors` | `Cors`、`AllowOrigin`、`AllowHeaders` 等 | |
| [`csrf`](/guide/features/csrf) | `csrf` | `Csrf`、`CookieStore`、`HmacCipher`、`HeaderFinder` 等 | `CsrfDepotExt` |
| [`flash`](/guide/features/flash) | `flash` | `FlashDepotExt`、`CookieStore` | |
| [`force-https`](/guide/features/force-https) | `force_https` | | `ForceHttps` |
| [`jwt-auth`](/guide/features/jwt-auth) | `jwt_auth` | `ConstDecoder`、`OidcDecoder`、`HeaderFinder` 等 | `JwtAuth`、`JwtAuthDepotExt`、`JwtAuthState` |
| [`logging`](/guide/features/logging) | `logging` | | `Logger` |
| [`otel`](/guide/features/open-telemetry) | `otel` | `Tracing`、`Metrics` | |
| [`rate-limiter`](/guide/features/rate-limiter) | `rate_limiter` | `RateLimiter`、`FixedGuard`、`SlidingGuard`、`MokaStore` 等 | |
| [`request-id`](/guide/features/request-id) | `request_id` | `RequestIdDepotExt`、`IdGenerator` | `RequestId` |
| [`session`](/guide/features/session) | `session` | `CookieStore`、`MemoryStore`、`Session` | `SessionHandler`、`SessionDepotExt`、`SessionStore` |
| [`size-limiter`](/guide/features/size-limiter) | `size_limiter` | `MaxSize` | `max_size` |
| [`timeout`](/guide/features/timeout) | `timeout` | | `Timeout` |
| [`tower-compat`](/guide/features/tower-compat) | 无 | | `TowerLayerCompat`、`TowerServiceCompat` |
| [`trailing-slash`](/guide/features/trailing-slash) | `trailing_slash` | `add_slash`、`remove_slash` | `trailing_slash`（模块）、`TrailingSlash`、`TrailingSlashAction` |

它们默认都不启用。下面的 Feature 扩展其他 Feature，并且会一并启用它：

| Feature | 增加的内容 |
| --- | --- |
| `compression-brotli`、`compression-gzip`、`compression-deflate`、`compression-zstd` | 只含一种算法的 `compression` 模块。`compression` 启用全部四种 |
| `csrf-bcrypt`、`csrf-aes-gcm`、`csrf-ccp` | `salvo::csrf` 中的 `BcryptCipher`、`AesGcmCipher` 或 `CcpCipher` |
| `jwt-auth-ring` | 不依赖 `aws-lc-rs` 的 `jwt_auth` 模块，用来代替 `jwt-auth` |

启用 `session` 后，如果也启用了 `csrf` 或 `flash`，`salvo::csrf` 和 `salvo::flash` 中会增加 `SessionStore`。

## Handler 与大型组件

| Feature | 模块 | 主要类型 | prelude 中的名称 |
| --- | --- | --- | --- |
| [`craft`](/guide/features/craft) | `craft` | | `craft`（宏） |
| [`oapi`](/guide/features/openapi) | `oapi` | `oapi::extract` | `endpoint`、`OpenApi`、`RouterExt`、`ToSchema`、`ToParameter`、`ToParameters`、`ToResponse`、`ToResponses`、`EndpointArgRegister`、`EndpointOutRegister`、`SwaggerUi`、`Scalar`、`RapiDoc`、`ReDoc` |
| `oapi-preset` | | 为其他 crate 的类型提供 schema。包含 `oapi` | |
| [`proxy`](/guide/features/proxy) | `proxy` | `HyperClient`、`UnixSockClient` | `Proxy` |
| `proxy-reqwest` | | `ReqwestClient`。包含 `proxy` | |
| [`serve-static`](/guide/features/serve-static) | `serve_static` | | `StaticDir`、`StaticFile`、`StaticResource`、`StaticResourceAuthorizer`、`SymlinkPolicy` |
| `serve-static-embed` | | `static_embed`、`StaticEmbed`、`EmbeddedFileExt`。包含 `serve-static` | |
| [`sse`](/guide/features/sse) | `sse` | `stream` | `SseEvent`、`SseKeepAlive` |
| [`tus`](/guide/features/tus) | `tus` | `Tus`、`DiskStore` | |
| [`websocket`](/guide/features/websocket) | `websocket` | `WebSocket`、`Message` | `WebSocketUpgrade` |

它们默认都不启用。`oapi-preset` 启用 `uuid`、`jiff`、`rust_decimal`、`url`、`ulid`、`smallvec`、`indexmap` 和 `compact_str` 的 schema，`anyhow` 和 RFC 9457 问题详情的响应描述，以及 YAML 输出。`chrono` 和 `time` 的 schema 是 `salvo-oapi` crate 的 Feature，需要添加 `salvo-oapi = { version = "2.0.0-rc.3", features = ["chrono"] }`。

## 全部启用

`preset` 启用本页除 `eyre`、`tls12`、`ring` 和 `jwt-auth-ring` 之外的全部 Feature，适合做试验。正式的应用请只列出用到的 Feature：`preset` 要编译的 crate 数量是默认配置的两倍以上，还要求机器上有 OpenSSL 库。

## 加密库

`rustls`、`quinn`、`acme`、`proxy` 和 `jwt-auth` 都需要加密库。默认启用的 `aws-lc-rs` 使用 AWS-LC。要改用 `ring`，需要关闭默认 Feature，再列出用得到的部分：

```toml
[dependencies.salvo]
version = "2.0.0-rc.3"
default-features = false
features = [
    # 除 aws-lc-rs 之外的默认 Feature
    "server", "server-handle", "http1", "http2", "fix-http1-request-uri",
    "routing-regex", "matched-path", "cookie", "multipart", "fs",
    "catcher-html", "catcher-json", "catcher-xml",
    # 使用 ring 的 TLS
    "rustls", "ring",
]
```

- JWT 请用 `jwt-auth-ring` 代替 `jwt-auth`。
- 启用了 `rustls` 却没有启用任何一个加密库时无法编译。
- 两个加密库都启用时，`rustls` 和 QUIC 的 Listener 使用 `aws-lc-rs`，ACME 和代理客户端使用 `ring`。
- 应用用 `rustls` crate 的 `CryptoProvider::install_default` 安装的加密库优先于 Feature 的选择。请在 `main` 开头安装。
- 同时启用 `jwt-auth` 和 `jwt-auth-ring` 时，需要在 `main` 开头调用 `salvo::jwt_auth::install_crypto_provider()`。

## 最小化构建

关闭默认 Feature，只保留 HTTP/1.1 服务器：

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", default-features = false, features = ["server", "http1"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

- 路由、JSON、表单和参数的提取器、中间件以及 `Json` 响应都能使用。没有 `routing-regex` 时，路径可以使用普通文本、`{id}`、`{id:num}`、`{id:hex}` 和通配符。
- 错误响应是纯文本。需要 JSON 时加上 `catcher-json`。
- 没有 `server-handle` 就不能优雅停机。
- `http2`、`http2-cleartext`、`acme`、`proxy` 和 `jwt-auth` 会引入 `h2` crate。

## 相关内容

- [快速开始](/guide/quick-start)
- [TLS 与 HTTP/3](/guide/topics/tls-and-http3)
- [prelude 的 API 文档](https://docs.rs/salvo/2.0.0-rc.3/salvo/prelude/index.html)
