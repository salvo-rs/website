---
title: Testing
description: Test routes, middleware, JSON, cookies, uploads and event streams in memory with TestClient, and run a real server on a free port when needed.
---

# Testing

`TestClient` sends requests to a `Service`, `Router` or handler inside the test process. No port is opened, so tests are fast and can run in parallel.

## Dependencies

`TestClient` needs the feature `test`. Enable it for tests only:

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["affix-state"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "sync"] }

[dev-dependencies]
salvo = { version = "2.0.0-rc.3", features = ["test"] }
```

## Example

Put the construction of the service in a function that takes the shared state. `main` and the tests call the same function, and every test starts with its own state:

```rust
use std::sync::Arc;

use salvo::prelude::*;
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Article {
    title: String,
}

#[derive(Clone, Default)]
struct Store(Arc<RwLock<Vec<Article>>>);

fn store(depot: &Depot) -> Result<&Store, StatusError> {
    depot
        .get_typed::<Store>()
        .map_err(|_| StatusError::internal_server_error())
}

#[handler]
async fn list_articles(depot: &mut Depot) -> Result<Json<Vec<Article>>, StatusError> {
    Ok(Json(store(depot)?.0.read().await.clone()))
}

#[handler]
async fn create_article(
    req: &mut Request,
    depot: &mut Depot,
) -> Result<(StatusCode, Json<Article>), StatusError> {
    let article = req
        .parse_json::<Article>()
        .await
        .map_err(|_| StatusError::bad_request().brief("expected a title"))?;
    store(depot)?.0.write().await.push(article.clone());
    Ok((StatusCode::CREATED, Json(article)))
}

fn service(store: Store) -> Service {
    Service::new(
        Router::with_path("articles")
            .hoop(affix_state::inject(store))
            .get(list_articles)
            .post(create_article),
    )
}

#[tokio::main]
async fn main() {
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service(Store::default())).await;
}

#[cfg(test)]
mod tests {
    use salvo::test::{ResponseExt, TestClient};

    use super::*;

    const URL: &str = "http://localhost/articles";

    #[tokio::test]
    async fn creates_and_lists_articles() {
        let service = service(Store::default());
        let article = Article {
            title: "Hello".to_owned(),
        };

        let res = TestClient::post(URL).json(&article).send(&service).await;
        assert_eq!(res.status_code, Some(StatusCode::CREATED));

        let articles = TestClient::get(URL)
            .send(&service)
            .await
            .take_json::<Vec<Article>>()
            .await
            .unwrap();
        assert_eq!(articles, [article]);
    }

    #[tokio::test]
    async fn rejects_an_article_without_title() {
        let mut res = TestClient::post(URL)
            .raw_json("{}")
            .add_header("accept", "application/json", true)
            .send(&service(Store::default()))
            .await;
        assert_eq!(res.status_code, Some(StatusCode::BAD_REQUEST));
        assert!(res.take_string().await.unwrap().contains("expected a title"));
    }
}
```

```bash
cargo test
# test tests::creates_and_lists_articles ... ok
# test tests::rejects_an_article_without_title ... ok
```

## Build a request

`TestClient` has a function for each method: `get`, `post`, `put`, `patch`, `delete`, `head`, `options`, `trace` and `query`. The URL must be absolute; the host matters only for routes that filter by host. An invalid URL or header value panics.

| Method | Effect |
| --- | --- |
| `query(name, value)`, `queries(pairs)` | Add query parameters, percent-encoded |
| `json(&value)`, `raw_json(text)` | JSON body and `Content-Type` |
| `form(&value)`, `raw_form(text)` | URL-encoded body and `Content-Type` |
| `text(text)`, `bytes(vec)` | Body as `text/plain` or `application/octet-stream` |
| `body(value)` | Body without a `Content-Type` |
| `add_header(name, value, overwrite)` | Set a header, or add another value with `false` |
| `basic_auth(user, Some(password))`, `bearer_auth(token)` | Set `Authorization` |
| `send(target)` | Run the request and return the `Response` |
| `build()` | Return the `Request` without sending it |

## Choose what to test

| Argument of `send` | What runs |
| --- | --- |
| `&service` | routing, all middleware and [error pages](/guide/concepts/catcher) |
| a `Router`, or an `Arc<Router>` | the same, in a `Service` with the default error pages |
| a handler | only that handler, without path parameters or middleware |

Send to `&service` when a test makes several requests. A `Router` is moved into the call.

## Read the response

`send` returns a [`Response`](/guide/concepts/response). The trait `ResponseExt` adds methods to read the body:

| Expression | Value |
| --- | --- |
| `res.status_code` | `Option<StatusCode>`, always `Some` after sending to a service or router |
| `res.headers().get("etag")` | `Option<&HeaderValue>` |
| `res.cookie("name")` | `Option<&Cookie>` |
| `res.take_string().await` | the text, decoded and decompressed |
| `res.take_json::<T>().await` | the deserialized body; fails on a compressed response |
| `res.take_bytes(None).await` | the bytes as sent |

The `take_` methods remove the body, so a second call returns an empty one.

## Test middleware and the Depot

Put a middleware in front of the handler that stores what the handler expects:

```rust
use salvo::test::{ResponseExt, TestClient};

