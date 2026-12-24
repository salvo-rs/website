---
title: Request ID
description: Give every request an ID that appears in its logs, response header and calls to other services, using the RequestId middleware.
---

# Request ID

`RequestId` assigns an ID to every request. It puts the ID into the request and response headers, the depot and the log span, so that you can find all log lines of one request.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["logging", "request-id"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = "0.3"
```

## Example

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

Add `RequestId` before `Logger` and everything else that logs: only events written inside its span carry the ID.

## Read the ID

| Where | How |
| --- | --- |
| Handler or hoop | `depot.request_id()`, with `use salvo::request_id::RequestIdDepotExt;`. Returns `Option<&str>`. |
| Handler or hoop | `req.header::<String>("x-request-id")` |
| Client | The `x-request-id` response header, also on error responses |
| Logs | Field `request_id` of the span `request` |

[Proxy](/guide/features/proxy) forwards the header to the upstream. With another HTTP client, add it yourself:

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

## Accept IDs from a trusted proxy

By default an ID sent by the client is replaced. If a proxy in front of Salvo sets the header, keep its value with `overwrite(false)`; requests without the header still get a new ID.

```rust
let request_id = RequestId::new().overwrite(false);
let service = Service::new(Router::new()).hoop(request_id);
```

:::warning
Use `overwrite(false)` only if the proxy replaces the header sent by the client. Otherwise clients choose the IDs in your logs.
:::

## Use another format or header

The generator is any `Fn() -> String`:

```rust
use salvo::http::header::HeaderName;

let request_id = RequestId::new()
    .header_name(HeaderName::from_static("x-correlation-id"))
    .generator(|| uuid::Uuid::now_v7().to_string());
```

Implement `salvo::request_id::IdGenerator` if you need the request or the depot. An ID that is not a valid header value is replaced with a ULID and logged as a warning.

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `header_name(name)` | `x-request-id` | Header in the request and the response. |
| `overwrite(bool)` | `true` | Replace an ID that the request already has. |
| `generator(generator)` | ULID, 26 characters | Creates the ID. |

## Related

- [Logging](/guide/features/logging)
- [OpenTelemetry](/guide/features/open-telemetry)
- [Depot](/guide/concepts/depot)
- [Example: request-id](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/request-id)
