---
title: Server 与 Listener
description: 绑定 TCP 和 Unix socket、同时监听多个地址、限制连接数，以及设置超时和 HTTP 协议参数。
---

# Server 与 Listener

`Listener` 描述一个监听地址，绑定后得到负责接受连接的 `Acceptor`。`Server` 从 Acceptor 读取请求并交给 `Service`；`Service` 由 [Router](/guide/concepts/router) 和对整个应用生效的设置组成。

## 依赖

TCP 属于默认 Feature。Unix socket 需要 `unix`，HTTPS 需要 `rustls`，HTTP/3 需要 `quinn`。

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

下面的服务器同时监听 IPv4 和 IPv6，最多同时处理 10,000 个连接：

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

## 绑定地址

`TcpListener::new` 接受任何实现了 `std::net::ToSocketAddrs` 的值：`"127.0.0.1:8698"`、`("0.0.0.0", 8698)`、`"localhost:8698"` 或 `SocketAddr`。需要接受其他机器的连接时（例如在容器中），使用 `0.0.0.0` 或 `[::]`。

地址无法使用时 `bind` 会 panic，`try_bind` 则返回错误：

```rust
let acceptor = match TcpListener::new(("0.0.0.0", 8698)).try_bind().await {
    Ok(acceptor) => acceptor,
    Err(error) => {
        eprintln!("cannot listen on port 8698: {error}");
        std::process::exit(1);
    }
};
```

端口写 0 时由操作系统选择空闲端口，可以从 Acceptor 读取：

```rust
let acceptor = TcpListener::new("127.0.0.1:0").bind().await;
println!("listening on {}", acceptor.local_addr()?);
```

`server.holdings()` 列出所有已绑定的地址及其协议和 HTTP 版本。服务器启动时会用 `tracing` 以 `info` 级别记录同样的内容。

## 监听多个地址

`join` 把两个 Listener 合并成一个，可以重复调用。它们可以是不同的类型，例如带 TLS 的 TCP 和普通 TCP，或者 QUIC 和 TCP。所有地址使用同一套路由。

```rust
let acceptor = TcpListener::new("127.0.0.1:8698")
    .join(TcpListener::new("127.0.0.1:8699"))
    .join(TcpListener::new("127.0.0.1:8700"))
    .bind()
    .await;
```

地址数量在运行时才能确定时，逐个绑定：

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

不同地址需要不同的路由时，运行多个 Server：

```rust
let public = TcpListener::new("0.0.0.0:8698").bind().await;
let internal = TcpListener::new("127.0.0.1:9090").bind().await;
tokio::join!(
    Server::new(public).serve(Router::new().get(hello)),
    Server::new(internal).serve(Router::with_path("metrics").get(metrics)),
);
```

## Unix socket

`UnixListener` 需要 `unix` Feature，并且只在 Unix 系统上可用。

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

文件已存在时绑定会失败，而服务器停止时不会删除该文件，因此需要先删除旧文件。`owner(uid, gid)` 用来修改 socket 的所有者。

## 使用已经打开的 socket

systemd 传入的 socket，或者用特殊选项创建的 socket，可以直接转换为 Acceptor：

```rust
use salvo::conn::tcp::TcpAcceptor;

let listener = tokio::net::TcpListener::bind("127.0.0.1:8698").await?;
let acceptor = TcpAcceptor::try_from(listener)?;
Server::new(acceptor).serve(Router::new().get(hello)).await;
```

## Service

`serve` 接受 `Router` 或 `Service`。需要修改对所有请求生效的设置时，自己创建 `Service`：

```rust
use salvo::catcher::Catcher;

let service = Service::new(Router::new().get(hello))
    .hoop(log_request)
    .catcher(Catcher::default());
```

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `hoop(m)`、`hoop_when(m, condition)` | 无 | 对所有请求执行的[中间件](/guide/concepts/middleware)，没有匹配到路由时也执行 |
| `catcher(catcher)` | 内置错误页 | 生成错误响应的响应体，见 [Catcher](/guide/concepts/catcher) |
| `reject_dot_segments(true)` | `false` | 路径中含有 `.` 或 `..` 段时返回 400，而不是解析它们 |
| `allowed_media_types(types)` | 全部 | 响应的 `Content-Type` 不在列表中时，替换为 415 |

