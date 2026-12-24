---
title: Catch panics
description: Turn a panic in a handler into a 500 response instead of a dropped connection, and log where it happened.
---

# Catch panics

`CatchPanic` turns a panic in a handler or middleware into a `500 Internal Server Error` response. Without it the client gets no response at all: on HTTP/1.1 the connection is closed. The server keeps running in both cases.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["catch-panic"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::prelude::*;

#[handler]
async fn show_first() -> String {
    let articles: Vec<String> = Vec::new();
    articles[0].clone()
}

#[tokio::main]
async fn main() {
    let router = Router::new().get(show_first);
    let service = Service::new(router).hoop(CatchPanic::new());

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

```bash
curl -H "Accept: application/json" http://127.0.0.1:8698
# {"error":{"code":500,"name":"Internal Server Error","brief":"panic occurred on server"}}
```

Only what runs after `CatchPanic` is covered, so make it the first hoop. As a hoop of the `Service` it covers all routes and all router hoops. To cover the hoops of the [Catcher](/guide/concepts/catcher) as well, add a second one there: `Catcher::default().hoop(CatchPanic::new())`.

## Log panics

`CatchPanic` logs `panic occurred` at the error level, without message or location, and does not tell the client the message either. Rust prints both to stderr. To send them to your logs, install a panic hook at the start of `main`:

```rust
std::panic::set_hook(Box::new(|info| {
    // Contains the message, the file and the line.
    tracing::error!("{info}");
}));
```

This needs the `tracing` crate and a subscriber, see [logging](/guide/features/logging). The hook runs for every panic in the process, whether or not it is caught.

## Behavior

- With `panic = "abort"` in the Cargo profile, a panic ends the whole process. `CatchPanic` cannot prevent that; keep the default `panic = "unwind"` for servers.
- Response headers set before the panic are kept, except `Set-Cookie`, `Location`, `ETag` and those describing the body.
- Not covered: tasks started with `tokio::spawn` (the panic shows up as a `JoinError`), a response stream that panics while it is being sent (the connection breaks off), and [WebSocket](/guide/features/websocket) callbacks.
- A `std::sync::Mutex` that was locked during the panic stays poisoned, and later `lock()` calls return `Err`.
- This is a safety net for bugs. For expected failures return a `Result`, see [error handling](/guide/topics/handle-error).

## Related

- [Error handling](/guide/topics/handle-error)
- [Catcher](/guide/concepts/catcher)
- [Logging](/guide/features/logging)
- [Example: catch-panic](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/catch-panic)
