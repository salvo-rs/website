---
title: Timeout
description: Cancel handlers that run longer than a deadline and answer 503, and bound response streams that outlive the handler.
---

# Timeout

`Timeout` cancels the handler if it has not finished within a duration and answers `503 Service Unavailable`. Use it so that a slow database or upstream does not keep requests open forever.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["timeout"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "time"] }
```

## Example

```rust
use std::time::Duration;

use salvo::prelude::*;

#[handler]
async fn fast() -> &'static str {
    "hello"
}

#[handler]
async fn slow() -> &'static str {
    tokio::time::sleep(Duration::from_secs(10)).await;
    "never sent"
}

#[tokio::main]
async fn main() {
    let router = Router::new()
        .hoop(Timeout::new(Duration::from_secs(2)))
        .push(Router::with_path("fast").get(fast))
        .push(Router::with_path("slow").get(slow));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -H "Accept: application/json" http://127.0.0.1:8698/slow
# {"error":{"code":503,"name":"Service Unavailable","brief":"server timed out while processing the request"}}
```

## Change the error

```rust
let hoop = Timeout::new(Duration::from_secs(2))
    .error(|| StatusError::gateway_timeout().brief("The payment provider did not answer."));
let router = Router::with_path("pay").hoop(hoop).post(pay);
```

Avoid `408 Request Timeout`: browsers may send the request again on their own.

## Use different deadlines

Nested timeouts all apply, so the shortest one wins. To give a route more time, keep it out of the router that has the short deadline:

```rust
let router = Router::new()
    .push(
        Router::with_path("api")
            .hoop(Timeout::new(Duration::from_secs(5)))
            .push(Router::with_path("articles").get(list_articles)),
    )
    .push(
        Router::with_path("export")
            .hoop(Timeout::new(Duration::from_secs(60)))
            .get(export),
    );
```

## Limit a streaming response

The deadline ends when the handler returns. A body that is streamed afterwards, such as a download or [server-sent events](/guide/features/sse), is not cut off. Set a limit on the stream itself, here with `take_until` from the `futures-util` crate:

```rust
use futures_util::StreamExt;

#[handler]
async fn download(res: &mut Response) {
    let deadline = tokio::time::sleep(Duration::from_secs(60));
    res.stream(report_chunks().take_until(deadline));
}
```

The status has already been sent at this point, so the client sees a body that ends early, not a `503`.

## Behavior

- On timeout the handler's future is dropped at its current `.await`. Nothing after that point runs. An open `sqlx` transaction is rolled back because it is dropped.
- What has already happened stays: sent emails and committed writes are not undone. Tasks started with `tokio::spawn` or `spawn_blocking` keep running.
- Code that blocks the thread without an `.await` cannot be interrupted; the timeout takes effect when it yields.
- The deadline covers the hoops and handlers after `Timeout`, including the time to read the request body. Hoops added before it and the [Catcher](/guide/concepts/catcher) are not covered.
- Response headers that were already set are kept, except `Set-Cookie`, `Location`, `ETag` and those describing the body. On HTTP/1.1 the response carries `Connection: close`.
- An upgraded [WebSocket](/guide/features/websocket) is not affected.
- Slow clients are a separate matter: limits for the TLS handshake, headers, idle connections and stalled writes belong to the [server](/guide/concepts/server).

## Related

- [Server](/guide/concepts/server)
- [Concurrency limiter](/guide/features/concurrency-limiter)
- [Example: timeout](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/timeout)
