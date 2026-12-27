---
title: OpenTelemetry
description: 用 Tracing 和 Metrics 中间件，把每个请求的链路 span 和 HTTP 指标通过 OTLP 导出。
---

# OpenTelemetry

`Tracing` 为每个请求创建一个服务端 span，`Metrics` 记录请求的耗时和大小，两者的属性名都遵循 [HTTP 语义约定](https://opentelemetry.io/docs/specs/semconv/http/)。数据发往哪里由 OpenTelemetry SDK 的配置决定。

## 依赖

```toml
[dependencies]
opentelemetry = "0.33"
opentelemetry-otlp = { version = "0.33", features = ["grpc-tonic"] }
opentelemetry_sdk = "0.33"
salvo = { version = "2.0.0-rc.3", features = ["otel"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

`opentelemetry` 系列 crate 的版本必须与 Salvo 使用的一致，即 0.33。版本不同时，要么类型不匹配，要么数据进入另一个全局 provider 而丢失。

## 示例

```rust
use opentelemetry::global;
use opentelemetry::trace::TracerProvider;
use opentelemetry_otlp::{MetricExporter, SpanExporter};
use opentelemetry_sdk::Resource;
use opentelemetry_sdk::metrics::SdkMeterProvider;
use opentelemetry_sdk::propagation::TraceContextPropagator;
use opentelemetry_sdk::trace::SdkTracerProvider;
use salvo::otel::{Metrics, Tracing};
use salvo::prelude::*;

#[handler]
async fn show_user(req: &mut Request) -> String {
    format!("user {}", req.param::<String>("id").unwrap_or_default())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let resource = Resource::builder().with_service_name("user-service").build();

    global::set_text_map_propagator(TraceContextPropagator::new());
    let traces = SdkTracerProvider::builder()
        .with_resource(resource.clone())
        .with_batch_exporter(SpanExporter::builder().with_tonic().build()?)
        .build();
    global::set_tracer_provider(traces.clone());
    let metrics = SdkMeterProvider::builder()
        .with_resource(resource)
        .with_periodic_exporter(MetricExporter::builder().with_tonic().build()?)
        .build();
    global::set_meter_provider(metrics.clone());

    let router = Router::with_path("users/{id}").get(show_user);
    let service = Service::new(router)
        .hoop(Metrics::new())
        .hoop(Tracing::new(traces.tracer("user-service")));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;

    // 发送缓冲区中剩余的数据。
    traces.shutdown()?;
    metrics.shutdown()?;
    Ok(())
}
```

导出器默认发往 `http://localhost:4317`，可以用 `OTEL_EXPORTER_OTLP_ENDPOINT` 指定其他地址。要试用的话，先启动 Jaeger，再请求 `http://127.0.0.1:8698/users/7`，然后在 `http://localhost:16686` 查找 `user-service`：

```bash
docker run --rm -p 4317:4317 -p 16686:16686 jaegertracing/jaeger:latest
```

Jaeger 只保存链路数据。如果还需要指标，请把两者都发送到 OpenTelemetry Collector，再由它转发，例如转发给 Prometheus。

- 请在 `set_meter_provider` 之后创建 `Metrics`。它绑定的是创建时已安装的 provider，否则什么也不会记录。
- 不调用 `set_text_map_propagator` 时，请求中的 `traceparent` 会被忽略，每个请求都会开始新的链路。
- `serve` 只有在[优雅停机](/guide/topics/graceful-shutdown)后才会返回。没有优雅停机时，最后一批 span 会丢失。

## 在 Handler 中添加 span 和属性

Handler 运行期间，请求的 span 就是 OpenTelemetry 的当前上下文，在 Handler 中创建的 span 会成为它的子 span：

```rust
use opentelemetry::trace::{Span, TraceContextExt, Tracer};
use opentelemetry::{Context, KeyValue, global};
use salvo::prelude::*;

async fn load_orders(user_id: u64) -> usize {
    user_id as usize % 10
}

#[handler]
async fn list_orders(req: &mut Request) -> String {
    let user_id = req.param::<u64>("id").unwrap_or_default();
    Context::current()
        .span()
        .set_attribute(KeyValue::new("user.id", user_id as i64));

    let mut span = global::tracer("user-service").start("load orders");
    let count = load_orders(user_id).await;
    span.set_attribute(KeyValue::new("orders.count", count as i64));
    span.end();

    format!("{count} orders")
}
```

这些是 OpenTelemetry 的 span，与 `tracing` crate 的 span 是两回事。如果要把后者也导出，请在订阅器上添加 `tracing-opentelemetry` 提供的 Layer。

## 把链路延续到其他服务

把当前上下文写入发出请求的请求头：

```rust
use std::collections::HashMap;

use opentelemetry::{Context, global};

async fn fetch_invoice(id: u64) -> Result<String, reqwest::Error> {
    let mut headers = HashMap::new();
    global::get_text_map_propagator(|propagator| {
        propagator.inject_context(&Context::current(), &mut headers);
    });

    let mut request = reqwest::Client::new().get(format!("http://billing.internal/invoices/{id}"));
    for (name, value) in &headers {
        request = request.header(name, value);
    }
    request.send().await?.error_for_status()?.text().await
}
```

## 记录查询参数

查询字符串可能包含敏感信息，所以默认不记录。请列出可以放心导出的参数：

```rust
use opentelemetry::global;
use salvo::otel::Tracing;

let tracing = Tracing::new(global::tracer("user-service")).query_fields(["page", "sort"]);
```

这样，请求 `/users?page=2&token=x` 时，`url.query` 的值为 `page=2`。

## 面向公网的服务

默认情况下，请求中有效的 `traceparent` 会让请求 span 成为调用方 span 的子 span。如果服务面向公网，客户端就可以借此向你的链路中添加 span，或强制采样。`public_endpoint(true)` 会为每个请求开始新的链路，并把调用方的上下文保存为 link：

```rust
use opentelemetry::global;
use salvo::otel::Tracing;

let tracing = Tracing::new(global::tracer("user-service")).public_endpoint(true);
```

## 导出的数据

`Tracing` 用方法和路由为 span 命名，例如 `GET /users/{id}`，并设置以下属性：

| 属性 | 值 |
| --- | --- |
| `http.request.method` | 请求方法。未知方法记为 `_OTHER`，原值放在 `http.request.method_original` 中 |
| `http.route` | 路由模板，例如 `/users/{id}`。没有匹配的路由时不设置 |
| `url.path`、`url.scheme`、`url.query` | 请求的路径、协议、允许记录的查询参数 |
| `client.address`、`client.port` | 直接连接方的地址和端口 |
| `network.protocol.version` | `1.1`、`2` 或 `3` |
| `http.response.status_code` | Catcher 处理之后的最终状态码 |
| `http.response.body.size` | 响应体字节数，仅在事先可知时设置 |
| `error.type` | 响应为 5xx 时的状态码，同时把 span 标记为失败；4xx 不会 |

`Metrics` 记录四个指标：

| 指标 | 类型 | 单位 |
| --- | --- | --- |
| `http.server.request.duration` | 直方图 | 秒 |
| `http.server.active_requests` | 可增减计数器 | 请求数 |
| `http.server.request.body.size` | 直方图 | 字节 |
| `http.server.response.body.size` | 直方图 | 字节 |

耗时和大小指标带有方法、协议、协议版本、状态码、`http.route` 和 `error.type` 属性。没有单独的请求计数器，耗时直方图的计数就是请求数。指标属性中特意不包含请求路径，因此时间序列的数量取决于路由数，不会随流量增长。

## 选项

| 方法 | 适用于 | 作用 |
| --- | --- | --- |
| `with_known_methods(list)` | 两者 | 按原名记录的请求方法，会替换默认的标准方法列表。例如 WebDAV 需要加上 `PROPFIND`。 |
| `query_fields(list)` | `Tracing` | 记录到 `url.query` 的查询参数，默认不记录。 |
| `public_endpoint(bool)` | `Tracing` | 只关联调用方的链路而不加入其中，默认 `false`。 |

## 行为说明

- `http.route` 依赖 Salvo 的 `matched-path` feature，该 feature 默认启用。关闭默认 feature 时需要自己加上。
- span 和耗时到响应可以发送时为止，不包含流式消息体、SSE 或 WebSocket 的传输时间。
- 作为 `Service` 的 hoop 时，两个中间件也会覆盖没有匹配路由的请求。

## 相关内容

- [日志](/guide/features/logging)
- [优雅停机](/guide/topics/graceful-shutdown)
- 示例：[otel-jaeger](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/otel-jaeger)、[logging-otlp](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/logging-otlp)