#[handler]
async fn log_in_ann(depot: &mut Depot) {
    depot.insert_typed(User {
        name: "ann".to_owned(),
    });
}

#[tokio::test]
async fn shows_the_current_user() {
    let router = Router::new().hoop(log_in_ann).get(show_profile);
    let mut res = TestClient::get("http://localhost/").send(router).await;
    assert_eq!(res.take_string().await.unwrap(), "ann");
}

#[tokio::test]
async fn requires_a_user() {
    let res = TestClient::get("http://localhost/")
        .send(Router::new().get(show_profile))
        .await;
    assert_eq!(res.status_code, Some(StatusCode::UNAUTHORIZED));
}
```

## Send cookies back

`TestClient` does not store cookies. Copy them from one response to the next request:

```rust
use salvo::test::{ResponseExt, TestClient};

#[tokio::test]
async fn keeps_the_session() {
    let service = Service::new(
        Router::new()
            .push(Router::with_path("login").post(login))
            .push(Router::with_path("account").get(account)),
    );

    let res = TestClient::post("http://localhost/login").send(&service).await;
    let session = res.cookie("session").unwrap().value().to_owned();

    let mut res = TestClient::get("http://localhost/account")
        .add_header("cookie", format!("session={session}"), true)
        .send(&service)
        .await;
    assert_eq!(res.take_string().await.unwrap(), "session abc");
}
```

## Test a file upload

There is no builder for multipart forms. Write the body by hand; every line ends with `\r\n`:

```rust
use salvo::test::{ResponseExt, TestClient};

#[tokio::test]
async fn accepts_a_file() {
    let body = "--X\r\n\
        Content-Disposition: form-data; name=\"file\"; filename=\"a.txt\"\r\n\
        Content-Type: text/plain\r\n\
        \r\n\
        hello\r\n\
        --X--\r\n";
    let mut res = TestClient::post("http://localhost/upload")
        .add_header("content-type", "multipart/form-data; boundary=X", true)
        .body(body)
        .send(Router::with_path("upload").post(upload))
        .await;
    assert_eq!(res.take_string().await.unwrap(), "5 bytes");
}
```

## Test an event stream

`take_string` waits for the end of the body, so it works for [event streams](/guide/features/sse) that end:

```rust
use salvo::test::{ResponseExt, TestClient};

#[tokio::test]
async fn counts_down() {
    let mut res = TestClient::get("http://localhost/")
        .send(Router::new().get(countdown))
        .await;
    assert_eq!(res.take_string().await.unwrap(), "data: 2\n\ndata: 1\n\n");
}
```

For an endless stream, let the handler take its source from the Depot and give it a finite one in the test.

## Use a real server

`TestClient` does not go through a connection. `req.remote_addr()` is unknown, and WebSocket, WebTransport, TLS and HTTP version handling cannot be tested with it. Bind to port 0 to get a free port, and use a real client:

```rust
use salvo::conn::Acceptor;

async fn start(router: Router) -> String {
    let acceptor = TcpListener::new("127.0.0.1:0").bind().await;
    let addr = acceptor.holdings()[0]
        .local_addr
        .clone()
        .into_std()
        .expect("the listener has an IP address");
    tokio::spawn(async move { Server::new(acceptor).serve(router).await });
    format!("http://{addr}")
}

#[tokio::test]
async fn answers_over_tcp() {
    let url = start(Router::new().get(hello)).await;
    let text = reqwest::get(url).await.unwrap().text().await.unwrap();
    assert_eq!(text, "Hello World");
}
```

This example uses the crate `reqwest`. For [WebSocket](/guide/features/websocket), connect a client such as `tokio-tungstenite` to the same address. The server stops when the runtime of the test ends.

## Related

- [Shared state](/guide/features/affix-state)
- [Response](/guide/concepts/response)
- [Depot](/guide/concepts/depot)
- [Example: todos](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/todos)
