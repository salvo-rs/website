---
title: 响应
description: 设置状态码、Header 和 Cookie，输出文本、HTML、JSON 和重定向，流式发送响应体，并了解哪些调用追加、哪些替换。
---

# 响应

`Response` 是 Salvo 发回客户端的内容。Handler 可以返回一个能自行写入响应的值，也可以通过参数 `res: &mut Response` 直接设置状态码、Header 和响应体。

## 依赖

本页的内容都在默认 Feature 中，`serde` 只在输出 JSON 时需要：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::http::cookie::Cookie;
use salvo::prelude::*;
use serde::Serialize;

#[derive(Serialize)]
struct Article {
    id: u64,
    title: String,
}

#[handler]
async fn show_article() -> Json<Article> {
    Json(Article {
        id: 1,
        title: "Hello".to_owned(),
    })
}

#[handler]
async fn create_article(res: &mut Response) -> Result<(), salvo::Error> {
    res.status_code(StatusCode::CREATED);
    res.add_header("location", "/articles/1", true)?;
    res.add_cookie(
        Cookie::build(("last_article", "1"))
            .path("/")
            .http_only(true)
            .build(),
    );
    res.render(Text::Plain("created"));
    Ok(())
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("articles")
        .post(create_article)
        .push(Router::with_path("{id}").get(show_article));
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/articles/1
# {"id":1,"title":"Hello"}
curl -i -X POST http://127.0.0.1:8698/articles
# HTTP/1.1 201 Created
# location: /articles/1
# content-type: text/plain; charset=utf-8
# set-cookie: last_article=1; HttpOnly; Path=/
```

## 输出响应体

`res.render(value)` 接受所有实现了 [`Scribe`](/guide/concepts/writer) 的类型。从 Handler 返回同样的值，效果相同。

| 值 | Content-Type |
| --- | --- |
| `&str`、`String` | `text/plain; charset=utf-8` |
| `Text::Html(..)`、`Text::Css(..)`、`Text::Js(..)`、`Text::Xml(..)`、`Text::Csv(..)`、`Text::Json(..)` | 对应的类型，带 `charset=utf-8` |
| `Json(value)` | `application/json; charset=utf-8` |
| `Vec<u8>`、`&[u8]`、`Bytes` | `application/octet-stream` |
| `StatusCode` | 只设置状态码 |
| `Redirect` | 只设置状态码和 `Location` |
| `StatusError` | 错误页面，见[错误页面](/guide/concepts/catcher) |

```rust
res.render(Text::Html("<h1>Hello</h1>"));
```

`Text` 还有 `Plain`、`Atom`、`Rss` 和 `Rdf` 变体。`Text::Html` 不做任何转义，来自用户的内容要自行转义，或者使用[模板](/guide/topics/use-template-engine)。

## 设置状态码

```rust
res.status_code(StatusCode::ACCEPTED);
res.render_with_status(StatusCode::CREATED, Json(article()));
```

通过返回值设置时使用元组：`(StatusCode::CREATED, Json(article))`。

没有设置状态码时，匹配到路由的响应为 200。错误状态码如果没有响应体，会得到[错误页面](/guide/concepts/catcher)。在中间件里，设置 3xx、4xx 或 5xx 会跳过剩余的 Handler；设置 2xx 却没有调用 `call_next` 也一样，见[中间件](/guide/concepts/middleware)。

## 设置 Header

```rust
use salvo::http::HeaderValue;
use salvo::http::header::CACHE_CONTROL;

res.headers_mut()
    .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));

res.add_header("x-request-cost", 12, true)?;
```

`add_header` 的最后一个参数是 `overwrite`：`true` 覆盖已有的值，`false` 再追加一个。名称或值不能作为 Header 时（例如值中有换行符）返回 `Err`。

## 设置和删除 Cookie

```rust
use salvo::http::cookie::time::Duration;
use salvo::http::cookie::{Cookie, SameSite};

res.add_cookie(
    Cookie::build(("theme", "dark"))
        .path("/")
        .secure(true)
        .http_only(true)
        .same_site(SameSite::Lax)
        .max_age(Duration::days(30))
        .build(),
);

