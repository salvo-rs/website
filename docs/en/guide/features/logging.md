---
title: Logging
description: Log every request with the Logger middleware and configure levels, filters and JSON output with tracing-subscriber.
---

# Logging

Salvo writes its log events with [`tracing`](https://docs.rs/tracing). They appear only if your program installs a subscriber, usually `tracing-subscriber`. The `Logger` middleware adds one event per request with status and duration.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["logging"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter", "json"] }
```

## Example

```rust
use salvo::logging::Logger;
use salvo::prelude::*;
use tracing_subscriber::EnvFilter;

#[handler]
async fn show_user(req: &mut Request) -> Result<String, StatusError> {
    let id = req
        .param::<u64>("id")
        .ok_or_else(|| StatusError::bad_request().brief("id must be a number"))?;
    tracing::info!(user_id = id, "loading user");
    Ok(format!("user {id}"))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let router = Router::with_path("users/{id}").get(show_user);
    let service = Service::new(router).hoop(Logger::new());

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

`curl http://127.0.0.1:8698/users/7` logs (timestamps shortened):

```text
19:10:18Z INFO Request{remote_addr=socket://127.0.0.1:55791 version=HTTP/1.1 method=GET path=/users/7}: my_app: loading user user_id=7
19:10:18Z INFO Request{remote_addr=socket://127.0.0.1:55791 version=HTTP/1.1 method=GET path=/users/7}: salvo_extra::logging: Response status=200 OK duration=37.084µs
```

`Logger` opens a span named `Request`, so events from your handlers carry the method and path of the request as well. Install the subscriber before the server starts, and only once.

Add `Logger` to the `Service` to log every request, including those that match no route. As a hoop on a router it logs only the requests that reach that router.

## Choose what is logged

`EnvFilter` reads the `RUST_LOG` variable, a comma-separated list of levels per module:

| `RUST_LOG` | Effect |
| --- | --- |
| `info` | `info` and above from everything |
| `info,my_app=debug` | More detail from your own crate. Hyphens in the crate name become underscores. |
| `info,salvo_extra::logging=off` | No request log, everything else at `info` |
| `warn,salvo_extra::logging=info` | Only warnings and the request log |

## Write JSON

For log collectors, write one JSON object per line. This picks the format from a variable of your own:

```rust
use tracing_subscriber::EnvFilter;

fn init_logging() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let builder = tracing_subscriber::fmt().with_env_filter(filter);
    if std::env::var("LOG_FORMAT").as_deref() == Ok("json") {
        builder.json().flatten_event(true).with_current_span(false).init();
    } else {
        builder.init();
    }
}
```

```json
{"timestamp":"2026-01-15T19:10:20.624228Z","level":"INFO","message":"Response","status":"200 OK","duration":"138.792µs","target":"salvo_extra::logging","spans":[{"method":"GET","path":"/users/7","remote_addr":"socket://127.0.0.1:55902","version":"HTTP/1.1","name":"Request"}]}
```

`status` and `duration` are strings. Write your own hoop if you need numbers.

## Log with your own fields and levels

`Logger` uses the `info` level for every status, including 5xx. A small hoop gives you full control:

```rust
use std::time::Instant;

use salvo::prelude::*;

#[handler]
async fn access_log(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    let started = Instant::now();
    let method = req.method().clone();
    let path = req.uri().path().to_owned();

    ctrl.call_next(req, depot, res).await;

    let status = res.status_code.unwrap_or(StatusCode::OK).as_u16();
    let duration_ms = started.elapsed().as_millis() as u64;
    if status >= 500 {
        tracing::error!(%method, path, status, duration_ms, "request failed");
    } else {
        tracing::info!(%method, path, status, duration_ms, "request");
    }
}
```

Unlike `Logger`, a hoop sees the response before the [catcher](/guide/concepts/catcher) runs. If a catcher changes the status, the hoop has logged the earlier one.

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `Logger::log_status_error(bool)` | `true` | Add the `StatusError` of a failed request, with `brief`, `detail` and `cause`, as the field `error`. |

## Behavior

- `Logger` logs the final status, after catchers. `duration` ends when the response is ready to be sent; the transfer of the body is not included.
- Only the path is logged, never the query string, headers or body.
- `remote_addr` is the peer of the connection. Behind a proxy that is the address of the proxy.
- If the client disconnects before the handler has finished, no `Response` event is written.
- Salvo itself logs the listening addresses and the steps of a graceful shutdown at `info`, and failures to accept a connection at `error`.
- `tracing_subscriber::fmt()` writes to standard output and blocks while doing so. Use the `tracing-appender` crate to write to files or from a background thread.

## Related

- [Request ID](/guide/features/request-id)
- [OpenTelemetry](/guide/features/open-telemetry)
- [Catcher](/guide/concepts/catcher)
- Examples: [logging](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/logging), [logging-otlp](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/logging-otlp)
