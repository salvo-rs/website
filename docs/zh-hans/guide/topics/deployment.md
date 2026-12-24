---
title: 部署
description: 构建发布版程序或 Docker 镜像，让 Salvo 运行在 Nginx、Caddy 之后或作为 systemd 服务运行，并检查生产环境的重要设置。
---

# 部署

Salvo 应用是一个自带 HTTP 服务器的可执行文件，既可以直接面向互联网，也可以运行在反向代理之后。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["logging"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "signal"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter"] }
```

## 示例

这个程序从环境变量读取监听地址和日志级别，响应健康检查，并在退出之前处理完正在运行的请求：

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

| 变量 | 示例 | 含义 |
| --- | --- | --- |
| `LISTEN_ADDR` | `127.0.0.1:8698` | 监听地址。`127.0.0.1` 只接受本机的连接，适合前面有本机代理的情况。在容器中请使用 `0.0.0.0` |
| `RUST_LOG` | `info,my_crate=debug` | 日志级别，由 `EnvFilter` 读取 |

Salvo 自己不会从环境变量或配置文件读取地址，变量名由你决定。`/health` 不在带有 `Logger` 的 Router 中，所以健康检查不会写满日志。

## 构建发布版

```bash
cargo build --release --locked
```

生成的程序是 `target/release/<包名>`。要减小体积，在 `Cargo.toml` 中加入：

```toml
[profile.release]
strip = true
lto = "thin"
```

不要设置 `panic = "abort"`。否则 Handler 中的一次 panic 就会结束整个进程，[捕获 panic](/guide/features/catch-panic) 也无法工作。

## Docker

第一阶段编译程序，第二阶段只包含程序和 C 库：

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

把 `target/release/app` 换成你的包名，并在 `.dockerignore` 中列出 `target` 和 `.git`。

```bash
docker build -t app .
docker run --rm -p 127.0.0.1:8698:8698 --stop-timeout 30 app
```

- 最终镜像约 40 MB，以没有 root 权限的用户运行，其中没有 shell 和包管理器。如果需要在镜像中使用调试工具，第二阶段可以改用 `debian:trixie-slim`。
- 两个阶段必须使用同一个 Debian 版本（这里是 13，即 trixie），因为程序需要构建时所用的 C 库版本或更新的版本。
- 程序在运行时读取的文件，例如[静态文件](/guide/features/serve-static)，需要另外用 `COPY` 复制，除非已经嵌入程序。
- `docker stop` 会发送 SIGTERM，并在 10 秒后强制结束进程。`--stop-timeout` 必须大于传给 `stop_graceful` 的时间。

### 用 C 编写的库

| 使用者 | 构建时需要 |
| --- | --- |
| 默认特性 | 不需要 `rust:1-slim-trixie` 之外的任何东西 |
| `rustls`，使用 [aws-lc-rs](https://docs.rs/aws-lc-rs) | C 编译器，`rust:1-slim-trixie` 中已经包含。这个库会成为程序的一部分 |
| `openssl`、`native-tls`，以及包含这两者的 `preset` | 软件包 `pkg-config` 和 `libssl-dev` |

如果构建需要 OpenSSL 却找不到它，会以 `Could not find directory of OpenSSL installation` 报错终止。请在第一阶段安装这些软件包，或者改用 `rustls`。

## 在 Nginx 之后运行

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

- [WebSocket](/guide/features/websocket) 需要 `Upgrade` 和 `Connection` 这两个请求头，缺少时握手会失败。
- `proxy_read_timeout` 是 Nginx 允许的最长静默时间，默认为 60 秒。超过之后，没有数据的 WebSocket 连接和[事件流](/guide/features/sse)会被关闭。
- `client_max_body_size` 默认为 1 MB。更大的上传会直接被 Nginx 以 413 拒绝，不会到达 Salvo。

## 在 Caddy 之后运行

Caddy 会自动为域名获取证书，设置 `X-Forwarded-*` 请求头，并且不需要其他设置就能转发 WebSocket 和事件流：

```text
example.com {
    reverse_proxy 127.0.0.1:8698
}
```

## 客户端地址与协议

在代理之后，`req.remote_addr()` 是代理的地址，`Logger` 输出的也是这个地址，而 `req.scheme()` 是 `http`。

- 要按客户端限流，请使用 `TrustedProxyIssuer` 并传入代理的地址，见[限流](/guide/features/rate-limiter)。它只接受单个地址，不接受地址段，所以应给容器网络中的代理分配固定地址。
- 客户端可能自己发送 `X-Forwarded-For`，Nginx 会把客户端地址追加在它后面。因此第一个地址不可信；只有一层代理时，最后一个地址是可信的。
- 重定向到 HTTPS 的方法见[强制 HTTPS](/guide/features/force-https)。
- 如果客户端也能直接访问应用，这些请求头就没有意义。请监听 `127.0.0.1`，或在防火墙中封锁该端口。

## systemd

把下面的内容保存为 `/etc/systemd/system/app.service`：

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

- 把 `DATABASE_URL` 等机密写入 `/etc/app/env`，并只允许 root 读取。
- `DynamicUser` 让程序以没有特权的用户运行。它只能写入由 `StateDirectory` 创建的 `/var/lib/app` 和自己的临时目录。
- 每个连接占用一个文件描述符，`LimitNOFILE` 可以提高上限。
- 如果没有代理，需要直接监听 80 或 443 端口，请添加 `AmbientCapabilities=CAP_NET_BIND_SERVICE`。

## 健康检查

示例中的 `/health` 表示进程正在运行，可以用来决定是否重启。不要在其中查询数据库，因为重启并不能修复数据库。

要判断一个实例是否应该接收请求，请再添加一个路由，检查应用所依赖的服务，不可用时返回 503：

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

distroless 镜像中没有 `curl`，无法用于 Docker 的 `HEALTHCHECK`。请让负载均衡器或编排系统发送检查请求。

## 检查清单

| 主题 | 要做的事 |
| --- | --- |
| TLS | 交给代理处理，或使用 [rustls 或 ACME](/guide/topics/tls-and-http3) |
| 停机 | 处理 SIGTERM 并设置时限，见[优雅停机](/guide/topics/graceful-shutdown) |
| 慢速客户端 | 设置[连接超时](/guide/concepts/server#连接超时)，没有代理时尤其重要 |
| 慢速 Handler | 添加[超时](/guide/features/timeout) |
| 过大的请求 | 设置[请求体大小限制](/guide/features/size-limiter) |
| 过多的请求 | 添加[限流](/guide/features/rate-limiter)和[并发限制](/guide/features/concurrency-limiter) |
| panic | 用[捕获 panic](/guide/features/catch-panic) 返回 500，而不是关闭连接 |
| 错误信息 | 把原因写入日志，不要发送给客户端，见[错误处理](/guide/topics/handle-error) |
| 可观测性 | [日志](/guide/features/logging)、[请求 ID](/guide/features/request-id)、[OpenTelemetry](/guide/features/open-telemetry) |
| 响应大小 | 在 Salvo 或代理中启用[压缩](/guide/features/compression)，不要两边都启用 |
| 数据库 | 执行迁移并设置连接池大小，见[数据库](/guide/topics/working-with-database) |

## 相关内容

- [Server 与 Listener](/guide/concepts/server)
- [优雅停机](/guide/topics/graceful-shutdown)
- [TLS 与 HTTP/3](/guide/topics/tls-and-http3)
- [示例：graceful-shutdown](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/graceful-shutdown)