res.remove_cookie_with(Cookie::build(("cart", "")).path("/").build());
```

只有 path 和 domain 与设置时相同，浏览器才会删除 Cookie。`remove_cookie("cart")` 两者都不带。Cookie 的值会经过百分号编码。登录状态请用 [Session](/guide/features/session)。

## 重定向

| 构造方法 | 状态码 | 用途 |
| --- | --- | --- |
| `Redirect::other(uri)` | 303 | 表单提交之后，浏览器改用 GET 继续访问 |
| `Redirect::found(uri)` | 302 | 临时重定向，浏览器通常把 POST 改为 GET |
| `Redirect::temporary(uri)` | 307 | 临时重定向，保留方法和请求体 |
| `Redirect::permanent(uri)` | 308 | 永久重定向，保留方法和请求体 |
| `Redirect::with_status_code(code, uri)?` | 任意 3xx | 目标无效时返回 `Err` |

目标不是合法的 Header 值时，前四个方法会 panic。目标不是常量时请用 `with_status_code`，并且只接受客户端传来的站内路径：

```rust
fn is_local_path(target: &str) -> bool {
    target.starts_with('/')
        && !target.starts_with("//")
        && !target.contains(|c: char| c == '\\' || c.is_control())
}

#[handler]
async fn after_login(req: &mut Request) -> Result<Redirect, StatusError> {
    let target = req
        .query::<String>("next")
        .filter(|target| is_local_path(target))
        .unwrap_or_else(|| "/".to_owned());
    Redirect::with_status_code(StatusCode::SEE_OTHER, target)
        .map_err(|_| StatusError::bad_request())
}
```

## 追加还是替换

| 调用 | 对已写入字节的影响 |
| --- | --- |
| 用 `render` 输出文本或字节、`write_body(bytes)` | 追加 |
| `render(Json(..))` | 替换 |
| `render(StatusError)`，或作为 `Err` 返回 | 丢弃 |
| `body(value)`、`replace_body(value)`、`stream(..)`、`channel()` | 替换 |

:::warning
`render` 只在没有 `Content-Type` 时才设置它。如果中间件先输出了文本，Handler 再输出 `Json`，这段 JSON 会以 `text/plain` 发送。遇到这种情况先删除该 Header：`res.headers_mut().remove("content-type");`。
:::

响应体是数据流时，`write_body` 返回 `Err`。

## 流式响应

`stream` 会在 `Stream` 产生数据时逐项发送。这里的 `Stream` 来自 `futures-util = "0.3"`，另外还需要 `bytes = "1"`：

```rust
use std::convert::Infallible;

use bytes::Bytes;
use futures_util::{StreamExt, stream};

#[handler]
async fn export(res: &mut Response) -> Result<(), salvo::Error> {
    res.add_header("content-type", "text/csv; charset=utf-8", true)?;
    let rows = stream::iter(1..=1000)
        .map(|id| Ok::<_, Infallible>(Bytes::from(format!("{id}\n"))));
    res.stream(rows);
    Ok(())
}
```

`channel` 返回一个发送端，交给生成响应体的任务使用：

```rust
use std::time::Duration;

#[handler]
async fn progress(res: &mut Response) -> Result<(), salvo::Error> {
    res.add_header("content-type", "text/plain; charset=utf-8", true)?;
    let mut sender = res.channel();
    tokio::spawn(async move {
        for step in 1..=3 {
            if sender.send_data(format!("step {step}\n")).await.is_err() {
                return; // The client is gone.
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
    Ok(())
}
```

- 数据流结束或发送端被 drop 时，响应体结束。
- 客户端读取较慢时，`send_data` 会等待。
- 两者都不会设置 `Content-Type`。
- 状态码在第一项数据之前就已发出，所以流中出现 `Err` 或调用 `sender.send_error(..)` 时，只能中断连接。
- 发送文件请用[发送文件](/guide/topics/send-file)，发送事件请用[服务器推送事件](/guide/features/sse)。

## 修改最终响应

`after_response_hook` 注册一个函数，它在所有 Handler 和错误页面之后看到响应。这些函数按注册顺序同步执行：

```rust
#[handler]
async fn no_store_errors(res: &mut Response) {
    res.after_response_hook(|_req, res| {
        if res.status_code.is_some_and(|code| code.is_client_error()) {
            res.headers_mut()
                .insert("cache-control", "no-store".parse().expect("valid header"));
        }
    });
}
```

这个函数可以修改状态码、Header 和响应体，但此时再设置错误状态码不会生成错误页面。

## 行为说明

- 返回值为 `Option<T>` 时，`None` 对应 404。
- `HEAD` 请求以及状态码 1xx、204、205、304 的响应体会被移除。
- `Json` 序列化失败时返回 500 并记录日志。
- `StatusError` 还会移除描述原响应体的 Header，例如 `Content-Type`、`Content-Length`、`Content-Disposition` 和 `ETag`。
- 不带括号的 `res.status_code` 是字段，类型为 `Option<StatusCode>`，在被设置之前是 `None`。

## 相关内容

- [Writer 与 Scribe](/guide/concepts/writer)
- [错误页面](/guide/concepts/catcher)
- [发送文件](/guide/topics/send-file)
- [错误处理](/guide/topics/handle-error)
- [示例：body-channel](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/body-channel)
