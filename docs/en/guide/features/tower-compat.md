---
title: Tower compatibility
description: Use Tower layers as middleware and Tower or hyper services as handlers in a Salvo router with compat and compat_sharded.
---

# Tower compatibility

Crates such as `tower`, `tower-http`, `rmcp` or `axum` offer their functionality as [Tower](https://docs.rs/tower) layers and services. `compat()` turns a `Layer` into a Salvo hoop and a `Service` into a handler. If Salvo has its own middleware for the task, prefer that one: it needs no adapter and can use the depot.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["tower-compat"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tower = { version = "0.5", features = ["limit", "timeout", "util"] }
```

## Example

```rust
use std::convert::Infallible;
use std::time::Duration;

use salvo::http::ReqBody;
use salvo::hyper::{Request as HyperRequest, Response as HyperResponse};
use salvo::prelude::*;
use tower::limit::RateLimitLayer;
use tower::service_fn;

#[handler]
async fn hello() -> &'static str {
    "Hello"
}

#[tokio::main]
async fn main() {
    let limit = RateLimitLayer::new(5, Duration::from_secs(1)).compat();

    let echo = service_fn(|req: HyperRequest<ReqBody>| async move {
        Ok::<_, Infallible>(HyperResponse::new(format!("path: {}", req.uri().path())))
    });

    let router = Router::new()
        .hoop(limit)
        .get(hello)
        .push(Router::with_path("echo/{**rest}").goal(echo.compat()));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

`TowerLayerCompat` and `TowerServiceCompat`, which provide `compat`, are part of `salvo::prelude`.

- A layer must be converted inside the Tokio runtime, because the adapter starts a background task. Calling `compat()` on a layer before the runtime runs panics.
- Mount a service with `goal`, so that it receives every method. It sees the full request path, including the part matched by parent routers.
- `RateLimitLayer` counts the requests of all clients together and holds excess requests back until the next period instead of answering 429. To reject them, use the [rate limiter](/guide/features/rate-limiter).

## Services that accept any body type

If a service is generic over the request body, the compiler cannot infer it. Name Salvo's body type:

```rust
use std::convert::Infallible;

use salvo::http::ReqBody;
use salvo::hyper::{Request as HyperRequest, Response as HyperResponse};
use salvo::prelude::*;
use tower::service_fn;

async fn answer<B>(req: HyperRequest<B>) -> Result<HyperResponse<String>, Infallible> {
    Ok(HyperResponse::new(req.method().to_string()))
}

fn router() -> Router {
    let service = service_fn(answer::<ReqBody>);
    let handler = TowerServiceCompat::<ReqBody, _, _, _>::compat(service);
    Router::with_path("mcp").goal(handler)
}
```

An MCP server built with `rmcp` is mounted this way, see the [mcp example](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/mcp).

## Layers that return a boxed error

The error type must implement `std::error::Error`. `tower::BoxError`, which is used by `TimeoutLayer`, `LoadShedLayer` and others, does not. Convert it with `map_err` in front of the layer:

```rust
use std::time::Duration;

use tower::ServiceBuilder;
use tower::timeout::TimeoutLayer;

let timeout = ServiceBuilder::new()
    .map_err(std::io::Error::other)
    .layer(TimeoutLayer::new(Duration::from_secs(10)))
    .compat();
let router = Router::new().hoop(timeout);
```

The client gets 500 when such a layer fails, here after 10 seconds.

## Layers with a readiness error

`compat()` runs the layer behind one buffer with 32 places. If the layer reports an error while becoming ready, that buffer is gone and every later request gets 500. `compat_sharded(shards, buffer_size)` creates several buffers, which reduces contention, and starts a new one after such an error. The layer has to be `Clone`.

```rust
use tower::limit::GlobalConcurrencyLimitLayer;

let limit = GlobalConcurrencyLimitLayer::new(100).compat_sharded(4, 64);
let router = Router::new().hoop(limit);
```

Each shard has its own copy of the layer. State that the copies do not share is multiplied: `RateLimitLayer::new(5, ...)` with 4 shards allows 20 requests per period. `GlobalConcurrencyLimitLayer` shares its semaphore, so its limit stays the same.

## hyper services

A `hyper::service::Service` takes `&self` and has no readiness check. Wrap it with `tower::service_fn`:

```rust
use std::convert::Infallible;
use std::future::{Ready, ready};

use salvo::http::ReqBody;
use salvo::hyper::service::Service as HyperService;
use salvo::hyper::{Request as HyperRequest, Response as HyperResponse};
use salvo::prelude::*;

#[derive(Clone)]
struct Status;

impl HyperService<HyperRequest<ReqBody>> for Status {
    type Response = HyperResponse<String>;
    type Error = Infallible;
    type Future = Ready<Result<Self::Response, Self::Error>>;

    fn call(&self, _req: HyperRequest<ReqBody>) -> Self::Future {
        ready(Ok(HyperResponse::new("up".to_owned())))
    }
}

fn router() -> Router {
    let status = Status;
    let service = tower::service_fn(move |req: HyperRequest<ReqBody>| status.call(req));
    Router::with_path("status").goal(service.compat())
}
```

## Limits

- The response body has to be `Send + Sync`. `axum::Router` and `tower_http::services::ServeDir` have bodies that are only `Send` and do not compile with `compat()` as they are. Convert the body first, for axum with `map_response(|res| res.map(|body| ResBody::stream(body.into_data_stream())))`, where `ResBody` is `salvo::http::ResBody`.
- Layers that change the type of the request body, such as `tower_http::limit::RequestBodyLimitLayer`, cannot be used. The inner service accepts only `Request<ReqBody>`.
- Layers cannot access the depot. Pass values through the request extensions: a value inserted into `req.extensions_mut()` by a hoop is visible to the layer, and values added by a layer are visible to the handlers.
- A layer can call the rest of the chain only once, so `tower::retry` does not work.
- If a layer answers without calling the inner service, the handlers behind it do not run. Headers that were already set on the response are kept.
- An error from a service or layer gives 500 and is logged at `error` level.

## Related

- [Middleware](/guide/concepts/middleware)
- [Rate limiter](/guide/features/rate-limiter)
- [Timeout](/guide/features/timeout)
- [Example: with-tower](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/with-tower)