## Listener 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `TcpListener::nodelay(true)` | `false` | 小数据立即发送（`TCP_NODELAY`），可降低 HTTP/2、SSE 和 WebSocket 的延迟 |
| `TcpListener::ttl(n)` | 操作系统设置 | IP 包的 TTL |
| `TcpListener::backlog(n)`、`UnixListener::backlog(n)` | 操作系统设置 | 等待接受的连接队列长度，需要 `socket2` Feature |
| `UnixListener::permissions(p)`、`owner(uid, gid)` | 进程默认值 | socket 文件的权限和所有者 |

由 `TcpListener` 创建的 TLS Listener 同样会使用这些选项。

## Server 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `max_connections(n)` | 不限制 | 已有 `n` 个连接时停止接受新连接，新连接在操作系统的队列中等待。打开的 WebSocket 也算一个连接 |
| `fuse_config(config)` | `FuseConfig::default()` | 连接超时，见下文 |
| `fuse_policy(closure)` | | 为每个连接单独选择超时，或拒绝该连接 |
| `disable_fuse()` | | 取消所有连接超时 |
| `http1_mut()`、`http2_mut()`、`quinn_mut()` | | HTTP 实现的参数 |
| `handle()` | | 用来停止服务器的句柄，见[优雅停机](/guide/topics/graceful-shutdown) |

```rust
let acceptor = TcpListener::new("127.0.0.1:8698").nodelay(true).bind().await;
let mut server = Server::new(acceptor);
server.http1_mut().max_buf_size(64 * 1024);
server.http2_mut().max_concurrent_streams(100);
server.serve(Router::new().get(hello)).await;
```

## 连接超时

`FuseConfig` 会关闭没有进展的连接，防止客户端恶意占用连接。

| 超时 | 默认值 | `FuseConfig::strict()` |
| --- | --- | --- |
| `with_tls_handshake_timeout` | 10 秒 | 10 秒 |
| `with_http1_header_timeout`：读取 HTTP/1 请求头 | 30 秒 | 30 秒 |
| `with_connection_idle_timeout`：没有任何读写 | 无 | 30 秒 |
| `with_write_stall_timeout`：写操作迟迟不能完成 | 无 | 30 秒 |
| `with_request_body_timeout`：请求体两部分数据之间的间隔 | 无 | 60 秒 |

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

- 空闲超时也会关闭长时间没有数据的 SSE 流和长轮询。WebSocket 连接不受影响。
- 空闲超时和写超时对 HTTP/3 不生效。
- `with_http1_header_timeout` 优先于 `http1_mut().header_read_timeout`。
- 需要限制 Handler 的执行时间时，使用[超时](/guide/features/timeout)中间件。

## 行为说明

- `serve` 一直运行到服务器停止，遇到 I/O 错误会 panic；`try_serve` 以 `Result` 返回错误。
- `serve` 返回的 Future 被丢弃时，已打开的连接会被切断。
- 使用 TLS 时由客户端在 HTTP/1.1 和 HTTP/2 之间选择。不使用 TLS 时服务器只支持 HTTP/1.1。`http2-cleartext` Feature 增加不带 TLS 的 HTTP/2，面向一开始就使用 HTTP/2 的客户端，例如代理和 gRPC。
- `accept` 失败时（例如进程打开的文件过多）会记录日志，10 毫秒后重试。

## 相关内容

- [TLS 与 HTTP/3](/guide/topics/tls-and-http3)
- [优雅停机](/guide/topics/graceful-shutdown)
- [部署](/guide/topics/deployment)
- [示例：join-listeners](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/join-listeners)
