---
title: Error handling
description: Turn errors into responses with an application error enum, StatusError, anyhow, eyre or RFC 9457 problem details, and log what clients must not see.
---

# Error handling

A handler can return `Result<T, E>` for every `E` that implements [`Writer`](/guide/concepts/writer). The error writes its own response, so `?` works and no central error handler is needed.

## Dependencies

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
thiserror = "2"
tokio = { version = "1", features = ["fs", "macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = "0.3"
```

## Example

An error type for a whole application. Clients get a stable code and a message; the cause of a server error goes to the log only:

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

Errors that no handler produced, such as 404 for an unknown path, still use the default page. Give them the same format with a [Catcher](/guide/concepts/catcher).

## What each error type sends

| Type of `E` | Status | Client sees | Logged by Salvo |
| --- | --- | --- | --- |
| your own type | your choice | your choice | no |
| `StatusError` | its code | name and `brief` | no |
| `ParseError` | 413 if the body is too large, otherwise 400 | a fixed text | no |
| `salvo::Error` | that of a wrapped `StatusError`, otherwise 500 | a fixed text for 500 | no |
| `anyhow::Error`, feature `anyhow` | 500 | a fixed text | yes, `ERROR` with the chain |
| `eyre::Report`, feature `eyre` | 500 | a fixed text | yes, `ERROR` with the chain |
| `Problem`, feature `rfc9457` | its status | all its fields | no |

`salvo::Error` implements `From` for `StatusError`, `ParseError`, `std::io::Error`, `serde_json::Error` and a few more. A `ParseError` converted by `?` into `salvo::Error` becomes a 500, although the client caused it.

## Return a StatusError

`StatusError` has constructors for the standard 4xx and 5xx statuses, such as `not_found()` and `conflict()`, and is enough for small applications:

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

| Method | Meaning | Shown to the client |
| --- | --- | --- |
| `brief(text)` | short explanation; a standard sentence by default | yes |
| `detail(text)` | more information | only with `SALVO_STATUS_ERROR`, see [Error pages](/guide/concepts/catcher) |
| `cause(error)` | the underlying error | only with `SALVO_STATUS_ERROR` |
| `origin(value)` | any value, for a Catcher to read with `downcast_origin::<T>()` | no |

The body is JSON, HTML, XML or text, depending on the `Accept` header.

`origin` passes data to a Catcher that writes the page:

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

## Use anyhow or eyre

Enable the feature with the same name:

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

Every such error is a 500, also when a `StatusError` is inside. To choose the status, put the error in your own enum as `Other(#[from] anyhow::Error)` or map it to a `StatusError`.

## Send problem details

The feature `rfc9457` adds `Problem`, a response of type `application/problem+json` as defined in [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html):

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

- `kind` is the member `type` and is `about:blank` by default. `title` defaults to the reason phrase of the status.
- `with_extensions(value)` takes a type that serializes to a JSON object. `extension` ignores the names of standard members.
- `PlainProblem` is a `Problem` without extensions. `PlainProblem::from(status_error)` uses the name as title and the brief as detail.
- `ProblemGoal` gives all errors without a body this format, including `StatusError` and 404 for unknown paths. It ignores the `Accept` header.

## Describe errors in OpenAPI

A type returned from an `#[endpoint]` also needs `EndpointOutRegister`. `StatusError`, `salvo::Error` and `Problem` have it. For your own type, list the responses. `ErrorBody` has to derive `ToSchema`:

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

This needs the feature `oapi`, see [OpenAPI](/guide/features/openapi).

## Panics and logging

- A panic in a handler ends the request without a response; an HTTP/1.1 client sees a closed connection. `Service::new(router).hoop(CatchPanic::new())` with the feature `catch-panic` logs it and sends a 500, see [Catch panics](/guide/features/catch-panic).
- [`Logger`](/guide/features/logging) records `StatusError`, `ParseError` and `salvo::Error` with detail and cause. It cannot see an error that wrote its own body, so log it in `Writer::write` as in the example.
- Do not put text from a database or an upstream service into `brief` or your own message. It is visible to everyone.

## Related

- [Error pages](/guide/concepts/catcher)
- [Writer and Scribe](/guide/concepts/writer)
- [Request](/guide/concepts/request)
- [Logging](/guide/features/logging)
- [Example: catch-error](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/catch-error)
