---
title: 超时
description: 取消执行时间过长的 Handler 并返回 503，以及给比 Handler 活得更久的流式响应设置期限。
---

# 超时

如果 Handler 在指定时间内没有执行完，`Timeout` 会取消它并返回 `503 Service Unavailable`。这样数据库或上游变慢时，请求不会一直挂着。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["timeout"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "time"] }
```

## 示例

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

## 修改错误响应

```rust
let hoop = Timeout::new(Duration::from_secs(2))
    .error(|| StatusError::gateway_timeout().brief("The payment provider did not answer."));
let router = Router::with_path("pay").hoop(hoop).post(pay);
```

不要用 `408 Request Timeout`，浏览器遇到它可能会自动重发请求。

## 设置不同的期限

嵌套的超时会同时生效，以最短的为准。要给某个路由更长的时间，就不要把它放在期限短的 Router 下面：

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

## 限制流式响应

Handler 返回后期限就结束了，之后以流的形式发送的内容不会被截断，比如下载或[服务器推送事件](/guide/features/sse)。需要限制时，在流本身上设置，这里用的是 `futures-util` 的 `take_until`：

```rust
use futures_util::StreamExt;

#[handler]
async fn download(res: &mut Response) {
    let deadline = tokio::time::sleep(Duration::from_secs(60));
    res.stream(report_chunks().take_until(deadline));
}
```

这时状态码已经发出，客户端看到的是提前结束的响应体，而不是 `503`。

## 行为说明

- 超时后，Handler 的 future 会在当前的 `.await` 处被丢弃，后面的代码不再执行。还没提交的 `sqlx` 事务会随之回滚。
- 已经发生的事情不会撤销，例如发出的邮件、提交的写入。用 `tokio::spawn` 或 `spawn_blocking` 启动的任务会继续运行。
- 没有 `.await`、一直占着线程的代码无法打断，要等它让出执行权后超时才生效。
- 期限覆盖 `Timeout` 之后的 hoop 和 Handler，包括读取请求体的时间。在它之前添加的 hoop 和 [Catcher](/guide/concepts/catcher) 不受限制。
- 已经设置的响应头会保留，但 `Set-Cookie`、`Location`、`ETag` 和描述响应体的头除外。在 HTTP/1.1 上，响应会带 `Connection: close`。
- 已经升级的 [WebSocket](/guide/features/websocket) 不受影响。
- 慢客户端是另一回事：TLS 握手、请求头、空闲连接和写阻塞的时限由 [Server](/guide/concepts/server) 设置。

## 相关内容

- [Server](/guide/concepts/server)
- [并发限制](/guide/features/concurrency-limiter)
- [示例：timeout](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/timeout)
