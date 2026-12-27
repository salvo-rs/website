---
title: Response cache
description: Keep the responses of slow GET handlers in memory for a while, with a custom key, TTL and size limit, and know what is never cached.
---

# Response cache

`Cache` stores the response of a handler in the memory of the server and answers later requests with the same key without running the handler. Use it for pages that are expensive to produce and may be a little out of date. To save bandwidth instead, by letting browsers reuse their copy, use [caching headers](/guide/features/caching-headers).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["cache"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use salvo::cache::{Cache, MokaStore, RequestIssuer};
use salvo::prelude::*;

static RUNS: AtomicU64 = AtomicU64::new(0);

#[handler]
async fn report() -> String {
    let run = RUNS.fetch_add(1, Ordering::Relaxed) + 1;
    format!("handler ran {run} time(s)\n")
}

#[tokio::main]
async fn main() {
    let cache = Cache::new(
        MokaStore::builder()
            .time_to_live(Duration::from_secs(10))
            .build(),
        RequestIssuer::default(),
    );
    let router = Router::with_path("report").hoop(cache).get(report);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/report
# handler ran 1 time(s)
curl http://127.0.0.1:8698/report
# handler ran 1 time(s)
```

## Choose the lifetime and size

`MokaStore` is configured with a builder:

| Method | Default | Effect |
| --- | --- | --- |
| `time_to_live(d)` | none | An entry expires this long after it was stored |
| `time_to_idle(d)` | none | An entry expires when it has not been read for this long |
| `max_capacity(n)` | `10_000` | Maximum number of entries, or total weight if there is a weigher |
| `weigher(f)` | none | Returns the size of an entry |

Without a `time_to_live`, entries stay until the store is full. There is no method to remove a single entry, so choose a lifetime you can live with. To limit memory instead of the number of entries, weigh them by size:

```rust
use salvo::cache::{CachedBody, MokaStore};

// At most 64 MiB of cached bodies.
let store = MokaStore::<String>::builder()
    .time_to_live(Duration::from_secs(60))
    .weigher(|_key, entry| {
        let size = match entry.body() {
            CachedBody::Once(bytes) => bytes.len(),
            CachedBody::Chunks(chunks) => chunks.iter().map(|chunk| chunk.len()).sum(),
            _ => 0,
        };
        u32::try_from(size).unwrap_or(u32::MAX)
    })
    .max_capacity(64 * 1024 * 1024)
    .build();
```

## Choose the cache key

`RequestIssuer` builds the key from scheme, host, path, query and method. Each part can be switched off; for example `RequestIssuer::new().use_query(false)` ignores query strings. A closure can build any other key, and a request for which it returns `None` is not cached. This one uses the path, the query and the language; add the host if the server answers for several:

```rust
use salvo::cache::{Cache, MokaStore};

let cache = Cache::new(
    MokaStore::builder()
        .time_to_live(Duration::from_secs(60))
        .build(),
    |req: &mut Request, _depot: &Depot| {
        let language = req.header::<String>("accept-language").unwrap_or_default();
        Some(format!("{} {language}", req.uri()))
    },
);
let router = Router::with_path("report").hoop(cache).get(report);
```

## Cache per user

Requests with a `Cookie` or `Authorization` header bypass the cache, so one user never gets the page of another. To cache them anyway, put the user into the key and call `cache_private(true)`:

```rust
use salvo::cache::{Cache, MokaStore};

let cache = Cache::new(
    MokaStore::builder()
        .time_to_live(Duration::from_secs(60))
        .build(),
    |req: &mut Request, depot: &Depot| {
        let user_id = depot.get::<String>("user_id").ok()?;
        Some(format!("{user_id} {}", req.uri()))
    },
)
.cache_private(true);
let router = Router::with_hoop(authenticate).hoop(cache).get(report);
```

:::warning
The cache recognizes only `Cookie` and `Authorization`. If users are identified in another way, for example by an `X-Api-Key` header or the client IP, the key has to contain that, or users see each other's data.
:::

## Skip requests

By default everything except `GET` is skipped. `skipper` replaces that rule, so check the method in yours too:

```rust
use salvo::cache::{Cache, MokaStore, RequestIssuer};
use salvo::http::Method;

let cache = Cache::new(MokaStore::new(1000), RequestIssuer::default()).skipper(
    |req: &mut Request, _depot: &Depot| {
        req.method() != Method::GET || req.uri().path().starts_with("/admin")
    },
);
let router = Router::new().hoop(cache).get(report);
```

## What is not cached

| | Bypasses the cache |
| --- | --- |
| Request | `Cookie`, `Authorization` (unless `cache_private`); `Range`; `If-None-Match`, `If-Modified-Since` and the other conditional headers; `Cache-Control` with `no-cache`, `no-store`, `max-age` or `min-fresh`; `Pragma: no-cache` |
| Response | any status outside 2xx, and `206`; streaming bodies, such as large files and [server-sent events](/guide/features/sse); `Set-Cookie` or `Cache-Control: private` (unless `cache_private`); changes to the cookie jar; `Cache-Control: no-store` or `no-cache`; `Vary` |

A bypassing request runs the handler and does not update the stored entry. Reloading a page in a browser sends `max-age=0` or `no-cache`, so it always bypasses the cache; test with `curl`.

## Order with other middleware

- Add [compression](/guide/features/compression) **before** the cache. Inside the cache it adds a `Vary` header, and nothing is cached.
- A hoop before the cache that sets a different response header for each request, such as [`RequestId`](/guide/features/request-id) or a rate limiter with `add_headers(true)`, prevents every hit. Set such headers after `ctrl.call_next` instead, or keep the hoop off the cached routes.
- Hoops before the cache run on every request; hoops after it and the handler run only on a miss. Put authentication before the cache.

## Behavior

- Status, headers and body are stored. A hit is not marked by any header, and no `Age` or `Cache-Control` is added.
- When several requests miss the same key at once, one runs the handler and the others wait for its result. This is tracked for 1024 keys at a time; change it with `max_in_flight(n)`, where `0` turns it off.
- The cache belongs to the process and is empty after a restart. For a shared store, implement `CacheStore`.

## Related

- [Caching headers](/guide/features/caching-headers)
- [Compression](/guide/features/compression)
- [Example: cache-simple](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/cache-simple)
