---
title: OpenTelemetry
description: Export a trace span and HTTP metrics for every request over OTLP with the Tracing and Metrics middleware.
---

# OpenTelemetry

`Tracing` creates a server span for each request and `Metrics` records request durations and sizes, both with the attribute names of the [HTTP semantic conventions](https://opentelemetry.io/docs/specs/semconv/http/). You choose where the data goes by configuring the OpenTelemetry SDK.

## Dependencies

```toml
[dependencies]
opentelemetry = "0.33"
opentelemetry-otlp = { version = "0.33", features = ["grpc-tonic"] }
opentelemetry_sdk = "0.33"
salvo = { version = "2.0.0-rc.3", features = ["otel"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

The `opentelemetry` crates must have the version that Salvo uses, 0.33. With another version the types do not match, or data goes to a different global provider and is lost.

## Example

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

    // Send what is still buffered.
    traces.shutdown()?;
    metrics.shutdown()?;
    Ok(())
}
```

The exporters send to `http://localhost:4317`. Set `OTEL_EXPORTER_OTLP_ENDPOINT` to use another collector. To try it, start Jaeger, send a request to `http://127.0.0.1:8698/users/7` and look for `user-service` at `http://localhost:16686`:

```bash
docker run --rm -p 4317:4317 -p 16686:16686 jaegertracing/jaeger:latest
```

Jaeger stores traces only. For the metrics, send both to an OpenTelemetry Collector that passes them on, for example to Prometheus.

- Create `Metrics` after `set_meter_provider`. It binds to the provider that is installed at that moment and records nothing otherwise.
- Without `set_text_map_propagator`, incoming `traceparent` headers are ignored and every request starts a new trace.
- `serve` returns only after a [graceful shutdown](/guide/topics/graceful-shutdown). Without one, the last batch of spans is lost.

## Add spans and attributes in a handler

The request span is the current OpenTelemetry context while the handler runs. A span started in the handler becomes its child:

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

These are OpenTelemetry spans. Spans of the `tracing` crate are separate; to export them as well, add the `tracing-opentelemetry` layer to your subscriber.

## Continue the trace in another service

Copy the current context into the headers of outgoing requests:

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

## Record query parameters

The query string is not recorded, because it may contain secrets. List the parameters that are safe to export:

```rust
use opentelemetry::global;
use salvo::otel::Tracing;

let tracing = Tracing::new(global::tracer("user-service")).query_fields(["page", "sort"]);
```

A request for `/users?page=2&token=x` then has `url.query` set to `page=2`.

## Accept requests from the public internet

By default a valid `traceparent` header makes the request span a child of the caller's span. On a public server, clients could attach spans to your traces and force sampling that way. `public_endpoint(true)` starts a new trace for every request and stores the caller's context as a link:

```rust
use opentelemetry::global;
use salvo::otel::Tracing;

let tracing = Tracing::new(global::tracer("user-service")).public_endpoint(true);
```

## Exported data

`Tracing` names the span after the method and the route, for example `GET /users/{id}`, and sets these attributes:

| Attribute | Value |
| --- | --- |
| `http.request.method` | Method, or `_OTHER` for an unknown one, which is then in `http.request.method_original` |
| `http.route` | Route template such as `/users/{id}`. Missing if no route matched. |
| `url.path`, `url.scheme`, `url.query` | Requested path, scheme, allowed query parameters |
| `client.address`, `client.port` | Peer of the connection |
| `network.protocol.version` | `1.1`, `2` or `3` |
| `http.response.status_code` | Final status, after catchers |
| `http.response.body.size` | Size in bytes, if known in advance |
| `error.type` | Status code for a 5xx response, which also marks the span as failed. 4xx does not. |

`Metrics` records four instruments:

| Instrument | Type | Unit |
| --- | --- | --- |
| `http.server.request.duration` | Histogram | seconds |
| `http.server.active_requests` | Up-down counter | requests |
| `http.server.request.body.size` | Histogram | bytes |
| `http.server.response.body.size` | Histogram | bytes |

The duration and size metrics have the attributes method, scheme, protocol version, status, `http.route` and `error.type`. There is no request counter: the count of the duration histogram is the number of requests. The path is deliberately not an attribute, so the number of time series depends on the number of routes, not on the traffic.

## Options

| Method | Available on | Effect |
| --- | --- | --- |
| `with_known_methods(list)` | both | Methods reported by name. Replaces the default list of standard methods; add for example `PROPFIND` for WebDAV. |
| `query_fields(list)` | `Tracing` | Query parameters recorded in `url.query`. Default: none. |
| `public_endpoint(bool)` | `Tracing` | Link to the caller's trace instead of joining it. Default: `false`. |

## Behavior

- `http.route` needs the `matched-path` feature of Salvo, which is on by default. If you disable default features, add it.
- Spans and durations end when the response is ready to be sent. The transfer of a streamed body, SSE or WebSocket is not included.
- As hoops on the `Service`, both middleware also cover requests that match no route.

## Related

- [Logging](/guide/features/logging)
- [Graceful shutdown](/guide/topics/graceful-shutdown)
- Examples: [otel-jaeger](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/otel-jaeger), [logging-otlp](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/logging-otlp)
