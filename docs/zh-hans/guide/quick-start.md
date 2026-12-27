---
title: 快速开始
description: 创建 Salvo 项目，运行第一个服务器，再写一个包含路径参数、请求体和错误响应的 JSON API。
---

# 快速开始

本页从空目录开始，完成一个小型 JSON API。需要 Rust 1.95 或更高版本，可以用 `rustc --version` 查看。

## 创建项目

```bash
cargo new hello-salvo
cd hello-salvo
cargo add salvo@2.0.0-rc.3
cargo add tokio --features macros,rt-multi-thread
```

务必写上版本号。不带版本号的 `cargo add salvo` 不会选择候选版本。

## 运行服务器

替换 `src/main.rs`：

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

用 `cargo run` 启动，然后在另一个终端发送请求：

```bash
curl http://127.0.0.1:8698
# Hello World
```

这里有四个部分在配合工作：

- `#[handler]` 把函数变成 [Handler](/guide/concepts/handler)，它的返回值就是响应。
- [Router](/guide/concepts/router) 根据路径和请求方法选择 Handler。
- `TcpListener` 绑定地址。需要接受其他机器的连接时使用 `0.0.0.0:8698`。
- `Server` 持续接受连接，直到被停止。

## 编写 JSON API

接下来的版本把文章保存在内存中。它需要用 `serde` 处理 JSON，用 `affix-state` Feature 在 Handler 之间共享数据，还需要 Tokio 的锁：

```bash
cargo add serde --features derive
cargo add salvo@2.0.0-rc.3 --features affix-state
cargo add tokio --features sync
```

再次替换 `src/main.rs`：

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

创建一篇文章，再读取它：

```bash
curl http://127.0.0.1:8698/articles --json '{"title":"First article"}'
# {"id":1,"title":"First article"}
curl http://127.0.0.1:8698/articles/1
# {"id":1,"title":"First article"}
```

不需要额外的代码，错误就有正确的状态码：

```bash
curl http://127.0.0.1:8698/articles/99 -H 'Accept: application/json'
# {"error":{"code":404,"name":"Not Found","brief":"article not found"}}
curl http://127.0.0.1:8698/articles --json '{"name":"no title"}'
# {"error":{"code":400,"name":"Bad Request","brief":"parse http data failed"}}
curl -i -X PUT http://127.0.0.1:8698/articles
# HTTP/1.1 405 Method Not Allowed
# allow: GET, HEAD, POST
```

- `PathParam` 和 `JsonBody` 是[提取器](/guide/concepts/extractors)。值不存在或无效时不会调用 Handler，直接返回 400。
- `StatusError` 是最简单的错误类型。[Catcher](/guide/concepts/catcher) 根据 `Accept` 请求头，把它写成 JSON、HTML、XML 或纯文本。
- [`affix_state`](/guide/features/affix-state) 把数据放进每个请求的 [Depot](/guide/concepts/depot)。真实的应用会在这里放[数据库连接池](/guide/topics/working-with-database)。

## 下一步

- [中间件](/guide/concepts/middleware)：在 Handler 前后执行代码
- [错误处理](/guide/topics/handle-error)：把自己的错误类型映射为响应
- [OpenAPI](/guide/features/openapi)：由 Handler 生成 API 文档
- [测试](/guide/topics/testing)：不经过网络测试 Router
- [部署](/guide/topics/deployment)：构建并在生产环境运行服务器
