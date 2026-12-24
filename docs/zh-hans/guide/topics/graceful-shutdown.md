---
title: 优雅停机
description: 收到 Ctrl+C 或 SIGTERM 后停止服务器，让进行中的请求在限定时间内完成，并了解已打开连接的处理方式。
---

# 优雅停机

`ServerHandle` 用来停止正在运行的服务器。优雅停机会等待进行中的请求完成，部署或重启时不会切断它们。

## 依赖

`ServerHandle` 属于 `server-handle` Feature，默认已启用。Tokio 需要 `signal`：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread", "signal", "time"] }
```

## 示例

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

执行 `curl http://127.0.0.1:8698`，在它等待时到服务器所在的终端按 Ctrl+C。`curl` 仍会输出 `done`，之后服务器才退出。

除了 Ctrl+C，还要处理 SIGTERM：systemd、Docker 和 Kubernetes 发送的都是这个信号。

## 停止方法

| 方法 | 作用 |
| --- | --- |
| `handle.stop_graceful(Duration::from_secs(20))` | 最多等待进行中的请求 20 秒，然后关闭剩余的连接 |
| `handle.stop_graceful(None)` | 一直等到全部完成 |
| `handle.stop_forceful()` | 立即关闭所有连接，也可以中止还在等待的优雅停机 |

`Server` 也有同样的方法，但 `serve` 会消费 Server，所以要先取得 handle。`ServerHandle` 可以克隆，能在任意任务中使用，包括在 Handler 里。

## 最后一个请求结束后清理资源

所有连接关闭后 `serve` 才返回，之后的代码可以释放 Handler 使用过的资源：

```rust
let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
let server = Server::new(acceptor);
let handle = server.handle();
tokio::spawn(async move {
    shutdown_signal().await;
    handle.stop_graceful(std::time::Duration::from_secs(20));
});
server.serve(Router::new().get(hello)).await;

// 在这里关闭数据库连接池、写完日志并发送最后的指标。
```

## 已打开的连接如何处理

| 连接 | 调用 `stop_graceful` 之后 |
| --- | --- |
| HTTP/1.1，正在等待下一个请求 | 立即关闭 |
| HTTP/1.1，请求进行中 | 响应带上 `connection: close` 发送，然后关闭连接 |
| HTTP/2 和 HTTP/3 | 通知客户端不要再打开新的流（GOAWAY），已打开的流继续完成 |
| WebSocket 等已升级的连接 | 保持打开，直到 Handler 结束 |
| 新连接 | 不再处理 |

- SSE、耗时的下载和 WebSocket 会话都算进行中的请求。使用 `stop_graceful(None)` 时，只要还有一个事件流没有关闭，服务器就不会退出。请设置时限，或者在收到信号时由代码主动结束这些流。
- 等待期间监听 socket 仍然打开。这时连接进来的客户端得不到响应，服务器退出时连接会被重置。停机之前请先把实例从负载均衡中摘除。
- 时限要短于进程管理器强制结束进程之前的等待时间：未另行配置时，`docker stop` 是 10 秒，Kubernetes 是 30 秒。
- 如果 `serve` 返回的 Future 被丢弃（例如被 `tokio::select!` 取消），进行中的请求会被切断。请改用 handle。
- 用 `tokio::spawn` 启动的任务不受跟踪，需要在 `serve` 返回后自行等待。

## 相关内容

- [Server 与 Listener](/guide/concepts/server)
- [部署](/guide/topics/deployment)
- [ServerHandle 的 API 文档](https://docs.rs/salvo/2.0.0-rc.3/salvo/server/struct.ServerHandle.html)
- [示例：graceful-shutdown](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/graceful-shutdown)
