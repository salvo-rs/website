---
title: Cheat sheet
description: The whole Salvo 2.0 API surface on one page, with compiled snippets. Read this first, then open a page for details.
---

# Cheat sheet

Everything most applications need, in one place. The snippets assume `use salvo::prelude::*;`. If you are an AI agent, this page is usually enough to write correct code; follow the links for options and edge cases.

## Set up

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["oapi", "affix-state", "cors", "logging", "test"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing-subscriber = "0.3"
```

- Salvo 2.0.0-rc.3 needs Rust 1.95 or later. Name the version explicitly: `cargo add salvo` without one installs a different release.
- Routing, JSON, forms, multipart, cookies, HTTP/1 and HTTP/2 are in the default features. Every middleware is a separate feature, listed in [Cargo features](/guide/cargo-features).
- API reference: [docs.rs/salvo/2.0.0-rc.3](https://docs.rs/salvo/2.0.0-rc.3/salvo/).

## Minimal server

```rust
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello World"
}

#[tokio::main]
async fn main() {
    let router = Router::new().get(hello);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

## Routing

```rust
let router = Router::new()
    .hoop(Logger::new())
    .push(
        Router::with_path("users")
            .get(list_users)
            .post(create_user)
            .push(
                Router::with_path("{id}")
                    .get(show_user)
                    .hoop(require_login)
                    .delete(delete_user),
            ),
    )
    .push(Router::with_path("files/{**path}").get(show_file));
```

| Path | Matches | Read with |
| --- | --- | --- |
| `users/{id}` | one segment | `req.param::<u64>("id")` |
| `users/{id:num}` | digits only | `req.param::<u64>("id")` |
| `{id\|[a-z]+}` | a regular expression | `req.param::<String>("id")` |
| `{name}.{ext}` | several parameters in one segment | one `param` call each |
| `files/{*path}` or `{**path}` | the rest of the path, also empty | `req.param::<String>("path")` |
| `files/{*+path}` | the rest of the path, not empty | `req.param::<String>("path")` |
| `files/{*?path}` | nothing or one more segment | `req.param::<String>("path")` |

- `hoop` adds middleware to a router and everything below it, wherever it stands in the chain. In the example `require_login` also protects `GET /users/{id}`. To protect only some methods, put them in a sibling router with the same path.
- `goal` handles any method. `get`, `post`, `put`, `patch`, `delete`, `head`, `options` and `query` add a method filter.
- More: [Router](/guide/concepts/router).

## Handlers

A handler takes any of these parameters, in any order, and leaves out the ones it does not need:

```rust
#[handler]
async fn full(req: &mut Request, depot: &mut Depot, res: &mut Response, ctrl: &mut FlowCtrl) {
    res.render(Text::Plain("done"));
}
```

It returns nothing or any type that implements `Writer`: `&'static str`, `String`, `Text`, `Json<T>`, `Redirect`, `StatusCode`, `StatusError`, `Option<T>`, or `Result<T, E>` where both sides implement `Writer`. More: [Handler](/guide/concepts/handler).

## Reading a request

```rust
let id = req.param::<u64>("id"); // path
let page = req.query::<u32>("page"); // query string
let agent = req.header::<String>("user-agent"); // header
let theme = req.cookie("theme").map(|cookie| cookie.value().to_owned());
let name = req.form::<String>("name").await; // form field
let user = req.parse_json::<CreateUser>().await?; // JSON body
```

The short forms return `Option`. `try_param`, `try_query` and the other `try_` variants return the parse error. JSON and other bodies are limited to 64 KB by default; see [Request](/guide/concepts/request).

## Typed extraction

`Extractible` collects fields from several sources into one struct, which then works as a handler parameter:

```rust
use serde::Deserialize;

#[derive(Deserialize, Extractible, Debug)]
#[salvo(extract(default_source(from = "body")))]
struct UpdateUser {
    #[salvo(extract(source(from = "param")))]
    id: u64,
    name: String,
    email: Option<String>,
}

#[handler]
async fn update_user(user: UpdateUser) -> String {
    format!("{} is now {}", user.id, user.name)
}
```

A request that cannot be parsed is answered with `400 Bad Request` before the handler runs. More: [Extractors](/guide/concepts/extractors).

## Writing a response

```rust
use salvo::http::header::{CACHE_CONTROL, HeaderValue};

res.status_code(StatusCode::CREATED);
res.headers_mut()
    .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
res.render(Json(User { id: 1, name: "Ada".into() }));
```

Other bodies: `Text::Html("<h1>Hi</h1>")`, `Redirect::found("/login")`, `res.stream(stream)`, `res.send_file(path, req.headers()).await`. More: [Response](/guide/concepts/response).

## Errors

Return a `Result`. Implement `Writer` once for the application error and use `?` everywhere:

```rust
use salvo::prelude::*;

#[derive(Debug)]
enum AppError {
    NotFound,
    Internal(String),
}

impl Writer for AppError {
    async fn write(self, _req: &mut Request, _depot: &mut Depot, res: &mut Response) {
        let error = match self {
            Self::NotFound => StatusError::not_found().brief("No such user"),
            Self::Internal(reason) => {
                eprintln!("{reason}");
                StatusError::internal_server_error()
            }
        };
        res.render(error);
    }
}

#[handler]
async fn show(req: &mut Request) -> Result<String, AppError> {
    let id = req.param::<u64>("id").ok_or(AppError::NotFound)?;
    Ok(format!("user {id}"))
}
```

The `anyhow` and `eyre` features let handlers return `anyhow::Result` and `eyre::Result`; the client then gets a plain 500. A `ParseError` answers 400 or 413 when it is returned as it is, but becomes a 500 when `?` turns it into `salvo::Error`, so map it to your own error type. More: [Error handling](/guide/topics/handle-error).

## Middleware

Middleware is a handler attached with `hoop`. Work done before `call_next` runs on the way in, work after it on the way out:

```rust
use std::time::Instant;

use salvo::prelude::*;

#[handler]
async fn timing(req: &mut Request, depot: &mut Depot, res: &mut Response, ctrl: &mut FlowCtrl) {
    let start = Instant::now();
    ctrl.call_next(req, depot, res).await;
    println!("{} took {:?}", req.uri().path(), start.elapsed());
}

#[handler]
async fn require_login(req: &mut Request, depot: &mut Depot, res: &mut Response) {
    match req.header::<String>("authorization") {
        Some(token) => {
            depot.insert("token", token);
        }
        None => {
            res.render(StatusError::unauthorized());
        }
    }
}
```

- A handler that does not call `call_next` still lets the chain continue when it returns.
- The rest of the chain is skipped once the response has a 3xx, 4xx or 5xx status, once a handler sets a 2xx status and returns without `call_next`, or after `ctrl.skip_rest()`.
- More: [Middleware](/guide/concepts/middleware).

## State

| Task | Code |
| --- | --- |
| Share a pool or configuration | `router.hoop(affix_state::inject(pool))` |
| Read it in a handler | `depot.get_typed::<PgPool>()` returns `Result<&PgPool, _>` |
| Pass a value to later handlers by type | `depot.insert_typed(user)` |
| Pass a value by name | `depot.insert("user", user)`, then `depot.get::<User>("user")` |

More: [Depot](/guide/concepts/depot), [Shared state](/guide/features/affix-state).

## OpenAPI

Replace `#[handler]` with `#[endpoint]` and use the typed extractors; the document follows from the signature:

```rust
use salvo::oapi::extract::{JsonBody, PathParam, QueryParam};
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, ToSchema)]
struct Article {
    id: u64,
    title: String,
}

/// Show one article.
#[endpoint(tags("articles"), status_codes(200, 404))]
async fn show_article(
    id: PathParam<u64>,
    lang: QueryParam<String, false>, // false: optional
) -> Result<Json<Article>, StatusError> {
    if *id != 1 {
        return Err(StatusError::not_found());
    }
    let lang = lang.into_inner().unwrap_or_else(|| "en".into());
    Ok(Json(Article { id: *id, title: format!("Hello ({lang})") }))
}

/// Create an article.
#[endpoint(tags("articles"), status_codes(201, 400))]
async fn create_article(article: JsonBody<Article>, res: &mut Response) -> Json<Article> {
    res.status_code(StatusCode::CREATED);
    Json(article.into_inner())
}

fn routes() -> Router {
    let api = Router::with_path("articles")
        .post(create_article)
        .push(Router::with_path("{id}").get(show_article));
    let doc = OpenApi::new("Blog API", "1.0.0").merge_router(&api);
    Router::new()
        .push(api)
        .push(doc.into_router("/api-doc/openapi.json"))
        .push(SwaggerUi::new("/api-doc/openapi.json").into_router("/swagger-ui"))
}
```

More: [OpenAPI](/guide/features/openapi), [Schemas](/guide/features/openapi-schema).

## Built-in middleware

| Need | Feature | Entry point |
| --- | --- | --- |
| [Logging](/guide/features/logging) | `logging` | `Logger::new()` |
| [CORS](/guide/features/cors) | `cors` | `salvo::cors::Cors` |
| [JWT](/guide/features/jwt-auth) | `jwt-auth` | `JwtAuth` |
| [Basic auth](/guide/features/basic-auth) | `basic-auth` | `BasicAuth` |
| [Sessions](/guide/features/session) | `session` | `SessionHandler` |
| [CSRF](/guide/features/csrf) | `csrf` | `salvo::csrf` |
| [Rate limits](/guide/features/rate-limiter) | `rate-limiter` | `salvo::rate_limiter::RateLimiter` |
| [Timeouts](/guide/features/timeout) | `timeout` | `Timeout::new(duration)` |
| [Body size](/guide/features/size-limiter) | `size-limiter` | `max_size(bytes)` |
| [Concurrency](/guide/features/concurrency-limiter) | `concurrency-limiter` | `max_concurrency(n)` |
| [Compression](/guide/features/compression) | `compression` | `Compression::new()` |
| [Response cache](/guide/features/cache) | `cache` | `salvo::cache::Cache` |
| [Static files](/guide/features/serve-static) | `serve-static` | `StaticDir::new(["public"])` on `{*path}` |
| [Reverse proxy](/guide/features/proxy) | `proxy` | `Proxy` |
| [Panics](/guide/features/catch-panic) | `catch-panic` | `CatchPanic::new()` |
| [Request IDs](/guide/features/request-id) | `request-id` | `RequestId::new()` |
| [SSE](/guide/features/sse) | `sse` | `salvo::sse::stream(res, events)` |
| [WebSocket](/guide/features/websocket) | `websocket` | `WebSocketUpgrade::new().upgrade(req, res, f)` |
| [tower](/guide/features/tower-compat) | `tower-compat` | `layer.compat()` |

## Testing

Needs the `test` feature. No port is opened:

```rust
use salvo::prelude::*;
use salvo::test::{ResponseExt, TestClient};

#[handler]
async fn hello() -> &'static str {
    "Hello World"
}

#[tokio::test]
async fn says_hello() {
    let service = Service::new(Router::new().get(hello));
    let mut res = TestClient::get("http://127.0.0.1:8698/").send(&service).await;
    assert_eq!(res.status_code, Some(StatusCode::OK));
    assert_eq!(res.take_string().await.unwrap(), "Hello World");
}
```

More: [Testing](/guide/topics/testing).

## TLS, HTTP/3 and shutdown

- `TcpListener::new(addr).rustls(config)` with the `rustls` feature, `.acme()` with `acme`, `QuinnListener` with `quinn`: [TLS and HTTP/3](/guide/topics/tls-and-http3).
- `let handle = server.handle();`, then `handle.stop_graceful(timeout)` from another task: [Graceful shutdown](/guide/topics/graceful-shutdown).
