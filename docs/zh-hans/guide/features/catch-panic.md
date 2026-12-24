---
title: 捕获 panic
description: 让 Handler 中的 panic 变成 500 响应，而不是断开连接，并把出错位置写入日志。
---

# 捕获 panic

`CatchPanic` 把 Handler 或中间件中的 panic 转换成 `500 Internal Server Error` 响应。没有它，客户端收不到任何响应：在 HTTP/1.1 上连接会直接断开。无论有没有它，服务器都会继续运行。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["catch-panic"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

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

只有在 `CatchPanic` 之后执行的代码才受保护，所以它应该是第一个 hoop。挂在 `Service` 上时，它覆盖所有路由和 Router 上的所有 hoop。要把 [Catcher](/guide/concepts/catcher) 的 hoop 也包括进来，就在那里再加一个：`Catcher::default().hoop(CatchPanic::new())`。

## 记录 panic

`CatchPanic` 会以 error 级别记录 `panic occurred`，其中没有错误信息和位置，也不会把错误信息告诉客户端。Rust 会把这两项输出到 stderr。要让它们进入日志，在 `main` 开头设置 panic hook：

```rust
std::panic::set_hook(Box::new(|info| {
    // 包含错误信息、文件和行号。
    tracing::error!("{info}");
}));
```

这需要 `tracing` 和一个 subscriber，见[日志](/guide/features/logging)。进程中的每个 panic 都会触发这个 hook，不管有没有被捕获。

## 行为说明

- Cargo profile 中设置了 `panic = "abort"` 时，panic 会终止整个进程，`CatchPanic` 无法阻止。服务器程序请保持默认的 `panic = "unwind"`。
- panic 之前设置的响应头会保留，但 `Set-Cookie`、`Location`、`ETag` 和描述响应体的头除外。
- 不在保护范围内的有：用 `tokio::spawn` 启动的任务（panic 表现为 `JoinError`）、发送过程中 panic 的响应流（连接会中断），以及 [WebSocket](/guide/features/websocket) 的回调。
- panic 时处于锁定状态的 `std::sync::Mutex` 会一直是中毒状态，之后的 `lock()` 返回 `Err`。
- 它是应对 bug 的最后一道防线。可以预见的失败请返回 `Result`，见[错误处理](/guide/topics/handle-error)。

## 相关内容

- [错误处理](/guide/topics/handle-error)
- [Catcher](/guide/concepts/catcher)
- [日志](/guide/features/logging)
- [示例：catch-panic](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/catch-panic)
