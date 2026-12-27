---
title: Quick start
description: Create a Salvo project, run a first server, and build a small JSON API with path parameters, request bodies and error responses.
---

# Quick start

This page goes from an empty directory to a small JSON API. You need Rust 1.95 or later; check with `rustc --version`.

## Create the project

```bash
cargo new hello-salvo
cd hello-salvo
cargo add salvo@2.0.0-rc.3
cargo add tokio --features macros,rt-multi-thread
```

Always give the version. `cargo add salvo` without it does not select a release candidate.

## Run a server

Replace `src/main.rs`:

```rust
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello World"
}

#[tokio::main]
async fn main() {
    let router = Router::new().get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

Start it with `cargo run`, then send a request from another terminal:

```bash
curl http://127.0.0.1:8698
# Hello World
```

Four parts work together here:

- `#[handler]` turns the function into a [Handler](/guide/concepts/handler). What it returns becomes the response.
- The [Router](/guide/concepts/router) selects a handler by path and method.
- `TcpListener` binds the address. Use `0.0.0.0:8698` to accept connections from other machines.
- The `Server` accepts connections until it is stopped.

## Build a JSON API

The next version stores articles in memory. It needs `serde` for JSON, the `affix-state` feature to share the store with the handlers, and the lock from Tokio:

```bash
cargo add serde --features derive
cargo add salvo@2.0.0-rc.3 --features affix-state
cargo add tokio --features sync
```

Replace `src/main.rs` again:

```rust
use std::collections::BTreeMap;
use std::sync::Arc;

use salvo::extract::{JsonBody, PathParam};
use salvo::prelude::*;
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

#[derive(Clone, Serialize)]
struct Article {
    id: u64,
    title: String,
}

#[derive(Deserialize)]
struct NewArticle {
    title: String,
}

type Store = Arc<RwLock<BTreeMap<u64, Article>>>;

fn get_store(depot: &Depot) -> Result<Store, StatusError> {
    depot
        .get_typed::<Store>()
        .cloned()
        .map_err(|_| StatusError::internal_server_error())
}

#[handler]
async fn list_articles(depot: &mut Depot) -> Result<Json<Vec<Article>>, StatusError> {
    let store = get_store(depot)?;
    let articles = store.read().await.values().cloned().collect();
    Ok(Json(articles))
}

#[handler]
async fn show_article(
    id: PathParam<u64>,
    depot: &mut Depot,
) -> Result<Json<Article>, StatusError> {
    let store = get_store(depot)?;
    let article = store.read().await.get(&id.into_inner()).cloned();
    article
        .map(Json)
        .ok_or_else(|| StatusError::not_found().brief("article not found"))
}

#[handler]
async fn create_article(
    input: JsonBody<NewArticle>,
    depot: &mut Depot,
) -> Result<(StatusCode, Json<Article>), StatusError> {
    let title = input.into_inner().title;
    if title.trim().is_empty() {
        return Err(StatusError::bad_request().brief("title must not be empty"));
    }
    let store = get_store(depot)?;
    let mut articles = store.write().await;
    let id = articles.last_key_value().map_or(1, |(id, _)| id + 1);
    let article = Article { id, title };
    articles.insert(id, article.clone());
    Ok((StatusCode::CREATED, Json(article)))
}

#[handler]
async fn delete_article(
    id: PathParam<u64>,
    depot: &mut Depot,
) -> Result<StatusCode, StatusError> {
    let store = get_store(depot)?;
    match store.write().await.remove(&id.into_inner()) {
        Some(_) => Ok(StatusCode::NO_CONTENT),
        None => Err(StatusError::not_found().brief("article not found")),
    }
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("articles")
        .hoop(affix_state::inject(Store::default()))
        .get(list_articles)
        .post(create_article)
        .push(
            Router::with_path("{id:num}")
                .get(show_article)
                .delete(delete_article),
        );

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

Create an article and read it back:

```bash
curl http://127.0.0.1:8698/articles --json '{"title":"First article"}'
# {"id":1,"title":"First article"}
curl http://127.0.0.1:8698/articles/1
# {"id":1,"title":"First article"}
```

Errors have the right status without extra code:

```bash
curl http://127.0.0.1:8698/articles/99 -H 'Accept: application/json'
# {"error":{"code":404,"name":"Not Found","brief":"article not found"}}
curl http://127.0.0.1:8698/articles --json '{"name":"no title"}'
# {"error":{"code":400,"name":"Bad Request","brief":"parse http data failed"}}
curl -i -X PUT http://127.0.0.1:8698/articles
# HTTP/1.1 405 Method Not Allowed
# allow: GET, HEAD, POST
```

- `PathParam` and `JsonBody` are [extractors](/guide/concepts/extractors). If the value is missing or invalid, the handler is not called and the response is 400.
- `StatusError` is the simplest error type. The [Catcher](/guide/concepts/catcher) writes its body as JSON, HTML, XML or plain text, depending on the `Accept` header.
- [`affix_state`](/guide/features/affix-state) puts the store into the [Depot](/guide/concepts/depot) of every request. A real application puts its [database pool](/guide/topics/working-with-database) there.

## Next steps

- [Middleware](/guide/concepts/middleware): run code before and after handlers
- [Error handling](/guide/topics/handle-error): map your own error type to responses
- [OpenAPI](/guide/features/openapi): generate API documentation from handlers
- [Testing](/guide/topics/testing): test a router without a network connection
- [Deployment](/guide/topics/deployment): build and run the server in production
