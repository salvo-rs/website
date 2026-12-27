---
title: 用方法编写 Handler
description: 用 craft 宏把结构体的方法变成 Handler 和 OpenAPI Endpoint，让它们共享结构体中的状态。
---

# 用方法编写 Handler

`#[craft]` 标在 `impl` 块上，可以把其中的方法变成 Handler。这些 Handler 共享结构体的字段（例如数据库连接池），不需要再从 [Depot](/guide/concepts/depot) 里取。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["craft", "oapi"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

`#[craft(endpoint)]` 以及 `JsonBody` 等提取器需要 `oapi`。如果只用 `#[craft(handler)]` 搭配 `Request`、`Depot` 和 `Response`，可以去掉它。

## 示例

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

被标记的方法会变成创建 Handler 的函数：`service.list_articles()` 并不执行方法体，而是返回一个 Handler，交给 Router 使用。除此之外，参数、提取器、返回类型都与普通的 [Handler](/guide/concepts/handler) 一样。

## 选择 handler 还是 endpoint

| 属性 | 生成 |
| --- | --- |
| `#[craft(handler)]` | 普通 Handler，等同于 `#[handler]`。不接受参数，也不会出现在 OpenAPI 文档中。 |
| `#[craft(endpoint)]` | 带 OpenAPI 描述的 Handler，等同于 `#[endpoint]` |
| `#[craft(endpoint(...))]` | 同上，可以带 [`#[endpoint]` 的参数](/guide/features/openapi) |

方法上的文档注释和 `#[deprecated]` 会写入 OpenAPI operation。没有 `#[craft(...)]` 标记的方法仍是普通方法。

## 选择接收者

| 接收者 | 如何创建 Handler | 状态 |
| --- | --- | --- |
| `self: Arc<Self>` 或 `self: &Arc<Self>` | 在 `Arc<ArticleService>` 上调用 `service.list_articles()` | 所有 Handler 共享 |
| `&self` | 在值或它的 `Arc` 上调用 `service.list_articles()` | 每次调用都为该 Handler 克隆一份，因此类型必须实现 `Clone` |
| 无 | `ArticleService::health()` | 无 |

拿不准时用 `Arc<Self>`。如果每个字段克隆起来都很便宜，而且克隆后仍共享内容（例如 `sqlx::PgPool`），用 `&self` 更方便：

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

## 在服务内部组装 Router

创建 Handler 只是普通的函数调用，所以服务可以自己组装路由：

```rust
use std::sync::Arc;

fn article_routes(service: &Arc<ArticleService>) -> Router {
    Router::with_path("articles")
        .get(service.list_articles())
        .post(service.create_article())
        .push(Router::with_path("{id}").get(service.show_article()))
}
```

## 行为说明

- `&mut self`、`self` 和 `Box<Self>` 这几种接收者无法编译。会变化的数据请放进锁、原子类型或连接池。
- 使用 `&self` 时，计数器这类普通字段会复制到每个 Handler 中。对结构体内的 `Arc` 或连接池所做的修改对所有 Handler 可见，其他字段则无法修改。
- `impl` 块本身也要标上 `#[craft]`。漏掉时，方法上的 `#[craft(...)]` 不起任何作用：调用会直接执行方法而不是返回 Handler，编译器会在把结果传给 Router 的地方报错。
- 被标记的方法可以用在泛型结构体上，也可以使用 `Self::PAGE_SIZE` 这样的关联常量。

## 相关内容

- [Handler](/guide/concepts/handler)
- [共享状态](/guide/features/affix-state)
- [OpenAPI](/guide/features/openapi)
- [示例：craft](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/craft)
