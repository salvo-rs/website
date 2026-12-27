---
title: 错误处理
description: 用应用错误枚举、StatusError、anyhow、eyre 或 RFC 9457 把错误转换为响应，并记录不能让客户端看到的内容。
---

# 错误处理

只要 `E` 实现了 [`Writer`](/guide/concepts/writer)，Handler 就可以返回 `Result<T, E>`。错误自己写出响应，因此可以直接用 `?`，不需要集中的错误处理函数。

## 依赖

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
thiserror = "2"
tokio = { version = "1", features = ["fs", "macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = "0.3"
```

## 示例

整个应用共用的错误类型。客户端得到固定的错误码和消息，服务器错误的原因只写入日志：

```rust
use std::io::ErrorKind;

use salvo::http::ParseError;
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Debug, thiserror::Error)]
enum AppError {
    #[error("article {0} does not exist")]
    ArticleNotFound(u64),
    #[error("the title must not be empty")]
    EmptyTitle,
    #[error("invalid request: {0}")]
    Request(#[from] ParseError),
    #[error("storage error: {0}")]
    Storage(#[from] std::io::Error),
}

#[derive(Serialize)]
struct ErrorBody {
    code: &'static str,
    message: String,
}

impl Writer for AppError {
    async fn write(self, req: &mut Request, _depot: &mut Depot, res: &mut Response) {
        let (status, code) = match &self {
            Self::ArticleNotFound(_) => (StatusCode::NOT_FOUND, "article_not_found"),
            Self::EmptyTitle => (StatusCode::UNPROCESSABLE_ENTITY, "empty_title"),
            Self::Request(ParseError::PayloadTooLarge) => {
                (StatusCode::PAYLOAD_TOO_LARGE, "payload_too_large")
            }
            Self::Request(_) => (StatusCode::BAD_REQUEST, "invalid_request"),
            Self::Storage(_) => (StatusCode::INTERNAL_SERVER_ERROR, "internal"),
        };
        let message = if status.is_server_error() {
            tracing::error!(error = %self, path = req.uri().path(), "request failed");
            "internal server error".to_owned()
        } else {
            self.to_string()
        };
        res.render_with_status(status, Json(ErrorBody { code, message }));
    }
}

#[derive(Deserialize)]
struct NewArticle {
    title: String,
}

#[handler]
async fn show_article(req: &mut Request) -> Result<String, AppError> {
    let id = req.try_param::<u64>("id")?;
    match tokio::fs::read_to_string(format!("articles/{id}.txt")).await {
        Ok(text) => Ok(text),
        Err(error) if error.kind() == ErrorKind::NotFound => Err(AppError::ArticleNotFound(id)),
        Err(error) => Err(error.into()),
    }
}

#[handler]
async fn create_article(req: &mut Request) -> Result<(StatusCode, String), AppError> {
    let input = req.parse_json::<NewArticle>().await?;
    if input.title.trim().is_empty() {
        return Err(AppError::EmptyTitle);
    }
    Ok((StatusCode::CREATED, input.title))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().init();

    let router = Router::with_path("articles")
        .post(create_article)
        .push(Router::with_path("{id}").get(show_article));
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/articles/9
# {"code":"article_not_found","message":"article 9 does not exist"}
curl --json '{"title":" "}' http://127.0.0.1:8698/articles
# {"code":"empty_title","message":"the title must not be empty"}
curl http://127.0.0.1:8698/articles/abc
# {"code":"invalid_request","message":"invalid request: deserialize error: invalid digit found in string"}
```

没有经过 Handler 的错误（例如未知路径的 404）仍然使用默认页面。用 [Catcher](/guide/concepts/catcher) 可以让它们采用同样的格式。

## 各种错误类型的响应

| `E` 的类型 | 状态码 | 客户端看到 | Salvo 是否记录日志 |
| --- | --- | --- | --- |
| 自定义类型 | 自行决定 | 自行决定 | 否 |
| `StatusError` | 自身的状态码 | 名称和 `brief` | 否 |
| `ParseError` | 请求体过大为 413，其余为 400 | 固定文本 | 否 |
| `salvo::Error` | 内部 `StatusError` 的状态码，否则为 500 | 500 时为固定文本 | 否 |
| `anyhow::Error`，需要 `anyhow` Feature | 500 | 固定文本 | 是，`ERROR` 级别，含错误链 |
| `eyre::Report`，需要 `eyre` Feature | 500 | 固定文本 | 是，`ERROR` 级别，含错误链 |
| `Problem`，需要 `rfc9457` Feature | 自身的状态码 | 全部字段 | 否 |

`salvo::Error` 为 `StatusError`、`ParseError`、`std::io::Error`、`serde_json::Error` 等类型实现了 `From`。用 `?` 把 `ParseError` 转换为 `salvo::Error` 后会变成 500，尽管错误是客户端造成的。

## 返回 StatusError

`StatusError` 为标准的 4xx 和 5xx 状态码提供了构造方法，例如 `not_found()` 和 `conflict()`，小型应用用它就够了：

```rust
#[handler]
async fn delete_article(req: &mut Request) -> Result<StatusCode, StatusError> {
    let id = req
        .param::<u64>("id")
        .ok_or_else(|| StatusError::bad_request().brief("the id must be a number"))?;
    tokio::fs::remove_file(format!("articles/{id}.txt"))
        .await
        .map_err(|error| StatusError::internal_server_error().cause(error))?;
    Ok(StatusCode::NO_CONTENT)
}
```

| 方法 | 含义 | 客户端能否看到 |
| --- | --- | --- |
| `brief(text)` | 简短说明，默认是一句标准文本 | 能 |
| `detail(text)` | 更多信息 | 仅在设置 `SALVO_STATUS_ERROR` 时，见[错误页面](/guide/concepts/catcher) |
| `cause(error)` | 底层错误 | 仅在设置 `SALVO_STATUS_ERROR` 时 |
| `origin(value)` | 任意值，供 Catcher 用 `downcast_origin::<T>()` 读取 | 不能 |

响应体是 JSON、HTML、XML 还是纯文本，由 `Accept` Header 决定。

`origin` 可以把数据传给负责写页面的 Catcher：

```rust
use salvo::catcher::Catcher;
use salvo::http::ResBody;

#[handler]
async fn quota_page(res: &mut Response) {
    let limit = match &res.body {
        ResBody::Error(error) => error.downcast_origin::<QuotaExceeded>().map(|q| q.limit),
        _ => None,
    };
    if let Some(limit) = limit {
        res.render(format!("The limit is {limit} articles."));
    }
}

let error = StatusError::forbidden().origin(QuotaExceeded { limit: 10 });
let service = Service::new(router()).catcher(Catcher::default().hoop(quota_page));
```

## 使用 anyhow 或 eyre

启用同名的 Feature：

```toml
[dependencies]
anyhow = "1"
salvo = { version = "2.0.0-rc.3", features = ["anyhow"] }
```

```rust
use anyhow::Context;

#[handler]
async fn show_motd() -> anyhow::Result<String> {
    let text = tokio::fs::read_to_string("motd.txt")
        .await
        .context("cannot read the message of the day")?;
    Ok(text)
}
```

这类错误一律是 500，即使里面包着 `StatusError`。要指定状态码，请在自己的枚举中写 `Other(#[from] anyhow::Error)`，或者把它映射为 `StatusError`。

## 返回 Problem Details

`rfc9457` Feature 提供 `Problem`，对应 [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html) 定义的 `application/problem+json` 响应：

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["rfc9457"] }
serde_json = "1"
```

```rust
use salvo::catcher::{Catcher, ProblemGoal};
use serde_json::{Map, Value, json};

#[handler]
async fn create_user() -> Result<StatusCode, Problem<Map<String, Value>>> {
    Err(Problem::new(StatusCode::UNPROCESSABLE_ENTITY)
        .kind("https://example.com/problems/validation")
        .title("The request is not valid")
        .detail("The age must be a positive number")
        .extension("errors", json!([{ "pointer": "#/age" }])))
}

let service = Service::new(Router::with_path("users").post(create_user))
    .catcher(Catcher::new(ProblemGoal::new()));
```

```json
{
  "type": "https://example.com/problems/validation",
  "title": "The request is not valid",
  "status": 422,
  "detail": "The age must be a positive number",
  "errors": [{ "pointer": "#/age" }]
}
```

- `kind` 对应成员 `type`，默认为 `about:blank`。`title` 默认为状态码的标准短语。
- `with_extensions(value)` 接受能序列化为 JSON 对象的类型。`extension` 会忽略与标准成员同名的名称。
- `PlainProblem` 是没有扩展成员的 `Problem`。`PlainProblem::from(status_error)` 以名称作为 title，以 brief 作为 detail。
- `ProblemGoal` 让所有没有响应体的错误都采用这种格式，包括 `StatusError` 和未知路径的 404。它不考虑 `Accept` Header。

## 在 OpenAPI 中描述错误

从 `#[endpoint]` 返回的类型还需要实现 `EndpointOutRegister`。`StatusError`、`salvo::Error` 和 `Problem` 已经实现。对于自己的类型，把可能的响应列出来，其中 `ErrorBody` 需要派生 `ToSchema`：

```rust
use salvo::oapi::{Components, EndpointOutRegister, Operation, Response as ApiResponse, ToSchema};

impl EndpointOutRegister for AppError {
    fn register(components: &mut Components, operation: &mut Operation) {
        for (status, description) in [
            ("400", "Invalid request"),
            ("404", "Article not found"),
            ("500", "Internal error"),
        ] {
            operation.responses.insert(
                status,
                ApiResponse::new(description)
                    .add_content("application/json", ErrorBody::to_schema(components)),
            );
        }
    }
}
```

这需要 `oapi` Feature，见 [OpenAPI](/guide/features/openapi)。

## panic 与日志

- Handler 中的 panic 会让请求在没有响应的情况下结束，HTTP/1.1 客户端看到的是连接被关闭。启用 `catch-panic` Feature 并使用 `Service::new(router).hoop(CatchPanic::new())`，会记录日志并返回 500，见[捕获 panic](/guide/features/catch-panic)。
- [`Logger`](/guide/features/logging) 会记录 `StatusError`、`ParseError` 和 `salvo::Error`，包括 detail 和 cause。如果错误自己写了响应体，它就看不到，因此要像示例那样在 `Writer::write` 中记录。
- 不要把数据库或上游服务返回的文本放进 `brief` 或自己的消息，任何人都能看到这些内容。

## 相关内容

- [错误页面](/guide/concepts/catcher)
- [Writer 与 Scribe](/guide/concepts/writer)
- [请求](/guide/concepts/request)
- [日志](/guide/features/logging)
- [示例：catch-error](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/catch-error)
