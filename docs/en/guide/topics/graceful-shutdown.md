---
title: Graceful shutdown
description: Stop a server on Ctrl+C or SIGTERM, let running requests finish within a time limit, and know what happens to open connections.
---

# Graceful shutdown

A `ServerHandle` stops a running server. A graceful stop lets requests that are in progress finish, so a deployment or restart does not cut them off.

## Dependencies

`ServerHandle` belongs to the `server-handle` feature, which is on by default. Tokio needs `signal`:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread", "signal", "time"] }
```

## Example

```rust
use std::time::Duration;

use salvo::prelude::*;
use tokio::signal;

#[handler]
async fn slow() -> &'static str {
    tokio::time::sleep(Duration::from_secs(5)).await;
    "done"
}

async fn shutdown_signal() {
    let ctrl_c = async {
        signal::ctrl_c().await.expect("failed to listen for Ctrl+C");
    };

    #[cfg(unix)]
    let terminate = async {
        signal::unix::signal(signal::unix::SignalKind::terminate())
            .expect("failed to listen for SIGTERM")
            .recv()
            .await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }
}

#[tokio::main]
async fn main() {
    let router = Router::new().get(slow);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    let server = Server::new(acceptor);
    let handle = server.handle();

    tokio::spawn(async move {
        shutdown_signal().await;
        handle.stop_graceful(Duration::from_secs(20));
    });

    server.serve(router).await;
    println!("server stopped");
}
```

Run `curl http://127.0.0.1:8698` and press Ctrl+C in the terminal of the server while it waits. `curl` still prints `done`, and the server exits after that.

Handle SIGTERM as well as Ctrl+C: it is the signal that systemd, Docker and Kubernetes send.

## Stop methods

| Method | Effect |
| --- | --- |
| `handle.stop_graceful(Duration::from_secs(20))` | Wait for running requests for at most 20 seconds, then close the remaining connections |
| `handle.stop_graceful(None)` | Wait for as long as it takes |
| `handle.stop_forceful()` | Close all connections at once. Also ends a graceful stop that is still waiting |

`Server` has the same methods, but `serve` consumes the server, so get a handle first. `ServerHandle` can be cloned and used from any task, including a handler.

## Clean up after the last request

`serve` returns when every connection is closed. Code after it can release what the handlers were using:

```rust
let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
let server = Server::new(acceptor);
let handle = server.handle();
tokio::spawn(async move {
    shutdown_signal().await;
    handle.stop_graceful(std::time::Duration::from_secs(20));
});
server.serve(Router::new().get(hello)).await;

// Close database pools, flush logs and send the last metrics here.
```

## What happens to open connections

| Connection | After `stop_graceful` |
| --- | --- |
| HTTP/1.1, waiting for the next request | Closed at once |
| HTTP/1.1, request in progress | The response is sent with `connection: close`, then the connection is closed |
| HTTP/2 and HTTP/3 | The client is told to stop opening streams (GOAWAY). Open streams finish |
| WebSocket and other upgraded connections | Stay open until the handler ends |
| New connection | Not served |

- Server-sent events, long downloads and WebSocket sessions count as running requests. With `stop_graceful(None)` a single open event stream keeps the server from exiting, so set a time limit, or end the streams from your code when the signal arrives.
- The listening socket stays open while the server waits. A client that connects in that time gets no answer, and its connection is reset when the server exits. Take the instance out of the load balancer before you stop it.
- Choose a limit that is shorter than the time the supervisor waits before it kills the process: 10 seconds for `docker stop` and 30 seconds for Kubernetes, unless configured otherwise.
- If the future returned by `serve` is dropped, for example by `tokio::select!`, requests in progress are cut off. Use the handle instead.
- Tasks started with `tokio::spawn` are not tracked. Wait for them yourself after `serve` returns.

## Related

- [Server and listeners](/guide/concepts/server)
- [Deployment](/guide/topics/deployment)
- [ServerHandle in the API documentation](https://docs.rs/salvo/2.0.0-rc.3/salvo/server/struct.ServerHandle.html)
- [Example: graceful-shutdown](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/graceful-shutdown)
