---
title: Handler
description: 用 handler 宏编写 Handler，了解可用的参数和返回类型、错误的返回方式，以及如何手动实现 Handler trait。
---

# Handler

Handler 是读取请求并写出响应的异步函数。`#[handler]` 宏把函数变成实现了 `Handler` trait 的类型。路由处理函数和中间件都是 Handler。

## 依赖

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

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

## 参数

只声明用得到的参数，顺序随意。

| 参数 | 用途 |
| --- | --- |
| `req: &mut Request` | [读取请求](/guide/concepts/request) |
| `res: &mut Response` | [写出响应](/guide/concepts/response) |
| `depot: &mut Depot` | [与请求同生命周期的数据](/guide/concepts/depot) |
| `ctrl: &mut FlowCtrl` | [控制 Handler 链](/guide/concepts/middleware) |
| `conn: &mut ConnCtrl` | 关闭连接：`graceful_shutdown()` 在响应完成后关闭，`abort()` 立即关闭 |
| 其他类型，按值传入 | [提取器](/guide/concepts/extractors)，例如 `JsonBody<T>`、`QueryParam<T>` 或派生了 `Extractible` 的类型 |

- 也可以使用 `&Request`、`&Depot` 等不可变引用。
- 宏按类型名识别前五种类型，其他引用类型会导致编译错误。
- `PathParam`、`QueryParam`、`HeaderParam` 和 `CookieParam` 用参数名（去掉开头的下划线）作为要查找的名字。
- 提取失败时不会调用 Handler，响应由提取器的错误生成。该错误没有设置错误状态码时，状态码为 400。

## 返回值

Handler 可以返回任何实现了 [`Writer`](/guide/concepts/writer) 的类型；自己写 `res` 时也可以没有返回值。

| 类型 | 响应 |
| --- | --- |
| `()` | 不改变响应 |
| `&'static str`、`String`、`Cow<'static, str>` | `text/plain; charset=utf-8` |
| `Vec<u8>`、`Bytes`、`&'static [u8]` | `application/octet-stream` |
| `Json<T>` | `application/json; charset=utf-8` |
| `Text::Html(s)`、`Text::Css(s)`、`Text::Js(s)` 等 | 对应的内容类型 |
| `Redirect` | `Location` 响应头和 3xx 状态码 |
| `StatusCode` | 只有状态码，没有响应体 |
| `StatusError` | 状态码，响应体由 [Catcher](/guide/concepts/catcher) 生成 |
| `Option<T>` | `T`；`None` 时为 404 |
| `Result<T, E>` | `T` 或 `E`，两者都必须实现 `Writer` |
| `(A, B)`，最多 8 个元素 | 从左到右依次写出每个元素 |

没有 Handler 设置状态码时，状态码为 200。已经设置的 `Content-Type` 响应头会保留。

## 返回错误

只要函数的错误类型实现了 `Writer`，就可以使用 `?`。最简单的是 `StatusError`：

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

启用 `anyhow` 或 `eyre` Feature 后，也可以返回 `Result<T, anyhow::Error>` 和 `Result<T, eyre::Report>`，这类错误会记录到日志，并返回 500。把自己的错误类型映射为响应的方法见[错误处理](/guide/topics/handle-error)。

:::warning
只写出文本的错误类型不会改变状态码。在 `Result<String, String>` 中返回 `Err("not found".to_owned())`，响应是 `200 OK`。
:::

## 在 Handler 中保存配置

把 `#[handler]` 加在含有 `handle` 方法的 `impl` 块上，Handler 就可以带字段。参数规则与函数相同。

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

数据库连接池等由许多 Handler 共用的值，见[共享状态](/guide/features/affix-state)。

## 泛型 Handler

带类型参数的函数会变成泛型结构体，用 `new` 创建：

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

## 手动实现 trait

宏不是必需的。直接实现 `Handler` 可以拿到全部参数：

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

## 组合 Handler

最多 8 个 Handler 组成的元组也是 Handler，会依次执行。`hoop` 给单个 Handler 加中间件：

```rust
let router = Router::with_path("articles/{id}")
    .get((load_article, show_article))
    .post(show_article.hoop(require_login));
```

## 行为说明

- Handler 必须满足 `Send + Sync + 'static`。同一个值会同时处理所有请求，需要修改的字段请使用锁或原子类型。
- `#[handler]` 也可以用在非 `async` 函数上。两种函数里都不要阻塞，耗时的同步工作请放进 `tokio::task::spawn_blocking`。
- 闭包不是 Handler。
- 函数名会变成一个单元结构体。同一模块中的局部变量不能与它同名，例如存在名为 `body` 的 Handler 时，`let body = ...` 无法编译。`#[tokio::main]` 会创建名为 `body` 的变量，因此同一文件里的 Handler 不要叫这个名字。
- 在路由上看到 `the trait Handler is not implemented` 错误，通常是漏写了 `#[handler]`。

## 相关内容

- [提取器](/guide/concepts/extractors)
- [Writer](/guide/concepts/writer)
- [中间件](/guide/concepts/middleware)
- [Handler 的 API 文档](https://docs.rs/salvo/2.0.0-rc.3/salvo/trait.Handler.html)
