---
title: Server and listeners
description: Bind TCP and Unix sockets, serve several addresses at once, limit connections, and set timeouts and HTTP protocol options.
---

# Server and listeners

A `Listener` describes an address. Binding it gives an `Acceptor`, which accepts connections. The `Server` reads requests from the acceptor and passes them to a `Service`, which is a [Router](/guide/concepts/router) plus settings for the whole application.

## Dependencies

TCP is part of the default features. Add `unix` for Unix sockets, `rustls` for HTTPS and `quinn` for HTTP/3.

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

This server listens on IPv4 and IPv6 and handles at most 10,000 connections at a time:

```rust
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello"
}

#[tokio::main]
async fn main() {
    let router = Router::new().get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698")
        .join(TcpListener::new("[::1]:8698"))
        .bind()
        .await;
    Server::new(acceptor)
        .max_connections(10_000)
        .serve(router)
        .await;
}
```

## Bind an address

`TcpListener::new` takes anything that implements `std::net::ToSocketAddrs`: `"127.0.0.1:8698"`, `("0.0.0.0", 8698)`, `"localhost:8698"` or a `SocketAddr`. Use `0.0.0.0` or `[::]` to accept connections from other machines, for example in a container.

`bind` panics if the address cannot be used. `try_bind` returns the error:

```rust
let acceptor = match TcpListener::new(("0.0.0.0", 8698)).try_bind().await {
    Ok(acceptor) => acceptor,
    Err(error) => {
        eprintln!("cannot listen on port 8698: {error}");
        std::process::exit(1);
    }
};
```

With port 0 the operating system picks a free port. Read it from the acceptor:

```rust
let acceptor = TcpListener::new("127.0.0.1:0").bind().await;
println!("listening on {}", acceptor.local_addr()?);
```

`server.holdings()` lists every bound address with its scheme and HTTP versions. The server logs the same list with `tracing` at level `info` when it starts.

## Listen on several addresses

`join` combines two listeners into one, and can be repeated. The listeners may be of different kinds, such as TCP with TLS and TCP without, or QUIC and TCP. All of them serve the same routes.

```rust
let acceptor = TcpListener::new("127.0.0.1:8698")
    .join(TcpListener::new("127.0.0.1:8699"))
    .join(TcpListener::new("127.0.0.1:8700"))
    .bind()
    .await;
```

When the number of addresses is only known at runtime, bind them one by one:

```rust
use salvo::conn::tcp::DynTcpAcceptors;

let addresses = vec!["127.0.0.1:8698", "127.0.0.1:8699"];
let mut acceptors = Vec::new();
for address in addresses {
    acceptors.push(TcpListener::new(address).try_bind().await?.into_boxed());
}
let acceptor = DynTcpAcceptors::new(acceptors);
Server::new(acceptor).serve(Router::new().get(hello)).await;
```

To serve different routes on different addresses, run several servers:

```rust
let public = TcpListener::new("0.0.0.0:8698").bind().await;
let internal = TcpListener::new("127.0.0.1:9090").bind().await;
tokio::join!(
    Server::new(public).serve(Router::new().get(hello)),
    Server::new(internal).serve(Router::with_path("metrics").get(metrics)),
);
```

## Unix sockets

`UnixListener` needs the `unix` feature and exists only on Unix systems.

```rust
use std::fs::Permissions;
use std::os::unix::fs::PermissionsExt;

let path = "/tmp/salvo.sock";
if std::path::Path::new(path).exists() {
    std::fs::remove_file(path)?;
}
let acceptor = UnixListener::new(path)
    .permissions(Permissions::from_mode(0o660))
    .bind()
    .await;
```

Binding fails if the file already exists, and the server does not remove it when it stops, so delete an old file first. `owner(uid, gid)` changes the owner of the socket.

## Use a socket that is already open

A socket passed by systemd or created with special options can be turned into an acceptor:

```rust
use salvo::conn::tcp::TcpAcceptor;

let listener = tokio::net::TcpListener::bind("127.0.0.1:8698").await?;
let acceptor = TcpAcceptor::try_from(listener)?;
Server::new(acceptor).serve(Router::new().get(hello)).await;
```

## Service

`serve` accepts a `Router` or a `Service`. Create the `Service` yourself to change what applies to every request:

```rust
use salvo::catcher::Catcher;

let service = Service::new(Router::new().get(hello))
    .hoop(log_request)
    .catcher(Catcher::default());
```

