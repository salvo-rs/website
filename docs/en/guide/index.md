---
title: Introduction
description: What Salvo is, what an application looks like, which parts are included, and which version and Rust release this documentation covers.
---

# Introduction

Salvo is a web framework for Rust. It serves HTTP/1.1, HTTP/2 and HTTP/3, and includes routing, request parsing, middleware and OpenAPI support, built on Tokio and hyper. Applications are ordinary async functions connected by a tree of routers.

This documentation covers **Salvo 2.0.0-rc.3**, a release candidate that needs Rust 1.95 or later. Pin the version in `Cargo.toml`, because Cargo does not select a release candidate on its own.

## A small application

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["logging"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing-subscriber = "0.3"
```

```rust
use salvo::extract::PathParam;
use salvo::prelude::*;
use serde::Serialize;

#[derive(Serialize)]
struct User {
    id: u64,
    name: String,
}

#[handler]
async fn show_user(id: PathParam<u64>) -> Result<Json<User>, StatusError> {
    match id.into_inner() {
        1 => Ok(Json(User {
            id: 1,
            name: "Ann".to_owned(),
        })),
        _ => Err(StatusError::not_found().brief("no such user")),
    }
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().init();

    let router = Router::with_path("users/{id:num}").get(show_user);
    let service = Service::new(router).hoop(Logger::new());

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

```bash
curl http://127.0.0.1:8698/users/1
# {"id":1,"name":"Ann"}
```

`show_user` is a handler. Its argument comes from the path, and its return value becomes the response. `Logger` is middleware, which is also a handler.

## What is included

| Area | Pages |
| --- | --- |
| Basics | [Router](/guide/concepts/router), [Handler](/guide/concepts/handler), [Middleware](/guide/concepts/middleware), [Request](/guide/concepts/request), [Response](/guide/concepts/response), [Server and listeners](/guide/concepts/server) |
| Input and output | [Extractors](/guide/concepts/extractors), [Writer](/guide/concepts/writer), [Error handling](/guide/topics/handle-error), [File upload](/guide/topics/upload-file), [Static files](/guide/features/serve-static) |
| API description | [OpenAPI](/guide/features/openapi) with Swagger UI, Scalar, RapiDoc and ReDoc |
| Security | [JWT](/guide/features/jwt-auth), [Basic auth](/guide/features/basic-auth), [Sessions](/guide/features/session), [CSRF](/guide/features/csrf), [CORS](/guide/features/cors), [Rate limiter](/guide/features/rate-limiter) |
| Real time | [WebSocket](/guide/features/websocket), [Server-sent events](/guide/features/sse), [WebTransport](/guide/features/webtransport) |
| Transport | [TLS, HTTP/3 and ACME certificates](/guide/topics/tls-and-http3), [Compression](/guide/features/compression), [Cache](/guide/features/cache), [Proxy](/guide/features/proxy) |
| Operation | [Logging](/guide/features/logging), [OpenTelemetry](/guide/features/open-telemetry), [Graceful shutdown](/guide/topics/graceful-shutdown), [Testing](/guide/topics/testing), [Deployment](/guide/topics/deployment) |

Most of these are Cargo features that are off by default. [Cargo features](/guide/cargo-features) lists which feature provides which type.

## When Salvo fits

- JSON APIs, server-rendered sites, file servers, proxies and real-time applications on Tokio.
- Services that handle TLS, certificates or HTTP/3 themselves, without a proxy in front.
- Projects that want routing, documentation, authentication and limits from one crate with one version.

Salvo does not include a database layer or a template engine. It works with the crates you choose, see [Databases](/guide/topics/working-with-database) and [Templates](/guide/topics/use-template-engine). [Tower](/guide/features/tower-compat) services and layers can be used as well. Salvo needs the Tokio runtime.

## Where to go next

- [Quick start](/guide/quick-start): create a project and build a small API
- [Cheat sheet](/guide/cheatsheet): the most common code on one page
- [Use Salvo with AI](/guide/ai): point a coding agent at this documentation
- [Ecosystem](/guide/ecosystem): related crates and tools
