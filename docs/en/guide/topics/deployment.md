---
title: Deployment
description: Build a release binary or a Docker image, run Salvo behind Nginx or Caddy or as a systemd service, and check the settings that matter in production.
---

# Deployment

A Salvo application is a single executable that contains its own HTTP server. It can face the internet directly or run behind a reverse proxy.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["logging"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "signal"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter"] }
```

## Example

This program takes its address and log level from the environment, answers health checks, and finishes running requests before it exits:

```rust
use std::time::Duration;

use salvo::prelude::*;
use tokio::signal;
use tracing_subscriber::EnvFilter;

#[handler]
async fn hello() -> &'static str {
    "Hello"
}

#[handler]
async fn health() -> StatusCode {
    StatusCode::NO_CONTENT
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
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt().with_env_filter(filter).init();

    let address = std::env::var("LISTEN_ADDR").unwrap_or_else(|_| "127.0.0.1:8698".to_owned());

    let router = Router::new()
        .push(Router::with_path("health").get(health))
        .push(Router::new().hoop(Logger::new()).get(hello));

    let acceptor = TcpListener::new(address).try_bind().await?;
    let server = Server::new(acceptor);
    let handle = server.handle();
    tokio::spawn(async move {
        shutdown_signal().await;
        handle.stop_graceful(Duration::from_secs(20));
    });
    server.serve(router).await;
    Ok(())
}
```

| Variable | Example | Meaning |
| --- | --- | --- |
| `LISTEN_ADDR` | `127.0.0.1:8698` | Address to listen on. `127.0.0.1` accepts only connections from the same machine, which is right behind a local proxy. Use `0.0.0.0` in a container |
| `RUST_LOG` | `info,my_crate=debug` | Log level, read by `EnvFilter` |

Salvo reads no environment variables or configuration files for the address itself; the names are your choice. `/health` is outside the router with the `Logger`, so the checks do not fill the log.

## Release build

```bash
cargo build --release --locked
```

The program is `target/release/<package name>`. To make it smaller, add this to `Cargo.toml`:

```toml
[profile.release]
strip = true
lto = "thin"
```

Do not set `panic = "abort"`. A panic in a handler would then end the whole process, and [Catch panics](/guide/features/catch-panic) could not work.

## Docker

The first stage compiles the program, the second contains only the program and the C library:

```dockerfile
FROM rust:1-slim-trixie AS build
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/app/target \
    cargo build --release --locked && cp target/release/app /usr/local/bin/app

FROM gcr.io/distroless/cc-debian13:nonroot
COPY --from=build /usr/local/bin/app /usr/local/bin/app
ENV LISTEN_ADDR=0.0.0.0:8698
EXPOSE 8698
ENTRYPOINT ["/usr/local/bin/app"]
```

Replace `target/release/app` with the name of your package, and list `target` and `.git` in `.dockerignore`.

```bash
docker build -t app .
docker run --rm -p 127.0.0.1:8698:8698 --stop-timeout 30 app
```

- The final image is about 40 MB, runs as a user without root rights, and has no shell or package manager. For debugging tools in the image, use `debian:trixie-slim` as the second stage instead.
- Both stages have to use the same Debian release, here 13 (trixie), because the program needs the C library version it was built with, or a newer one.
- Files that the program reads at runtime, such as [static files](/guide/features/serve-static), need their own `COPY`, unless they are embedded.
- `docker stop` sends SIGTERM and kills the process after 10 seconds. `--stop-timeout` has to be longer than the time given to `stop_graceful`.

### Libraries written in C

| Used by | Needed to build |
| --- | --- |
| Default features | nothing that `rust:1-slim-trixie` does not contain |
| `rustls`, with [aws-lc-rs](https://docs.rs/aws-lc-rs) | a C compiler, which `rust:1-slim-trixie` contains. The library becomes part of the program |
| `openssl`, `native-tls`, and `preset`, which contains both | the packages `pkg-config` and `libssl-dev` |

A build that needs OpenSSL and does not find it stops with `Could not find directory of OpenSSL installation`. Install the packages in the first stage, or use `rustls` instead.

## Behind Nginx

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      '';
}

upstream app {
    server 127.0.0.1:8698;
    keepalive 32;
}

server {
    listen 443 ssl;
    http2 on;
    server_name example.com;
    ssl_certificate     /etc/ssl/example.com/fullchain.pem;
    ssl_certificate_key /etc/ssl/example.com/privkey.pem;

    client_max_body_size 10m;

    location / {
        proxy_pass http://app;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 1h;
    }
}
```

