---
title: 中间件
description: 用 Handler 编写中间件，在其他 Handler 前后执行代码、终止请求，并了解 Salvo 何时会跳过后续 Handler。
---

# 中间件

中间件就是用 `hoop` 而不是 `get`、`post` 添加的 [Handler](/guide/concepts/handler)。它在路由的 Handler 之前执行，也可以在其后继续执行代码、修改响应，或者终止请求。

## 依赖

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

`log_duration` 包裹所有路由。`require_token` 保护 `/account`，并把用户信息传给后面的 Handler。

```rust
use std::time::Instant;

use salvo::prelude::*;

#[derive(Clone)]
struct User {
    name: String,
}

#[handler]
async fn log_duration(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    let start = Instant::now();
    ctrl.call_next(req, depot, res).await;
    println!("{} {} took {:?}", req.method(), req.uri().path(), start.elapsed());
}

#[handler]
async fn require_token(req: &mut Request, depot: &mut Depot) -> Result<(), StatusError> {
    match req.header::<String>("authorization").as_deref() {
        Some("Bearer secret") => {
            depot.insert_typed(User {
                name: "Ann".to_owned(),
            });
            Ok(())
        }
        _ => Err(StatusError::unauthorized()),
    }
}

#[handler]
async fn show_account(depot: &mut Depot) -> Result<String, StatusError> {
    let user = depot
        .get_typed::<User>()
        .map_err(|_| StatusError::internal_server_error())?;
    Ok(format!("account of {}", user.name))
}

#[handler]
async fn home() -> &'static str {
    "home"
}

#[tokio::main]
async fn main() {
    let router = Router::new()
        .hoop(log_duration)
        .get(home)
        .push(
            Router::with_path("account")
                .hoop(require_token)
                .get(show_account),
        );

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -i http://127.0.0.1:8698/account
# HTTP/1.1 401 Unauthorized
curl http://127.0.0.1:8698/account -H 'Authorization: Bearer secret'
# account of Ann
```

## 执行顺序

Salvo 为每个请求组成一条 Handler 链：先是 `Service` 上的中间件，然后是从根 Router 到匹配的 Router 上的中间件，按添加顺序排列，最后是路由的 Handler。

中间件有两种写法：

- 不调用 `call_next` 就返回，例如 `require_token`。它返回后，下一个 Handler 会自动执行。校验和准备数据用这种写法就够了。
- 调用 `ctrl.call_next(req, depot, res).await`，例如 `log_duration`。链上剩余的 Handler 都在这次调用中执行，之后的代码可以看到完成的响应。

```mermaid
sequenceDiagram
    participant L as log_duration
    participant T as require_token
    participant H as show_account
    L->>T: call_next
    T->>H: 返回后继续执行
    H-->>L: call_next 返回
```

有两个这样的包裹式中间件 `a` 和 `b` 时，顺序是：`a` 前半段、`b` 前半段、Handler、`b` 后半段、`a` 后半段。

## 在哪里添加中间件

| 调用 | 作用范围 |
| --- | --- |
| `Service::new(router).hoop(m)` | 所有请求，包括最终返回 404 或 405 的请求 |
| `router.hoop(m)` | 匹配到该 Router 或其子级的请求，与 `hoop` 在链式调用中的位置无关 |
| `handler.hoop(m)` | 只作用于该 Handler |

三者都有带条件的 `hoop_when`。条件不成立时跳过该中间件，继续执行后面的 Handler：

```rust
let service = Service::new(Router::new().get(home)).hoop_when(log_duration, |req, _depot| {
    req.normalized_path().as_deref() != Some("/health")
});
```

## 终止 Handler 链

出现以下情况时，还没执行的 Handler 会被跳过：

1. 响应状态码是 3xx、4xx 或 5xx。因此中间件返回 `Err(StatusError)` 或 `Redirect` 就足以拦下请求。
2. 某个 Handler 设置了 2xx 状态码，并且没有调用 `call_next` 就返回了。
3. 某个 Handler 调用了 `ctrl.skip_rest()` 或 `ctrl.cease()`。

只写响应体或响应头、不设置状态码，不会终止执行。要在中间件里直接给出响应，请设置状态码或调用 `skip_rest`：

```rust
#[handler]
async fn answer_health_check(req: &mut Request, res: &mut Response, ctrl: &mut FlowCtrl) {
    if req.uri().path() == "/health" {
        res.render("ok");
        ctrl.skip_rest();
    }
}
```

:::warning
在中间件里提前设置成功状态码，也会让请求在这里结束，响应体为空。如果设置后还要继续，请接着调用 `ctrl.call_next(req, depot, res).await`，或者在 `call_next` 返回之后再设置。
:::

跳过只影响尚未开始的 Handler。正在等待 `call_next` 的中间件仍会执行后面的代码，所以它也能看到错误响应。

## FlowCtrl 的方法

| 方法 | 作用 |
| --- | --- |
| `call_next(req, depot, res).await` | 执行链上剩余的 Handler；没有可执行的 Handler 时返回 `false` |
| `skip_rest()` | 跳过尚未执行的 Handler |
| `cease()` | 同上，并让 `is_ceased()` 变为 `true` |
| `is_ceased()` | 是否调用过 `cease`。包裹式中间件可以在 `call_next` 之后检查它，决定是否不再改动响应 |
| `has_next()` | 后面是否还有 Handler |
| `is_catching()` | 当前是否在 [Catcher](/guide/concepts/catcher) 中执行 |
| `conn()` | 当前连接的 `ConnCtrl` |

## 修改响应

`call_next` 之后的代码可以读取状态码、修改响应头：

```rust
use salvo::http::header::{CACHE_CONTROL, HeaderValue};

#[handler]
async fn no_store(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    ctrl.call_next(req, depot, res).await;
    if res.status_code.is_some_and(|status| status.is_success()) {
        res.headers_mut()
            .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
}
```

如果 Handler 没有设置状态码，此时 `res.status_code` 是 `Some(200)`。错误响应的响应体此时还没有生成，Catcher 会在所有中间件结束之后才写入。

## 可配置的中间件

中间件需要配置时，用结构体实现：

```rust
use std::collections::HashSet;

struct RequireUser {
    names: HashSet<String>,
}

#[handler]
impl RequireUser {
    async fn handle(&self, depot: &mut Depot) -> Result<(), StatusError> {
        match depot.get_typed::<User>() {
            Ok(user) if self.names.contains(&user.name) => Ok(()),
            _ => Err(StatusError::forbidden()),
        }
    }
}

let names = HashSet::from(["Ann".to_owned()]);
let router = Router::with_path("users")
    .hoop(require_token)
    .hoop(RequireUser { names })
    .get(list_users);
```

## 行为说明

- 没有匹配到路由的请求不会执行 Router 上的中间件，根 Router 上的也一样。日志、请求 ID 和 CORS 通常应该加在 `Service` 上。
- 对于最终返回 404 或 405 的请求，`Service` 中间件执行时状态码已经设置好。这些中间件会依次执行，直到某一个修改了状态码或写入了响应体。
- `Service` 上的中间件在路由匹配之后执行。它可以读取 `req.param` 和 `req.matched_path()`，但在这里修改 URI 不会改变匹配到的路由。
- `FlowCtrl` 只属于一个请求。要传给后续 Handler 的数据请放进 [Depot](/guide/concepts/depot)。

## 相关内容

- [Depot](/guide/concepts/depot)
- [Catcher](/guide/concepts/catcher)
- [Tower 兼容](/guide/features/tower-compat)
- [示例：middleware-add-header](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/middleware-add-header)
