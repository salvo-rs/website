---
title: 请求
description: 从 Request 读取路径参数、查询、Header、Cookie、表单、文件和 JSON，处理解析错误并设置大小限制。
---

# 请求

`Request` 包含客户端发来的全部内容。在 Handler 中写上参数 `req: &mut Request`，就可以按名称读取其中的值。如果要把多个值收集到一个结构体，请用[提取器](/guide/concepts/extractors)。

## 依赖

本页的内容都在默认 Feature 中：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::http::ParseError;
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct NewArticle {
    title: String,
}

#[derive(Serialize)]
struct Article {
    id: u64,
    author: u64,
    title: String,
    draft: bool,
}

#[handler]
async fn create_article(req: &mut Request) -> Result<Json<Article>, ParseError> {
    let author = req.try_param::<u64>("user_id")?;
    let draft = req.query::<bool>("draft").unwrap_or(false);
    let input = req.parse_json::<NewArticle>().await?;
    Ok(Json(Article {
        id: 1,
        author,
        title: input.title,
        draft,
    }))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("users/{user_id}/articles").post(create_article);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl --json '{"title":"Hello"}' 'http://127.0.0.1:8698/users/7/articles?draft=true'
# {"id":1,"author":7,"title":"Hello","draft":true}
curl -s --json '{"titel":"Hello"}' -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8698/users/7/articles
# 400
```

## 读取单个值

`T` 可以是任何实现了 `serde::Deserialize` 的类型，例如 `u64`、`bool`、`String`、`&str`、`Vec<T>` 或枚举。

| 方法 | 读取来源 | 返回值 |
| --- | --- | --- |
| `req.param::<T>("id")` | 匹配到的路由中的路径参数 | `Option<T>` |
| `req.query::<T>("page")` | 查询字符串 | `Option<T>` |
| `req.header::<T>("user-agent")` | Header，名称不区分大小写 | `Option<T>` |
| `req.cookie("theme")` | Cookie | `Option<&Cookie<'static>>`，用 `.value()` 取值 |
| `req.form::<T>("title").await` | URL 编码或 multipart 表单的字段 | `Option<T>` |
| `req.form_or_query::<T>("q").await` | 先查表单，再查查询字符串 | `Option<T>` |
| `req.query_or_form::<T>("q").await` | 先查查询字符串，再查表单 | `Option<T>` |
| `req.file("avatar").await` | 上传的文件，见[上传文件](/guide/topics/upload-file) | `Option<&FilePart>` |

```rust
let id = req.param::<u64>("id").ok_or_else(StatusError::not_found)?;
let page = req.query::<u32>("page").unwrap_or(1);
let agent = req.header::<String>("user-agent");
let theme = req.cookie("theme").map(|cookie| cookie.value().to_owned());
let title = req.form::<String>("title").await;
```

同一个名称出现多次时（例如 `?tag=a&tag=b`），标量类型取第一个值，`Vec<T>` 取全部。

## 区分缺失和无效

上面的方法在值缺失和无法转换时都返回 `None`。它们各有一个 `try_` 版本（`try_param`、`try_query`、`try_header`、`try_form`、`try_file` 等），返回 `Result<T, ParseError>`：

```rust
use salvo::http::ParseError;

let page = match req.try_query::<u32>("page") {
    Ok(page) => page,
    Err(ParseError::NotExist) => 1,
    Err(_) => return Err(StatusError::bad_request().brief("page must be a number").into()),
};
```

| `ParseError` | 原因 | 从 Handler 返回时的状态码 |
| --- | --- | --- |
| `NotExist` | 没有这个路径参数、查询参数或表单字段 | 400 |
| `Deserialize` | 值无法转换为 `T`；`try_header` 找不到 Header 时也是它 | 400 |
| `InvalidContentType` | 调用 `parse_json`、`parse_form` 或 `parse_body` 时 `Content-Type` 不符 | 400 |
| `NotFormData` | 对非表单请求调用 `form_data`、`try_form` 或 `try_file` | 400 |
| `SerdeJson` | JSON 格式错误，或成员缺失、类型不符 | 400 |
| `PayloadTooLarge` | 请求体超过大小限制，或表单的 part 过多 | 413 |

`ParseError` 还有其他变体，并且标记为 `#[non_exhaustive]`。客户端只会看到固定文本 `parse http data failed`，看不到细节。用 `?` 把它转换为 `salvo::Error` 后，所有变体都会变成 500，因此请直接返回 `ParseError`，或映射为自己的错误类型。

## 整体解析为一个类型

这些方法用 serde 反序列化请求的某一部分，返回 `ParseResult<T>`，即 `Result<T, ParseError>` 的别名：

| 方法 | 读取来源 |
| --- | --- |
| `req.parse_params::<T>()` | 全部路径参数 |
| `req.parse_queries::<T>()` | 查询字符串 |
| `req.parse_headers::<T>()` | Header |
| `req.parse_cookies::<T>()` | Cookie |
| `req.parse_json::<T>().await` | 请求体；`Content-Type` 必须是 `application/json` 或 `application/*+json` |
| `req.parse_form::<T>().await` | 请求体；URL 编码或 multipart |
| `req.parse_body::<T>().await` | JSON 或表单，由 `Content-Type` 决定 |
| `req.extract::<T>(depot).await` | 多个来源，见[提取器](/guide/concepts/extractors) |

`parse_json` 把空请求体当作 JSON `null`，所以 `parse_json::<Option<T>>()` 可以接受空请求体。`parse_body` 则会拒绝。

## 读取原始请求体

`payload()` 返回请求体的字节，不限类型：

```rust
let body: &[u8] = req.payload().await?;
let size = body.len();
```

处理很大的请求体又不想全部放进内存时，可以从 `body_mut()` 逐帧读取。读取前先调用 `limit_body`，数据流超过指定字节数就会中止：

```rust
use futures_util::StreamExt;

req.limit_body(100 * 1024 * 1024);
let mut size = 0;
while let Some(frame) = req.body_mut().next().await {
    if let Ok(chunk) = frame?.into_data() {
        size += chunk.len();
    }
}
```

这段代码需要依赖 `futures-util = "0.3"`。

## 限制请求体大小

默认最多读取 64 KiB（65,536 字节）的请求体。这个限制对 `payload`、JSON、表单和文件上传都有效，超过时返回 `ParseError::PayloadTooLarge`。以下设置按顺序取第一个生效的：

1. `payload_with_max_size`、`form_data_max_size`、`parse_json_with_max_size` 和 `parse_body_with_max_size` 只对本次调用有效。
2. 把 `SecureMaxSize` 用作中间件，或调用 `req.set_secure_max_size(bytes)`、`req.limit_body(bytes)`，对当前请求有效。
3. `set_global_secure_max_size` 修改整个进程的默认值。

```rust
use salvo::http::request::{SecureMaxSize, set_global_secure_max_size};

set_global_secure_max_size(256 * 1024);

let router = Router::with_path("upload")
    .hoop(SecureMaxSize::new(20 * 1024 * 1024))
    .post(upload);
```

`SecureMaxSize` 只记录上限，供那些替你读取请求体的方法使用，对从 `body_mut()` 读取的帧不起作用。如果要在 Handler 运行之前就按 `Content-Length` 拒绝请求，请用[请求体大小限制](/guide/features/size-limiter)。

multipart 表单还限制 part 数量（128）和文件数量（32），超过时同样返回 413。可以用 `FormLimits` 修改，既能当作中间件，也能传给 `req.set_form_limits`：

```rust
use salvo::http::form::FormLimits;

let router = Router::with_path("upload")
    .hoop(FormLimits::new().max_parts(200).max_files(100))
    .post(upload);
```

## 多次读取请求体

网络数据流只能读取一次，但读到的内容会保留，之后的调用仍然可用：

- `payload()` 缓存字节。JSON 和 URL 编码表单都从这份缓存解析，所以中间件解析过请求体之后，Handler 还可以再解析一次。
- `form_data()` 缓存解析出的字段和文件。multipart 表单直接从数据流解析，之后再调用 `payload()` 会失败。两者都需要时先调用 `payload()`，此时文件内容也会留在内存中。
- 请求体超过限制或连接中断后，后续调用同样返回错误。
- `take_body()` 和 `body_mut()` 会清除缓存。调用过 `payload()` 之后数据流是空的；要把请求体转交出去（例如转给代理），请用 `take_body_for_forwarding()`，它会返回缓存的字节。

## 请求元数据

| 方法 | 返回值 |
| --- | --- |
| `method()`、`uri()`、`version()` | 请求行信息，类型来自 `http` crate |
| `scheme()` | `http` 或 `https`，由 Listener 决定，忽略转发 Header |
| `matched_path()` | 匹配到的路由模式，例如 `users/{id}` |
| `params()`、`queries()`、`headers()`、`cookies()` | 该类别的全部值 |
| `content_type()` | `Option<Mime>` |
| `accept()`、`first_accept()` | `Accept` 中的媒体类型，保持发送顺序，不按 `q` 排序 |
| `remote_addr()`、`local_addr()` | `&SocketAddr`，Salvo 定义的枚举，包含 IPv4、IPv6、Unix socket 和未知 |
| `extensions()`、`extensions_mut()` | 附加在请求上的带类型的值；自己的数据请放进 [Depot](/guide/concepts/depot) |

```rust
let ip = req.remote_addr().ip();
let wants_json = req.accept().iter().any(|mime| mime.subtype() == "json");
```

`remote_addr()` 是连接对端的地址，在反向代理之后得到的是代理的地址。客户端可以自己发送 `X-Forwarded-For`，所以只有当所有请求都经过会设置该 Header 的代理时，才能读取它。

## 相关内容

- [提取器](/guide/concepts/extractors)
- [上传文件](/guide/topics/upload-file)
- [请求体大小限制](/guide/features/size-limiter)
- [Handler](/guide/concepts/handler)
- [示例：extract-data](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/extract-data)
