---
title: 请求 ID
description: 用 RequestId 中间件为每个请求分配 ID，并在日志、响应头和对其他服务的调用中使用它。
---

# 请求 ID

`RequestId` 为每个请求分配一个 ID，写入请求头、响应头、Depot 和日志 span，这样就能找出同一个请求的全部日志。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["logging", "request-id"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = "0.3"
```

## 示例

```rust
use salvo::logging::Logger;
use salvo::prelude::*;
use salvo::request_id::RequestIdDepotExt;

#[handler]
async fn hello(depot: &mut Depot) -> String {
    tracing::info!("saying hello");
    format!("request {}", depot.request_id().unwrap_or("unknown"))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().init();

    let service = Service::new(Router::new().get(hello))
        .hoop(RequestId::new())
        .hoop(Logger::new());

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

```bash
curl -i http://127.0.0.1:8698
# x-request-id: 01MAMQC5TN7AAP7RSC1Y4J9K6B
```

```text
INFO request{request_id="01MAMQC5TN7AAP7RSC1Y4J9K6B"}:Request{method=GET path=/ ...}: my_app: saying hello
INFO request{request_id="01MAMQC5TN7AAP7RSC1Y4J9K6B"}:Request{method=GET path=/ ...}: salvo_extra::logging: Response status=200 OK duration=37.084µs
```

`RequestId` 要加在 `Logger` 和其他会记录日志的中间件之前：只有在它的 span 之内记录的事件才带有 ID。

## 读取 ID

| 位置 | 方式 |
| --- | --- |
| Handler 或 hoop | `depot.request_id()`，需要 `use salvo::request_id::RequestIdDepotExt;`，返回 `Option<&str>` |
| Handler 或 hoop | `req.header::<String>("x-request-id")` |
| 客户端 | `x-request-id` 响应头，错误响应中也有 |
| 日志 | 名为 `request` 的 span 的 `request_id` 字段 |

[Proxy](/guide/features/proxy) 会把该请求头转发给上游。使用其他 HTTP 客户端时需要自己添加：

```rust
use salvo::prelude::*;
use salvo::request_id::RequestIdDepotExt;

#[handler]
async fn list_orders(depot: &mut Depot) -> Result<String, StatusError> {
    let request_id = depot.request_id().unwrap_or_default();
    let response = reqwest::Client::new()
        .get("http://orders.internal/orders")
        .header("x-request-id", request_id)
        .send()
        .await
        .map_err(|error| StatusError::bad_gateway().cause(error))?;
    response
        .text()
        .await
        .map_err(|error| StatusError::bad_gateway().cause(error))
}
```

## 沿用可信代理生成的 ID

客户端自带的 ID 默认会被替换。如果 Salvo 前面的代理会设置该请求头，可以用 `overwrite(false)` 保留它的值；没有该请求头的请求仍会得到新的 ID。

```rust
let request_id = RequestId::new().overwrite(false);
let service = Service::new(Router::new()).hoop(request_id);
```

:::warning
只有当代理会覆盖客户端发来的请求头时，才能使用 `overwrite(false)`，否则日志中的 ID 就由客户端决定了。
:::

## 使用其他格式或请求头

生成器可以是任意 `Fn() -> String`：

```rust
use salvo::http::header::HeaderName;

let request_id = RequestId::new()
    .header_name(HeaderName::from_static("x-correlation-id"))
    .generator(|| uuid::Uuid::now_v7().to_string());
```

如果生成时需要用到请求或 Depot，请实现 `salvo::request_id::IdGenerator`。生成的 ID 不是合法的请求头值时，会改用 ULID，并记录一条警告。

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `header_name(name)` | `x-request-id` | 请求和响应中使用的头。 |
| `overwrite(bool)` | `true` | 是否替换请求中已有的 ID。 |
| `generator(generator)` | ULID，26 个字符 | 生成 ID。 |

## 相关内容

- [日志](/guide/features/logging)
- [OpenTelemetry](/guide/features/open-telemetry)
- [Depot](/guide/concepts/depot)
- [示例：request-id](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/request-id)
