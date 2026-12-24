---
title: Tower 兼容
description: 用 compat 和 compat_sharded 在 Salvo 路由中把 Tower Layer 用作中间件，把 Tower 或 hyper 服务用作 Handler。
---

# Tower 兼容

`tower`、`tower-http`、`rmcp`、`axum` 等 crate 以 [Tower](https://docs.rs/tower) 的 Layer 和 Service 提供功能。`compat()` 可以把 `Layer` 转换为 Salvo 的 hoop，把 `Service` 转换为 Handler。如果 Salvo 自带相同功能的中间件，应优先使用自带的：它不需要适配，还能访问 Depot。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["tower-compat"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tower = { version = "0.5", features = ["limit", "timeout", "util"] }
```

## 示例

```rust
use std::convert::Infallible;
use std::time::Duration;

use salvo::http::ReqBody;
use salvo::hyper::{Request as HyperRequest, Response as HyperResponse};
use salvo::prelude::*;
use tower::limit::RateLimitLayer;
use tower::service_fn;

#[handler]
async fn hello() -> &'static str {
    "Hello"
}

#[tokio::main]
async fn main() {
    let limit = RateLimitLayer::new(5, Duration::from_secs(1)).compat();

    let echo = service_fn(|req: HyperRequest<ReqBody>| async move {
        Ok::<_, Infallible>(HyperResponse::new(format!("path: {}", req.uri().path())))
    });

    let router = Router::new()
        .hoop(limit)
        .get(hello)
        .push(Router::with_path("echo/{**rest}").goal(echo.compat()));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

提供 `compat` 的 `TowerLayerCompat` 和 `TowerServiceCompat` 都在 `salvo::prelude` 中。

- 转换 Layer 必须在 Tokio 运行时内进行，因为适配器会启动一个后台任务。运行时启动之前对 Layer 调用 `compat()` 会 panic。
- 用 `goal` 挂载 Service，这样它能收到所有请求方法。它看到的是完整的请求路径，包括父级 Router 匹配的部分。
- `RateLimitLayer` 把所有客户端的请求合在一起计数，超出的请求会等到下一个周期，而不是得到 429。如果要直接拒绝，请使用[限流](/guide/features/rate-limiter)。

## 接受任意请求体类型的 Service

如果 Service 对请求体类型是泛型的，编译器无法推断，需要写明 Salvo 的请求体类型：

```rust
use std::convert::Infallible;

use salvo::http::ReqBody;
use salvo::hyper::{Request as HyperRequest, Response as HyperResponse};
use salvo::prelude::*;
use tower::service_fn;

async fn answer<B>(req: HyperRequest<B>) -> Result<HyperResponse<String>, Infallible> {
    Ok(HyperResponse::new(req.method().to_string()))
}

fn router() -> Router {
    let service = service_fn(answer::<ReqBody>);
    let handler = TowerServiceCompat::<ReqBody, _, _, _>::compat(service);
    Router::with_path("mcp").goal(handler)
}
```

用 `rmcp` 编写的 MCP 服务器就是这样挂载的，见 [mcp 示例](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/mcp)。

## 返回 BoxError 的 Layer

错误类型必须实现 `std::error::Error`，而 `TimeoutLayer`、`LoadShedLayer` 等使用的 `tower::BoxError` 没有实现它。请在 Layer 之前用 `map_err` 转换：

```rust
use std::time::Duration;

use tower::ServiceBuilder;
use tower::timeout::TimeoutLayer;

let timeout = ServiceBuilder::new()
    .map_err(std::io::Error::other)
    .layer(TimeoutLayer::new(Duration::from_secs(10)))
    .compat();
let router = Router::new().hoop(timeout);
```

这类 Layer 出错时，客户端会收到 500，上面的例子中是在 10 秒之后。

## 就绪检查会出错的 Layer

`compat()` 让 Layer 运行在一个容量为 32 的缓冲队列之后。如果 Layer 在就绪检查时报错，这个队列就失效了，之后的所有请求都会得到 500。`compat_sharded(shards, buffer_size)` 会创建多个队列以减少争用，并在出现这种错误后重建队列。它要求 Layer 实现 `Clone`。

```rust
use tower::limit::GlobalConcurrencyLimitLayer;

let limit = GlobalConcurrencyLimitLayer::new(100).compat_sharded(4, 64);
let router = Router::new().hoop(limit);
```

每个分片各有一份 Layer 的副本，副本之间不共享的状态会成倍增加：`RateLimitLayer::new(5, ...)` 配合 4 个分片，每个周期允许 20 个请求。`GlobalConcurrencyLimitLayer` 的信号量是共享的，所以上限不变。

## hyper 服务

`hyper::service::Service` 的 `call` 使用 `&self`，也没有就绪检查。用 `tower::service_fn` 包装即可：

```rust
use std::convert::Infallible;
use std::future::{Ready, ready};

use salvo::http::ReqBody;
use salvo::hyper::service::Service as HyperService;
use salvo::hyper::{Request as HyperRequest, Response as HyperResponse};
use salvo::prelude::*;

#[derive(Clone)]
struct Status;

impl HyperService<HyperRequest<ReqBody>> for Status {
    type Response = HyperResponse<String>;
    type Error = Infallible;
    type Future = Ready<Result<Self::Response, Self::Error>>;

    fn call(&self, _req: HyperRequest<ReqBody>) -> Self::Future {
        ready(Ok(HyperResponse::new("up".to_owned())))
    }
}

fn router() -> Router {
    let status = Status;
    let service = tower::service_fn(move |req: HyperRequest<ReqBody>| status.call(req));
    Router::with_path("status").goal(service.compat())
}
```

## 限制

- 响应体必须满足 `Send + Sync`。`axum::Router` 和 `tower_http::services::ServeDir` 的响应体只满足 `Send`，直接调用 `compat()` 无法编译，需要先转换响应体。以 axum 为例：`map_response(|res| res.map(|body| ResBody::stream(body.into_data_stream())))`，其中 `ResBody` 是 `salvo::http::ResBody`。
- 会改变请求体类型的 Layer 无法使用，例如 `tower_http::limit::RequestBodyLimitLayer`，因为内层服务只接受 `Request<ReqBody>`。
- Layer 不能访问 Depot，请通过请求的 extensions 传值：hoop 写入 `req.extensions_mut()` 的值对 Layer 可见，Layer 添加的值对后面的 Handler 可见。
- Layer 只能调用一次后续处理链，所以 `tower::retry` 不起作用。
- 如果 Layer 没有调用内层服务就返回了响应，后面的 Handler 不会运行，之前已经设置的响应头会保留。
- Service 或 Layer 返回错误时，响应为 500，并以 `error` 级别记录日志。

## 相关内容

- [中间件](/guide/concepts/middleware)
- [限流](/guide/features/rate-limiter)
- [超时](/guide/features/timeout)
- [示例：with-tower](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/with-tower)
