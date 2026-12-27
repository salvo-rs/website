---
title: 响应缓存
description: 把较慢的 GET 接口的响应在内存中保留一段时间，自定义缓存键、有效期和容量，并了解哪些内容不会被缓存。
---

# 响应缓存

`Cache` 把 Handler 的响应保存在服务器内存里，之后键相同的请求直接返回这份响应，不再执行 Handler。它适合生成成本高、允许稍微过时的页面。如果只是想让浏览器复用已有的副本来节省流量，请用[缓存响应头](/guide/features/caching-headers)。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["cache"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use salvo::cache::{Cache, MokaStore, RequestIssuer};
use salvo::prelude::*;

static RUNS: AtomicU64 = AtomicU64::new(0);

#[handler]
async fn report() -> String {
    let run = RUNS.fetch_add(1, Ordering::Relaxed) + 1;
    format!("handler ran {run} time(s)\n")
}

#[tokio::main]
async fn main() {
    let cache = Cache::new(
        MokaStore::builder()
            .time_to_live(Duration::from_secs(10))
            .build(),
        RequestIssuer::default(),
    );
    let router = Router::with_path("report").hoop(cache).get(report);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/report
# handler ran 1 time(s)
curl http://127.0.0.1:8698/report
# handler ran 1 time(s)
```

## 设置有效期和容量

`MokaStore` 通过 builder 配置：

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `time_to_live(d)` | 无 | 条目存入后经过这段时间过期 |
| `time_to_idle(d)` | 无 | 条目这么久没有被读取就过期 |
| `max_capacity(n)` | `10_000` | 最多保存的条目数；设置了 weigher 时是总权重 |
| `weigher(f)` | 无 | 返回一个条目的大小 |

不设置 `time_to_live` 的话，条目会一直留到存满为止。没有删除单个条目的方法，所以要选一个能接受的有效期。如果要限制的是内存而不是条目数，就按大小计算权重：

```rust
use salvo::cache::{CachedBody, MokaStore};

// 缓存的响应体总共不超过 64 MiB。
let store = MokaStore::<String>::builder()
    .time_to_live(Duration::from_secs(60))
    .weigher(|_key, entry| {
        let size = match entry.body() {
            CachedBody::Once(bytes) => bytes.len(),
            CachedBody::Chunks(chunks) => chunks.iter().map(|chunk| chunk.len()).sum(),
            _ => 0,
        };
        u32::try_from(size).unwrap_or(u32::MAX)
    })
    .max_capacity(64 * 1024 * 1024)
    .build();
```

## 选择缓存键

`RequestIssuer` 用 scheme、主机、路径、查询参数和请求方法组成键。每一部分都可以关掉，例如 `RequestIssuer::new().use_query(false)` 会忽略查询参数。也可以用闭包生成任意的键，返回 `None` 的请求不缓存。下面的键由路径、查询参数和语言组成；如果服务器响应多个主机名，还要加上主机：

```rust
use salvo::cache::{Cache, MokaStore};

let cache = Cache::new(
    MokaStore::builder()
        .time_to_live(Duration::from_secs(60))
        .build(),
    |req: &mut Request, _depot: &Depot| {
        let language = req.header::<String>("accept-language").unwrap_or_default();
        Some(format!("{} {language}", req.uri()))
    },
);
let router = Router::with_path("report").hoop(cache).get(report);
```

## 按用户缓存

带 `Cookie` 或 `Authorization` 的请求会绕过缓存，这样用户不会拿到别人的页面。如果这类请求也要缓存，就把用户放进键里，并调用 `cache_private(true)`：

```rust
use salvo::cache::{Cache, MokaStore};

let cache = Cache::new(
    MokaStore::builder()
        .time_to_live(Duration::from_secs(60))
        .build(),
    |req: &mut Request, depot: &Depot| {
        let user_id = depot.get::<String>("user_id").ok()?;
        Some(format!("{user_id} {}", req.uri()))
    },
)
.cache_private(true);
let router = Router::with_hoop(authenticate).hoop(cache).get(report);
```

:::warning
缓存只认识 `Cookie` 和 `Authorization`。如果用别的方式区分用户，例如 `X-Api-Key` 请求头或客户端 IP，键里就必须包含它，否则用户会看到彼此的数据。
:::

## 跳过部分请求

默认只缓存 `GET`。`skipper` 会替换这条规则，所以自己写的 skipper 也要检查请求方法：

```rust
use salvo::cache::{Cache, MokaStore, RequestIssuer};
use salvo::http::Method;

let cache = Cache::new(MokaStore::new(1000), RequestIssuer::default()).skipper(
    |req: &mut Request, _depot: &Depot| {
        req.method() != Method::GET || req.uri().path().starts_with("/admin")
    },
);
let router = Router::new().hoop(cache).get(report);
```

## 哪些内容不缓存

| | 绕过缓存的情况 |
| --- | --- |
| 请求 | `Cookie`、`Authorization`（除非开启 `cache_private`）；`Range`；`If-None-Match`、`If-Modified-Since` 等条件请求头；`Cache-Control` 含 `no-cache`、`no-store`、`max-age` 或 `min-fresh`；`Pragma: no-cache` |
| 响应 | 2xx 以外的状态码，以及 `206`；流式响应体，如大文件和[服务器推送事件](/guide/features/sse)；`Set-Cookie` 或 `Cache-Control: private`（除非开启 `cache_private`）；修改了 cookie jar；`Cache-Control: no-store` 或 `no-cache`；`Vary` |

绕过缓存的请求会执行 Handler，但不会更新已有的条目。浏览器刷新页面时会发送 `max-age=0` 或 `no-cache`，所以总是绕过缓存，测试时请用 `curl`。

## 与其他中间件的顺序

- [压缩](/guide/features/compression)要加在缓存**之前**。放在缓存里面时，它会加上 `Vary` 响应头，结果什么都不会被缓存。
- 如果缓存之前的 hoop 给每个请求设置不同的响应头，例如 [`RequestId`](/guide/features/request-id) 或开启了 `add_headers(true)` 的限流器，缓存就永远不会命中。这类响应头要在 `ctrl.call_next` 之后设置，或者不要把这样的 hoop 用在需要缓存的路由上。
- 缓存之前的 hoop 每个请求都会执行，之后的 hoop 和 Handler 只在未命中时执行。认证要放在缓存之前。

## 行为说明

- 保存的内容包括状态码、响应头和响应体。命中时没有任何响应头标记，也不会添加 `Age` 或 `Cache-Control`。
- 多个请求同时未命中同一个键时，只有一个会执行 Handler，其他的等待它的结果。最多同时跟踪 1024 个键，可以用 `max_in_flight(n)` 修改，`0` 表示关闭。
- 缓存属于当前进程，重启后为空。需要共享存储时，请实现 `CacheStore`。

## 相关内容

- [缓存响应头](/guide/features/caching-headers)
- [压缩](/guide/features/compression)
- [示例：cache-simple](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/cache-simple)
