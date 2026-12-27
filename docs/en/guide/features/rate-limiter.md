---
title: Rate limiter
description: Limit how many requests a client can make in a period, by IP, user or API key, with fixed or sliding windows and per-user quotas.
---

# Rate limiter

`RateLimiter` counts requests per client and answers `429 Too Many Requests` once a client has used up its quota. Use it to slow down password guessing and scraping, or to enforce API plans. To cap how many requests run at the same time, use the [concurrency limiter](/guide/features/concurrency-limiter).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["rate-limiter"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

Two requests per minute for each client IP:

```rust
use salvo::prelude::*;
use salvo::rate_limiter::{BasicQuota, FixedGuard, MokaStore, RateLimiter, RemoteIpIssuer};

#[handler]
async fn hello() -> &'static str {
    "Hello"
}

#[tokio::main]
async fn main() {
    let limiter = RateLimiter::new(
        FixedGuard::new(),
        MokaStore::new(),
        RemoteIpIssuer,
        BasicQuota::per_minute(2),
    )
    .add_headers(true);
    let router = Router::new().hoop(limiter).get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
for i in 1 2 3; do curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8698; done
# 200
# 200
# 429
```

`RateLimiter::new` takes four parts:

| Part | Decides | Built in |
| --- | --- | --- |
| Guard | how requests are counted | `FixedGuard`, `SlidingGuard` |
| Store | where the counters live | `MokaStore` (in memory) |
| Issuer | who a request is counted for | `RemoteIpIssuer`, `TrustedProxyIssuer`, any closure |
| Quota | how many requests are allowed | `BasicQuota`, `CelledQuota`, your own `QuotaGetter` |

## Choose a window

| Guard | Quota | Behavior |
| --- | --- | --- |
| `FixedGuard` | `BasicQuota` | The window starts with a client's first request and resets when the period ends. A client can send up to twice the limit around a reset. |
| `SlidingGuard` | `CelledQuota` | Counts the requests of the last period, split into cells. No burst at a reset; uses memory per cell for every client. |

```rust
use salvo::rate_limiter::{CelledQuota, MokaStore, RateLimiter, RemoteIpIssuer, SlidingGuard};

// 60 requests in any 60 seconds, tracked in 6 cells of 10 seconds.
let limiter = RateLimiter::new(
    SlidingGuard::new(),
    MokaStore::new(),
    RemoteIpIssuer,
    CelledQuota::per_minute(60, 6),
);
let router = Router::new().hoop(limiter).get(hello);
```

Both quota types have `per_second`, `per_minute`, `per_hour`, and `set_seconds`, `set_minutes`, `set_hours` for multiples: `BasicQuota::set_minutes(100, 15)` allows 100 requests in 15 minutes. `CelledQuota` takes the number of cells as its second argument: `CelledQuota::set_minutes(100, 15, 15)`.

## Limit by IP behind a proxy

Behind Nginx or a load balancer, `RemoteIpIssuer` sees the address of the proxy, so all clients share one quota. `TrustedProxyIssuer` reads `X-Forwarded-For`, or `X-Real-IP` if that is missing, but only when the connection comes from a proxy you list:

```rust
use std::net::Ipv4Addr;

use salvo::rate_limiter::{BasicQuota, FixedGuard, MokaStore, RateLimiter, TrustedProxyIssuer};

let limiter = RateLimiter::new(
    FixedGuard::new(),
    MokaStore::new(),
    TrustedProxyIssuer::new([Ipv4Addr::new(10, 0, 0, 5), Ipv4Addr::new(10, 0, 0, 6)]),
    BasicQuota::per_minute(100),
);
let router = Router::new().hoop(limiter).get(hello);
```

It reads `X-Forwarded-For` from right to left and uses the first address that is not a trusted proxy, so a value the client puts in the header has no effect. List every proxy in the chain. If the header is malformed, the address of the connection is used.

## Limit by user or API key

An issuer can be a closure that returns the key to count by. Add the limiter after the authentication hoop so that the user is already in the [Depot](/guide/concepts/depot):

```rust
use salvo::rate_limiter::{BasicQuota, FixedGuard, MokaStore, RateLimiter};

let limiter = RateLimiter::new(
    FixedGuard::new(),
    MokaStore::new(),
    |_req: &mut Request, depot: &Depot| depot.get::<String>("user_id").ok().cloned(),
    BasicQuota::per_minute(100),
);
let router = Router::with_hoop(authenticate).hoop(limiter).get(hello);
```

`None` rejects the request with `400 Bad Request`; it does not let it pass. Do not count by a header the client can change at will, such as an API key that has not been checked yet. For asynchronous lookups, implement the `RateIssuer` trait.

## Give users different quotas

Implement `QuotaGetter` for the key type of the issuer and pass it in place of the quota:

```rust
use std::borrow::Borrow;
use std::collections::HashMap;
use std::convert::Infallible;
use std::hash::Hash;
use std::sync::{Arc, RwLock};

use salvo::rate_limiter::{BasicQuota, QuotaGetter};

// Do not derive Clone: every Clone type already implements QuotaGetter.
struct UserQuotas(Arc<RwLock<HashMap<String, BasicQuota>>>);

impl QuotaGetter<String> for UserQuotas {
    type Quota = BasicQuota;
    type Error = Infallible;

    async fn get<Q>(&self, user_id: &Q) -> Result<Self::Quota, Self::Error>
    where
        String: Borrow<Q>,
        Q: Hash + Eq + Sync,
    {
        let quotas = self.0.read().expect("quota lock poisoned");
        let quota = quotas.get(user_id).cloned();
        Ok(quota.unwrap_or(BasicQuota::per_minute(60)))
    }
}
```

`get` receives the key as a generic `&Q`. It can look the key up in a map but cannot read it, so a database query per request is not possible here: load the quotas into the map at startup and update it when a plan changes. Returning `Err` answers `500 Internal Server Error`, so return a default for unknown users.

## Exempt some requests

```rust
use salvo::rate_limiter::{BasicQuota, FixedGuard, MokaStore, RateLimiter, RemoteIpIssuer};

let limiter = RateLimiter::new(
    FixedGuard::new(),
    MokaStore::new(),
    RemoteIpIssuer,
    BasicQuota::per_minute(100),
)
.skipper(|req: &mut Request, _depot: &Depot| req.uri().path() == "/health");
let router = Router::new().hoop(limiter).get(hello);
```

## Change the 429 response

The limiter sets the status without a body, so the [Catcher](/guide/concepts/catcher) renders it in the format the client accepts. Add a catcher hoop to send your own body:

```rust
use salvo::catcher::Catcher;

#[handler]
async fn too_many_requests(res: &mut Response, ctrl: &mut FlowCtrl) {
    if res.status_code == Some(StatusCode::TOO_MANY_REQUESTS) {
        res.render(Text::Json(r#"{"error":"Try again later."}"#));
        ctrl.skip_rest();
    }
}

fn service(router: Router) -> Service {
    Service::new(router).catcher(Catcher::default().hoop(too_many_requests))
}
```

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `add_headers(bool)` | `false` | Sends the headers below with every counted response, including the 429 |
| `skipper(f)` | none | Requests for which `f` returns `true` are neither counted nor limited |
| `MokaStore::new()` | 100,000 keys, 1 hour idle | The least useful keys are evicted when the store is full |
| `MokaStore::with_capacity_and_time_to_idle(n, d)` | | Sets both values |

| Header | Value |
| --- | --- |
| `X-RateLimit-Limit` | Requests allowed in the period |
| `X-RateLimit-Remaining` | Requests left |
| `X-RateLimit-Reset` | Unix timestamp in seconds at which the window resets |

`Retry-After` is not sent.

## Behavior

- A rejected request skips the remaining hoops and the handler and is not counted again, so a client that keeps trying gets through once the window resets.
- One `RateLimiter` keeps one counter per key for all routes below it; the path is not part of the key. Give a login route its own, stricter limiter.
- On a `Router`, only requests that match a route are counted. Use `Service::new(router).hoop(limiter)` to include `404` responses.
- `MokaStore` lives in the process. The counters are lost on restart, and with several servers each one counts separately. For a shared store such as Redis, implement `RateStore`; its `verify_guard` has to read, check and save a key atomically.
- A limit of `0` is treated as `1`.
- When the quota of a key changes, its counter starts again from zero.
- `RemoteIpIssuer` finds no IP on a Unix socket, which results in `400`.

## Related

- [Concurrency limiter](/guide/features/concurrency-limiter)
- [Catcher](/guide/concepts/catcher)
- [Example: rate-limiter-static](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/rate-limiter-static)
- [Example: rate-limiter-dynamic](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/rate-limiter-dynamic)
