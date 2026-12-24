---
title: Handlers from methods
description: Turn the methods of a struct into handlers and OpenAPI endpoints with the craft macro, so that they share the state of the struct.
---

# Handlers from methods

`#[craft]` on an `impl` block turns its methods into handlers. The handlers share the fields of the struct, such as a database pool, without looking anything up in the [Depot](/guide/concepts/depot).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["craft", "oapi"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

`oapi` is needed for `#[craft(endpoint)]` and for extractors such as `JsonBody`. Leave it out if you only use `#[craft(handler)]` with `Request`, `Depot` and `Response`.

## Example

```rust
use std::sync::{Arc, RwLock};

use salvo::oapi::extract::{JsonBody, PathParam};
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize, ToSchema)]
struct Article {
    id: u64,
    title: String,
}

#[derive(Default)]
struct ArticleService {
    articles: RwLock<Vec<Article>>,
}

#[craft]
impl ArticleService {
    /// List the articles.
    #[craft(endpoint(tags("articles")))]
    async fn list_articles(self: Arc<Self>) -> Json<Vec<Article>> {
        Json(self.articles.read().expect("lock poisoned").clone())
    }

    /// Create an article.
    #[craft(endpoint(tags("articles"), status_codes(201)))]
    async fn create_article(self: Arc<Self>, article: JsonBody<Article>) -> StatusCode {
        let article = article.into_inner();
        self.articles.write().expect("lock poisoned").push(article);
        StatusCode::CREATED
    }

    /// Show an article.
    #[craft(endpoint(tags("articles"), status_codes(200, 404)))]
    async fn show_article(
        self: Arc<Self>,
        id: PathParam<u64>,
    ) -> Result<Json<Article>, StatusError> {
        let id = id.into_inner();
        let articles = self.articles.read().expect("lock poisoned");
        let article = articles.iter().find(|article| article.id == id);
        article
            .cloned()
            .map(Json)
            .ok_or_else(StatusError::not_found)
    }

    #[craft(handler)]
    fn health() -> &'static str {
        "ok"
    }
}

#[tokio::main]
async fn main() {
    let service = Arc::new(ArticleService::default());
    let router = Router::new()
        .push(Router::with_path("health").get(ArticleService::health()))
        .push(
            Router::with_path("articles")
                .get(service.list_articles())
                .post(service.create_article())
                .push(Router::with_path("{id}").get(service.show_article())),
        );
    let doc = OpenApi::new("Articles", "1.0.0").merge_router(&router);
    let router = router.push(doc.into_router("/api-doc/openapi.json"));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -X POST -H 'content-type: application/json' \
  -d '{"id":1,"title":"Hello"}' http://127.0.0.1:8698/articles
curl http://127.0.0.1:8698/articles/1
# {"id":1,"title":"Hello"}
```

A marked method becomes a function that creates a handler: `service.list_articles()` does not run the method, it returns the handler that you give to the router. Everything else about the method, such as its parameters, extractors and return type, works as in a [handler](/guide/concepts/handler).

## Choose between handler and endpoint

| Attribute | Creates |
| --- | --- |
| `#[craft(handler)]` | A handler, as `#[handler]` does. It takes no arguments and does not appear in the OpenAPI document. |
| `#[craft(endpoint)]` | A handler with an OpenAPI description, as `#[endpoint]` does |
| `#[craft(endpoint(...))]` | The same, with the [arguments of `#[endpoint]`](/guide/features/openapi) |

Doc comments and `#[deprecated]` on the method end up in the OpenAPI operation. Methods without a `#[craft(...)]` attribute stay ordinary methods.

## Choose a receiver

| Receiver | Create the handler with | State |
| --- | --- | --- |
| `self: Arc<Self>` or `self: &Arc<Self>` | `service.list_articles()` on an `Arc<ArticleService>` | Shared by all handlers |
| `&self` | `service.list_articles()` on the value or on an `Arc` of it | Each call clones the value for its handler, so the type must be `Clone` |
| none | `ArticleService::health()` | None |

Use `Arc<Self>` when in doubt. `&self` is convenient when every field is cheap to clone and shares its content, as a `sqlx::PgPool` does:

```rust
#[derive(Clone)]
struct UserService {
    pool: sqlx::PgPool,
}

#[craft]
impl UserService {
    #[craft(handler)]
    async fn count_users(&self) -> Result<String, StatusError> {
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM users")
            .fetch_one(&self.pool)
            .await
            .map_err(|_| StatusError::internal_server_error())?;
        Ok(count.to_string())
    }
}
```

## Build the router inside the service

The handlers are created by ordinary calls, so a service can assemble its own routes:

```rust
use std::sync::Arc;

fn article_routes(service: &Arc<ArticleService>) -> Router {
    Router::with_path("articles")
        .get(service.list_articles())
        .post(service.create_article())
        .push(Router::with_path("{id}").get(service.show_article()))
}
```

## Behavior

- `&mut self`, `self` and `Box<Self>` receivers do not compile. Put data that changes behind a lock, an atomic or a pool.
- With `&self`, a plain field such as a counter is copied into each handler. Changes to an `Arc` or a pool inside the struct are visible to all of them; changes to anything else are not possible.
- The `impl` block needs `#[craft]` as well. Without it, `#[craft(...)]` on a method does nothing: the call runs the method instead of returning a handler, and the compiler complains where you pass the result to the router.
- Generic structs and constants such as `Self::PAGE_SIZE` work in marked methods.

## Related

- [Handler](/guide/concepts/handler)
- [Shared state](/guide/features/affix-state)
- [OpenAPI](/guide/features/openapi)
- [Example: craft](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/craft)
