---
title: 日志
description: 用 Logger 中间件记录每个请求，并用 tracing-subscriber 配置级别、过滤规则和 JSON 输出。
---

# 日志

Salvo 用 [`tracing`](https://docs.rs/tracing) 输出日志事件。只有程序安装了订阅器（通常是 `tracing-subscriber`），这些日志才会显示。`Logger` 中间件为每个请求记录一条包含状态码和耗时的事件。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["logging"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter", "json"] }
```

## 示例

```rust
use salvo::logging::Logger;
use salvo::prelude::*;
use tracing_subscriber::EnvFilter;

#[handler]
async fn show_user(req: &mut Request) -> Result<String, StatusError> {
    let id = req
        .param::<u64>("id")
        .ok_or_else(|| StatusError::bad_request().brief("id must be a number"))?;
    tracing::info!(user_id = id, "loading user");
    Ok(format!("user {id}"))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let router = Router::with_path("users/{id}").get(show_user);
    let service = Service::new(router).hoop(Logger::new());

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

`curl http://127.0.0.1:8698/users/7` 会产生以下日志（时间戳有删减）：

```text
19:10:18Z INFO Request{remote_addr=socket://127.0.0.1:55791 version=HTTP/1.1 method=GET path=/users/7}: my_app: loading user user_id=7
19:10:18Z INFO Request{remote_addr=socket://127.0.0.1:55791 version=HTTP/1.1 method=GET path=/users/7}: salvo_extra::logging: Response status=200 OK duration=37.084µs
```

`Logger` 会打开名为 `Request` 的 span，所以 Handler 中记录的事件也带有请求的方法和路径。订阅器要在服务器启动之前安装，并且只能安装一次。

把 `Logger` 加到 `Service` 上，可以记录包括未匹配路由在内的所有请求；作为 Router 的 hoop 时，只记录到达该 Router 的请求。

## 控制记录哪些日志

`EnvFilter` 读取 `RUST_LOG` 环境变量，它的值是以逗号分隔的列表，可以按模块指定级别：

| `RUST_LOG` | 效果 |
| --- | --- |
| `info` | 所有模块 `info` 及以上级别 |
| `info,my_app=debug` | 自己的 crate 输出更多细节，crate 名中的连字符要写成下划线 |
| `info,salvo_extra::logging=off` | 不记录请求日志，其余保持 `info` |
| `warn,salvo_extra::logging=info` | 只保留警告和请求日志 |

## 输出 JSON

交给日志采集系统时，每行输出一个 JSON 对象。下面的代码通过自定义的环境变量选择格式：

```rust
use tracing_subscriber::EnvFilter;

fn init_logging() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let builder = tracing_subscriber::fmt().with_env_filter(filter);
    if std::env::var("LOG_FORMAT").as_deref() == Ok("json") {
        builder.json().flatten_event(true).with_current_span(false).init();
    } else {
        builder.init();
    }
}
```

```json
{"timestamp":"2026-01-15T19:10:20.624228Z","level":"INFO","message":"Response","status":"200 OK","duration":"138.792µs","target":"salvo_extra::logging","spans":[{"method":"GET","path":"/users/7","remote_addr":"socket://127.0.0.1:55902","version":"HTTP/1.1","name":"Request"}]}
```

`status` 和 `duration` 是字符串，需要数字时请自己写 hoop。

## 自定义字段和级别

`Logger` 对所有状态码都使用 `info` 级别，5xx 也不例外。写一个简短的 hoop 就能完全控制日志内容：

```rust
use std::time::Instant;

use salvo::prelude::*;

#[handler]
async fn access_log(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    let started = Instant::now();
    let method = req.method().clone();
    let path = req.uri().path().to_owned();

    ctrl.call_next(req, depot, res).await;

    let status = res.status_code.unwrap_or(StatusCode::OK).as_u16();
    let duration_ms = started.elapsed().as_millis() as u64;
    if status >= 500 {
        tracing::error!(%method, path, status, duration_ms, "request failed");
    } else {
        tracing::info!(%method, path, status, duration_ms, "request");
    }
}
```

与 `Logger` 不同，hoop 看到的是 [Catcher](/guide/concepts/catcher) 运行之前的响应。如果 Catcher 修改了状态码，hoop 记录的是修改前的值。

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `Logger::log_status_error(bool)` | `true` | 请求失败时，在 `error` 字段中记录 `StatusError`，包含 `brief`、`detail` 和 `cause`。 |

## 行为说明

- `Logger` 记录 Catcher 处理之后的最终状态码。`duration` 到响应可以发送时为止，不包含消息体的传输时间。
- 只记录路径，不记录查询字符串、请求头和请求体。
- `remote_addr` 是直接连接方的地址，前面有代理时就是代理的地址。
- 如果客户端在 Handler 完成之前断开连接，不会有 `Response` 事件。
- Salvo 自身以 `info` 级别记录监听地址和优雅停机的过程，以 `error` 级别记录接受连接时的失败。
- `tracing_subscriber::fmt()` 写到标准输出，写入时会阻塞。需要写文件或在后台线程写日志时，请使用 `tracing-appender`。

## 相关内容

- [请求 ID](/guide/features/request-id)
- [OpenTelemetry](/guide/features/open-telemetry)
- [Catcher](/guide/concepts/catcher)
- 示例：[logging](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/logging)、[logging-otlp](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/logging-otlp)