| Method | Default | Effect |
| --- | --- | --- |
| `hoop(m)`, `hoop_when(m, condition)` | none | [Middleware](/guide/concepts/middleware) for every request, also without a matching route |
| `catcher(catcher)` | built-in pages | Renders the body of error responses, see [Catcher](/guide/concepts/catcher) |
| `reject_dot_segments(true)` | `false` | Answer 400 to paths with `.` or `..` segments instead of resolving them |
| `allowed_media_types(types)` | all | Replace responses of any other `Content-Type` with 415 |

## Listener options

| Method | Default | Effect |
| --- | --- | --- |
| `TcpListener::nodelay(true)` | `false` | Send small writes at once (`TCP_NODELAY`). Lowers latency for HTTP/2, server-sent events and WebSocket |
| `TcpListener::ttl(n)` | operating system | Time to live of IP packets |
| `TcpListener::backlog(n)`, `UnixListener::backlog(n)` | operating system | Length of the queue of connections waiting to be accepted. Needs the `socket2` feature |
| `UnixListener::permissions(p)`, `owner(uid, gid)` | process defaults | Mode and owner of the socket file |

These options also apply to a TLS listener that is built from the `TcpListener`.

## Server options

| Method | Default | Effect |
| --- | --- | --- |
| `max_connections(n)` | unlimited | Stop accepting while `n` connections are open. New ones wait in the backlog of the operating system. An open WebSocket counts as a connection |
| `fuse_config(config)` | `FuseConfig::default()` | Connection timeouts, see below |
| `fuse_policy(closure)` | | Choose the timeouts for each connection, or reject it |
| `disable_fuse()` | | Remove all connection timeouts |
| `http1_mut()`, `http2_mut()`, `quinn_mut()` | | Settings of the HTTP implementations |
| `handle()` | | A handle that stops the server, see [Graceful shutdown](/guide/topics/graceful-shutdown) |

```rust
let acceptor = TcpListener::new("127.0.0.1:8698").nodelay(true).bind().await;
let mut server = Server::new(acceptor);
server.http1_mut().max_buf_size(64 * 1024);
server.http2_mut().max_concurrent_streams(100);
server.serve(Router::new().get(hello)).await;
```

## Connection timeouts

A `FuseConfig` closes connections that make no progress, which protects against clients that hold connections open on purpose.

| Timeout | Default | `FuseConfig::strict()` |
| --- | --- | --- |
| `with_tls_handshake_timeout` | 10 s | 10 s |
| `with_http1_header_timeout`: reading the head of an HTTP/1 request | 30 s | 30 s |
| `with_connection_idle_timeout`: nothing read or written | none | 30 s |
| `with_write_stall_timeout`: a write that does not finish | none | 30 s |
| `with_request_body_timeout`: gap between two parts of a request body | none | 60 s |

```rust
use std::time::Duration;

use salvo::fuse::FuseConfig;

let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
let config = FuseConfig::default()
    .with_connection_idle_timeout(Duration::from_secs(120))
    .with_request_body_timeout(Duration::from_secs(30));
Server::new(acceptor)
    .fuse_config(config)
    .serve(Router::new().get(hello))
    .await;
```

- The idle timeout also closes server-sent event streams and long polling that stay silent for too long. WebSocket connections are exempt.
- The idle and write timeouts do not apply to HTTP/3.
- `with_http1_header_timeout` takes precedence over `http1_mut().header_read_timeout`.
- To limit how long a handler may take, use [Timeout](/guide/features/timeout).

## Behavior

- `serve` runs until the server is stopped and panics on an I/O error. `try_serve` returns the error as a `Result`.
- If the future returned by `serve` is dropped, open connections are cut off.
- Over TLS the client chooses between HTTP/1.1 and HTTP/2. Without TLS the server speaks HTTP/1.1 only. The `http2-cleartext` feature adds HTTP/2 without TLS, for clients that use it from the start, such as a proxy or gRPC.
- A failed `accept`, for example because the process has too many open files, is logged and retried after 10 ms.

## Related

- [TLS and HTTP/3](/guide/topics/tls-and-http3)
- [Graceful shutdown](/guide/topics/graceful-shutdown)
- [Deployment](/guide/topics/deployment)
- [Example: join-listeners](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/join-listeners)