- `Upgrade` and `Connection` are required for [WebSocket](/guide/features/websocket). Without them the handshake fails.
- `proxy_read_timeout` is the longest silence that Nginx accepts, 60 seconds by default. It ends quiet WebSocket connections and [event streams](/guide/features/sse).
- `client_max_body_size` is 1 MB by default. Nginx answers larger uploads with 413 before Salvo sees them.

## Behind Caddy

Caddy gets a certificate for the domain by itself, sets the `X-Forwarded-*` headers, and passes on WebSocket and event streams without further settings:

```text
example.com {
    reverse_proxy 127.0.0.1:8698
}
```

## Client address and scheme

Behind a proxy, `req.remote_addr()` is the address of the proxy, also in the output of `Logger`, and `req.scheme()` is `http`.

- For limits per client, use `TrustedProxyIssuer` with the addresses of your proxies, see [Rate limiting](/guide/features/rate-limiter). It accepts single addresses, not ranges, so give a proxy in a container network a fixed address.
- Nginx appends the client to an `X-Forwarded-For` header that the client may have sent. The first address in the header is therefore not trustworthy; the last one is, if there is one proxy.
- For redirects to HTTPS, see [Force HTTPS](/guide/features/force-https).
- The headers mean nothing if clients can also reach the application directly. Listen on `127.0.0.1` or block the port in the firewall.

## systemd

Save this as `/etc/systemd/system/app.service`:

```ini
[Unit]
Description=Salvo application
Wants=network-online.target
After=network-online.target

[Service]
ExecStart=/usr/local/bin/app
Environment=LISTEN_ADDR=127.0.0.1:8698
Environment=RUST_LOG=info
EnvironmentFile=-/etc/app/env
DynamicUser=yes
StateDirectory=app
Restart=on-failure
TimeoutStopSec=30
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now app
journalctl -u app -f
```

- Put secrets such as `DATABASE_URL` into `/etc/app/env`, readable only by root.
- `DynamicUser` runs the program as a user without rights. It can write only to `/var/lib/app`, which `StateDirectory` creates, and to its own temporary directory.
- Each connection uses a file descriptor. `LimitNOFILE` raises the limit.
- To listen on port 80 or 443 without a proxy, add `AmbientCapabilities=CAP_NET_BIND_SERVICE`.

## Health checks

`/health` in the example says that the process is running. Use it to decide about a restart. Do not query the database there, because a restart does not repair the database.

To decide whether an instance should receive requests, add a second route that checks what the application depends on and answers 503 if it is missing:

```rust
use std::time::Duration;

use salvo::prelude::*;
use sqlx::PgPool;

#[handler]
async fn ready(depot: &mut Depot) -> StatusCode {
    let Ok(pool) = depot.get_typed::<PgPool>() else {
        return StatusCode::INTERNAL_SERVER_ERROR;
    };
    let check = sqlx::query("SELECT 1").execute(pool);
    match tokio::time::timeout(Duration::from_secs(2), check).await {
        Ok(Ok(_)) => StatusCode::NO_CONTENT,
        _ => StatusCode::SERVICE_UNAVAILABLE,
    }
}
```

The distroless image has no `curl` for a Docker `HEALTHCHECK`. Let the load balancer or orchestrator send the request.

## Checklist

| Topic | What to do |
| --- | --- |
| TLS | Let the proxy handle it, or use [rustls or ACME](/guide/topics/tls-and-http3) |
| Shutdown | Handle SIGTERM with a time limit, see [Graceful shutdown](/guide/topics/graceful-shutdown) |
| Slow clients | Set [connection timeouts](/guide/concepts/server#connection-timeouts), in particular without a proxy |
| Slow handlers | Add a [timeout](/guide/features/timeout) |
| Large requests | Set a [size limit](/guide/features/size-limiter) |
| Too many requests | Add a [rate limit](/guide/features/rate-limiter) and a [concurrency limit](/guide/features/concurrency-limiter) |
| Panics | Answer 500 instead of closing the connection with [Catch panics](/guide/features/catch-panic) |
| Error messages | Log causes, do not send them to clients, see [Error handling](/guide/topics/handle-error) |
| Observability | [Logging](/guide/features/logging), [request IDs](/guide/features/request-id), [OpenTelemetry](/guide/features/open-telemetry) |
| Response size | Turn on [compression](/guide/features/compression) in Salvo or in the proxy, not in both |
| Database | Apply migrations and set the pool size, see [Databases](/guide/topics/working-with-database) |

## Related

- [Server and listeners](/guide/concepts/server)
- [Graceful shutdown](/guide/topics/graceful-shutdown)
- [TLS and HTTP/3](/guide/topics/tls-and-http3)
- [Example: graceful-shutdown](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/graceful-shutdown)
