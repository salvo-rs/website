---
title: Handler
description: Write handlers with the handler macro, choose their parameters and return types, return errors, and implement the Handler trait by hand.
---

# Handler

A handler is an async function that reads a request and writes a response. The `#[handler]` macro turns a function into a type that implements the `Handler` trait. Routes and middleware are both handlers.

## Dependencies

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::extract::{JsonBody, PathParam};
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
struct Article {
    title: String,
}

#[handler]
async fn show_article(id: PathParam<u64>) -> Result<Json<Article>, StatusError> {
    if id.into_inner() != 1 {
        return Err(StatusError::not_found().brief("no such article"));
    }
    Ok(Json(Article {
        title: "First article".to_owned(),
    }))
}

#[handler]
async fn create_article(article: JsonBody<Article>) -> (StatusCode, Json<Article>) {
    (StatusCode::CREATED, Json(article.into_inner()))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("articles")
        .post(create_article)
        .push(Router::with_path("{id:num}").get(show_article));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/articles/1
# {"title":"First article"}
curl -i http://127.0.0.1:8698/articles --json '{"title":"Second"}'
# HTTP/1.1 201 Created
# {"title":"Second"}
```

## Parameters

Declare only what the handler uses, in any order.

| Parameter | Use |
| --- | --- |
| `req: &mut Request` | [Read the request](/guide/concepts/request) |
| `res: &mut Response` | [Write the response](/guide/concepts/response) |
| `depot: &mut Depot` | [Data that lives as long as the request](/guide/concepts/depot) |
| `ctrl: &mut FlowCtrl` | [Control the handler chain](/guide/concepts/middleware) |
| `conn: &mut ConnCtrl` | Close the connection, after the response with `graceful_shutdown()` or at once with `abort()` |
| Any other type, by value | [An extractor](/guide/concepts/extractors) such as `JsonBody<T>`, `QueryParam<T>` or a type that derives `Extractible` |

- `&Request`, `&Depot` and the other shared references work too.
- The macro recognizes the five types by name. Any other reference is a compile error.
- `PathParam`, `QueryParam`, `HeaderParam` and `CookieParam` use the name of the argument, without leading underscores, as the name to look up.
- If an extractor fails, the handler is not called. The response is the error of the extractor, with status 400 unless the error sets another error status.

## Return values

A handler can return any type that implements [`Writer`](/guide/concepts/writer), or nothing if it writes to `res` itself.

| Type | Response |
| --- | --- |
| `()` | Unchanged |
| `&'static str`, `String`, `Cow<'static, str>` | `text/plain; charset=utf-8` |
| `Vec<u8>`, `Bytes`, `&'static [u8]` | `application/octet-stream` |
| `Json<T>` | `application/json; charset=utf-8` |
| `Text::Html(s)`, `Text::Css(s)`, `Text::Js(s)`, … | The matching content type |
| `Redirect` | `Location` header and a 3xx status |
| `StatusCode` | The status, no body |
| `StatusError` | The status, and a body rendered by the [Catcher](/guide/concepts/catcher) |
| `Option<T>` | `T`, or 404 for `None` |
| `Result<T, E>` | `T` or `E`; both must implement `Writer` |
| `(A, B)`, up to 8 elements | Every element, from left to right |

If no handler sets a status, it is 200. A `Content-Type` header that is already set is kept.

## Return an error

`?` works when the error type of the function implements `Writer`. `StatusError` is the simplest one:

```rust
#[handler]
async fn show_title(req: &mut Request) -> Result<String, StatusError> {
    let id = req
        .param::<u64>("id")
        .ok_or_else(|| StatusError::bad_request().brief("id must be a number"))?;
    let article = find_article(id).await.ok_or_else(StatusError::not_found)?;
    Ok(article.title)
}
```

With the `anyhow` or `eyre` feature, `Result<T, anyhow::Error>` and `Result<T, eyre::Report>` can be returned as well. They are logged and answered with 500. To map your own error type to responses, see [Error handling](/guide/topics/handle-error).

:::warning
An error type that only writes text does not change the status. `Err("not found".to_owned())` in a `Result<String, String>` is sent as `200 OK`.
:::

## Keep configuration in a handler

Put `#[handler]` on an `impl` block with a `handle` method to give the handler fields. The parameter rules are the same.

```rust
struct ListArticles {
    page_size: usize,
}

#[handler]
impl ListArticles {
    async fn handle(&self, req: &mut Request) -> String {
        let page = req.query::<usize>("page").unwrap_or(1);
        format!("page {page}, {} per page", self.page_size)
    }
}

let router = Router::with_path("articles").get(ListArticles { page_size: 20 });
```

For values shared by many handlers, such as a database pool, see [Shared state](/guide/features/affix-state).

## Generic handlers

A function with type parameters becomes a generic struct. Create it with `new`:

```rust
use serde::Serialize;

#[handler]
async fn show_default<T>() -> Json<T>
where
    T: Default + Serialize + Send + Sync + 'static,
{
    Json(T::default())
}

let router = Router::with_path("counter").get(show_default::<u64>::new());
```

## Implement the trait

The macro is optional. Implementing `Handler` directly gives access to everything the macro passes on:

```rust
struct Maintenance {
    message: String,
}

#[async_trait]
impl Handler for Maintenance {
    async fn handle(
        &self,
        _req: &mut Request,
        _depot: &mut Depot,
        res: &mut Response,
        _ctrl: &mut FlowCtrl,
    ) {
        res.status_code(StatusCode::SERVICE_UNAVAILABLE);
        res.render(Text::Plain(self.message.clone()));
    }
}
```

## Combine handlers

A tuple of up to 8 handlers is a handler that runs them in order. `hoop` adds middleware to a single handler:

```rust
let router = Router::with_path("articles/{id}")
    .get((load_article, show_article))
    .post(show_article.hoop(require_login));
```

## Behavior

- A handler must be `Send + Sync + 'static`. One value serves all requests at the same time, so mutable fields need a lock or an atomic.
- `#[handler]` on a function also accepts functions that are not `async`. Do not block in either kind: use `tokio::task::spawn_blocking` for slow synchronous work.
- A closure is not a handler.
- The function name becomes a unit struct. A local variable with the same name in the same module, such as `let body = ...` next to a handler called `body`, does not compile. `#[tokio::main]` creates a variable called `body`, so avoid that name for a handler in the same file.
- The error `the trait Handler is not implemented` on a route usually means that `#[handler]` is missing.

## Related

- [Extractors](/guide/concepts/extractors)
- [Writer](/guide/concepts/writer)
- [Middleware](/guide/concepts/middleware)
- [Handler in the API documentation](https://docs.rs/salvo/2.0.0-rc.3/salvo/trait.Handler.html)
