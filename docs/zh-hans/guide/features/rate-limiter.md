---
title: 限流
description: 按 IP、用户或 API Key 限制一段时间内的请求次数，支持固定窗口、滑动窗口和按用户区分的配额。
---

# 限流

`RateLimiter` 按客户端统计请求次数，配额用完后返回 `429 Too Many Requests`。它适合防止暴力猜密码和抓取，或者落实 API 套餐的调用上限。如果要限制的是同时处理的请求数，请用[并发限制](/guide/features/concurrency-limiter)。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["rate-limiter"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

每个客户端 IP 每分钟两次请求：

```rust
use salvo::prelude::*;
use salvo::rate_limiter::{BasicQuota, FixedGuard, MokaStore, RateLimiter, RemoteIpIssuer};

#[handler]
async fn hello() -> &'static str {
    "Hello"
}

#[tokio::main]
async fn main() {
    let limiter = RateLimiter::new(
        FixedGuard::new(),
        MokaStore::new(),
        RemoteIpIssuer,
        BasicQuota::per_minute(2),
    )
    .add_headers(true);
    let router = Router::new().hoop(limiter).get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
for i in 1 2 3; do curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8698; done
# 200
# 200
# 429
```

`RateLimiter::new` 接收四个部分：

| 部分 | 决定什么 | 内置实现 |
| --- | --- | --- |
| Guard | 怎么计数 | `FixedGuard`、`SlidingGuard` |
| Store | 计数存在哪里 | `MokaStore`（内存） |
| Issuer | 请求算在谁头上 | `RemoteIpIssuer`、`TrustedProxyIssuer`，或任意闭包 |
| Quota | 允许多少次 | `BasicQuota`、`CelledQuota`，或自己实现的 `QuotaGetter` |

## 选择窗口算法

| Guard | 配额类型 | 行为 |
| --- | --- | --- |
| `FixedGuard` | `BasicQuota` | 窗口从客户端的第一个请求开始，到期后重置。在重置前后，客户端最多能连续发出两倍于上限的请求。 |
| `SlidingGuard` | `CelledQuota` | 把周期分成若干格，统计最近一个周期内的请求。重置时没有突发，代价是每个客户端按格数占用内存。 |

```rust
use salvo::rate_limiter::{CelledQuota, MokaStore, RateLimiter, RemoteIpIssuer, SlidingGuard};

// 任意 60 秒内最多 60 次请求，分成 6 格，每格 10 秒。
let limiter = RateLimiter::new(
    SlidingGuard::new(),
    MokaStore::new(),
    RemoteIpIssuer,
    CelledQuota::per_minute(60, 6),
);
let router = Router::new().hoop(limiter).get(hello);
```

两种配额类型都有 `per_second`、`per_minute`、`per_hour`，以及指定倍数的 `set_seconds`、`set_minutes`、`set_hours`：`BasicQuota::set_minutes(100, 15)` 表示 15 分钟内 100 次。`CelledQuota` 的第二个参数是格数：`CelledQuota::set_minutes(100, 15, 15)`。

## 在反向代理后面按 IP 限流

服务器前面有 Nginx 或负载均衡时，`RemoteIpIssuer` 拿到的是代理的地址，所有客户端会共用一份配额。`TrustedProxyIssuer` 会读取 `X-Forwarded-For`，没有时读取 `X-Real-IP`，但只在连接来自你列出的代理时才这样做：

```rust
use std::net::Ipv4Addr;

use salvo::rate_limiter::{BasicQuota, FixedGuard, MokaStore, RateLimiter, TrustedProxyIssuer};

let limiter = RateLimiter::new(
    FixedGuard::new(),
    MokaStore::new(),
    TrustedProxyIssuer::new([Ipv4Addr::new(10, 0, 0, 5), Ipv4Addr::new(10, 0, 0, 6)]),
    BasicQuota::per_minute(100),
);
let router = Router::new().hoop(limiter).get(hello);
```

它从右往左读 `X-Forwarded-For`，取第一个不是可信代理的地址，所以客户端自己在请求头里写的值不起作用。链路上的每个代理都要列出来。请求头格式不对时，使用连接的地址。

## 按用户或 API Key 限流

Issuer 可以是一个闭包，返回计数用的键。把限流器放在认证 hoop 之后，这时用户信息已经在 [Depot](/guide/concepts/depot) 里了：

```rust
use salvo::rate_limiter::{BasicQuota, FixedGuard, MokaStore, RateLimiter};

let limiter = RateLimiter::new(
    FixedGuard::new(),
    MokaStore::new(),
    |_req: &mut Request, depot: &Depot| depot.get::<String>("user_id").ok().cloned(),
    BasicQuota::per_minute(100),
);
let router = Router::with_hoop(authenticate).hoop(limiter).get(hello);
```

返回 `None` 时请求会被拒绝，状态码是 `400 Bad Request`，而不是放行。不要按客户端可以随意更改的请求头计数，比如还没有校验过的 API Key。需要异步查询时，实现 `RateIssuer` trait。

## 给不同用户不同的配额

为 Issuer 的键类型实现 `QuotaGetter`，再用它代替配额传入：

```rust
use std::borrow::Borrow;
use std::collections::HashMap;
use std::convert::Infallible;
use std::hash::Hash;
use std::sync::{Arc, RwLock};

use salvo::rate_limiter::{BasicQuota, QuotaGetter};

// 不要派生 Clone：所有 Clone 类型都已经实现了 QuotaGetter。
struct UserQuotas(Arc<RwLock<HashMap<String, BasicQuota>>>);

impl QuotaGetter<String> for UserQuotas {
    type Quota = BasicQuota;
    type Error = Infallible;

    async fn get<Q>(&self, user_id: &Q) -> Result<Self::Quota, Self::Error>
    where
        String: Borrow<Q>,
        Q: Hash + Eq + Sync,
    {
        let quotas = self.0.read().expect("quota lock poisoned");
        let quota = quotas.get(user_id).cloned();
        Ok(quota.unwrap_or(BasicQuota::per_minute(60)))
    }
}
```

`get` 收到的键是泛型 `&Q`，只能拿它去 map 里查，不能读出内容，所以没法在这里为每个请求查一次数据库。做法是启动时把配额加载到 map 中，套餐变化时更新它。返回 `Err` 会得到 `500 Internal Server Error`，因此未知用户应返回默认配额。

## 放行部分请求

```rust
use salvo::rate_limiter::{BasicQuota, FixedGuard, MokaStore, RateLimiter, RemoteIpIssuer};

let limiter = RateLimiter::new(
    FixedGuard::new(),
    MokaStore::new(),
    RemoteIpIssuer,
    BasicQuota::per_minute(100),
)
.skipper(|req: &mut Request, _depot: &Depot| req.uri().path() == "/health");
let router = Router::new().hoop(limiter).get(hello);
```

## 修改 429 响应

限流器只设置状态码，不写 body，所以响应内容由 [Catcher](/guide/concepts/catcher) 按客户端接受的格式生成。要返回自己的内容，就添加一个 catcher hoop：

```rust
use salvo::catcher::Catcher;

#[handler]
async fn too_many_requests(res: &mut Response, ctrl: &mut FlowCtrl) {
    if res.status_code == Some(StatusCode::TOO_MANY_REQUESTS) {
        res.render(Text::Json(r#"{"error":"Try again later."}"#));
        ctrl.skip_rest();
    }
}

fn service(router: Router) -> Service {
    Service::new(router).catcher(Catcher::default().hoop(too_many_requests))
}
```

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `add_headers(bool)` | `false` | 在每个被计数的响应里带上下面的响应头，包括 429 响应 |
| `skipper(f)` | 无 | `f` 返回 `true` 的请求既不计数也不限制 |
| `MokaStore::new()` | 100,000 个键，闲置 1 小时 | 存满后淘汰最不常用的键 |
| `MokaStore::with_capacity_and_time_to_idle(n, d)` | | 同时设置这两个值 |

| 响应头 | 值 |
| --- | --- |
| `X-RateLimit-Limit` | 周期内允许的请求数 |
| `X-RateLimit-Remaining` | 剩余次数 |
| `X-RateLimit-Reset` | 窗口重置的时间，Unix 时间戳（秒） |

不会发送 `Retry-After`。

## 行为说明

- 被拒绝的请求不会再经过后面的 hoop 和 Handler，也不计入次数。所以一直重试的客户端在窗口重置后就能通过。
- 一个 `RateLimiter` 对它下面的所有路由共用计数，键里不包含路径。登录接口应该单独挂一个更严格的限流器。
- 挂在 `Router` 上时，只统计匹配到路由的请求。要把 `404` 也算进去，请用 `Service::new(router).hoop(limiter)`。
- `MokaStore` 在进程内存里。重启后计数清零，多台服务器各算各的。要用 Redis 之类的共享存储，请实现 `RateStore`，其中的 `verify_guard` 必须原子地完成读取、检查和保存。
- 上限设为 `0` 时按 `1` 处理。
- 某个键的配额发生变化时，它的计数会重新开始。
- 使用 Unix socket 时 `RemoteIpIssuer` 取不到 IP，请求会得到 `400`。

## 相关内容

- [并发限制](/guide/features/concurrency-limiter)
- [Catcher](/guide/concepts/catcher)
- [示例：rate-limiter-static](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/rate-limiter-static)
- [示例：rate-limiter-dynamic](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/rate-limiter-dynamic)
