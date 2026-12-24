---
title: 并发限制
description: 限制一个路由同时处理的请求数，超出的请求返回 429，也可以把响应体的发送时间算进去。
---

# 并发限制

`max_concurrency(n)` 最多允许 `n` 个请求同时执行，多出来的请求立即返回 `429 Too Many Requests`。它适合保护占用大量内存或 CPU 的路由，以及连接数有限的上游服务。如果要限制的是一段时间内的请求次数，请用[限流](/guide/features/rate-limiter)。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["concurrency-limiter"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "time"] }
```

## 示例

```rust
use std::time::Duration;

use salvo::prelude::*;

#[handler]
async fn render_report() -> &'static str {
    tokio::time::sleep(Duration::from_secs(5)).await;
    "report"
}

#[handler]
async fn health() -> &'static str {
    "ok"
}

#[tokio::main]
async fn main() {
    let router = Router::new()
        .push(Router::with_path("health").get(health))
        .push(
            Router::with_path("report")
                .hoop(max_concurrency(1))
                .get(render_report),
        );

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/report &
curl -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8698/report
# 429
```

## 把响应体也算进去

默认情况下，Handler 一返回，请求就释放名额。但流式响应这时还没有发完，比如代理的下载或[服务器推送事件](/guide/features/sse)。`include_body(true)` 会把名额保留到响应体全部产生、出错，或者因客户端断开而被丢弃为止：

```rust
let router = Router::with_path("report")
    .hoop(max_concurrency(32).include_body(true))
    .get(render_report);
```

会替换响应体的中间件（例如压缩）要放在它后面。

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `max_concurrency(n)` | | 允许同时执行的请求数 |
| `include_body(bool)` | `false` | 名额保留到响应体结束 |

## 行为说明

- 没有排队。拿不到名额的请求马上得到 `429`，后面的 hoop 和 Handler 都不执行。响应内容由 [Catcher](/guide/concepts/catcher) 生成，其中包含 `max concurrency reached`。
- 这个 hoop 下面的所有路由共用 `n` 个名额，不区分客户端。每调用一次 `max_concurrency` 就有一个独立的计数，要分别限制各个路由，就给每个路由各调用一次。
- Handler panic 或者被[超时](/guide/features/timeout)取消时，名额同样会释放。
- WebSocket 的 Handler 在连接升级后就返回了，所以 socket 打开期间不占名额，`include_body` 也一样。要限制打开的连接数，请用 `Server::max_connections`。
- 计数只在当前进程内有效，多台服务器各自允许 `n` 个请求。

## 相关内容

- [限流](/guide/features/rate-limiter)
- [超时](/guide/features/timeout)
- [Server](/guide/concepts/server)
- [示例：concurrency-limiter](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/concurrency-limiter)
