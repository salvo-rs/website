---
title: Concurrency limiter
description: Cap how many requests a route processes at the same time and reject the rest with 429, optionally until the response body is sent.
---

# Concurrency limiter

`max_concurrency(n)` lets at most `n` requests run at the same time and rejects further ones immediately with `429 Too Many Requests`. Use it to protect a route that needs a lot of memory, CPU or an upstream with few connections. To limit requests over time, use the [rate limiter](/guide/features/rate-limiter).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["concurrency-limiter"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "time"] }
```

## Example

```rust
use std::time::Duration;

use salvo::prelude::*;

#[handler]
async fn render_report() -> &'static str {
    tokio::time::sleep(Duration::from_secs(5)).await;
    "report"
}

#[handler]
async fn health() -> &'static str {
    "ok"
}

#[tokio::main]
async fn main() {
    let router = Router::new()
        .push(Router::with_path("health").get(health))
        .push(
            Router::with_path("report")
                .hoop(max_concurrency(1))
                .get(render_report),
        );

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/report &
curl -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8698/report
# 429
```

## Count the response body as well

By default a request frees its slot when the handler returns. A streaming response, such as a proxied download or [server-sent events](/guide/features/sse), is still being sent at that point. `include_body(true)` keeps the slot until the body has been produced completely, fails, or is dropped because the client disconnected:

```rust
let router = Router::with_path("report")
    .hoop(max_concurrency(32).include_body(true))
    .get(render_report);
```

Add the limiter before middleware that replaces the body, such as compression.

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `max_concurrency(n)` | | Number of requests that may run at the same time |
| `include_body(bool)` | `false` | Holds the slot until the response body has ended |

## Behavior

- There is no queue. A request that finds no free slot gets `429` right away; the remaining hoops and the handler do not run. The body is rendered by the [Catcher](/guide/concepts/catcher) and contains `max concurrency reached`.
- All routes below the hoop share the `n` slots, for all clients together. Every call of `max_concurrency` creates a separate counter, so call it once per route to limit each route on its own.
- The slot is also freed when the handler panics or is cancelled by a [timeout](/guide/features/timeout).
- A WebSocket handler returns as soon as the connection is upgraded, so its slot is free while the socket is open, with `include_body` too. Use `Server::max_connections` to cap open connections.
- The counter belongs to the process. Several servers each allow `n` requests.

## Related

- [Rate limiter](/guide/features/rate-limiter)
- [Timeout](/guide/features/timeout)
- [Server](/guide/concepts/server)
- [Example: concurrency-limiter](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/concurrency-limiter)
