---
title: Writer 与 Scribe
description: 实现 Writer 或 Scribe，让 Handler 返回自己的类型，并查询哪些内置类型已经实现了它们。
---

# Writer 与 Scribe

Handler 可以返回任何实现了 `Writer` 的类型。`Scribe` 是更简单的版本，适合只需要操作响应的类型；所有 `Scribe` 同时也是 `Writer`。

## 依赖

两个 trait 都在 `salvo::prelude` 中：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

`Csv` 是一种响应格式，所以实现 `Scribe`。`ApiError` 要输出请求路径，所以实现 `Writer`。

```rust
use salvo::http::HeaderValue;
use salvo::http::header::CONTENT_TYPE;
use salvo::prelude::*;
use serde::Serialize;

struct Csv(Vec<[String; 2]>);

impl Scribe for Csv {
    fn render(self, res: &mut Response) {
        let mut text = String::new();
        for [name, value] in self.0 {
            text.push_str(&format!("{name},{value}\n"));
        }
        res.headers_mut().insert(
            CONTENT_TYPE,
            HeaderValue::from_static("text/csv; charset=utf-8"),
        );
        res.body(text);
    }
}

enum ApiError {
    NotFound,
    Forbidden,
}

#[derive(Serialize)]
struct ErrorBody {
    message: &'static str,
    path: String,
}

impl Writer for ApiError {
    async fn write(self, req: &mut Request, _depot: &mut Depot, res: &mut Response) {
        let (status, message) = match self {
            Self::NotFound => (StatusCode::NOT_FOUND, "report not found"),
            Self::Forbidden => (StatusCode::FORBIDDEN, "report is private"),
        };
        res.status_code(status);
        res.render(Json(ErrorBody {
            message,
            path: req.uri().path().to_owned(),
        }));
    }
}

#[handler]
async fn show_report(req: &mut Request) -> Result<Csv, ApiError> {
    match req.param::<u64>("id") {
        Some(1) => Ok(Csv(vec![["visits".to_owned(), "42".to_owned()]])),
        Some(2) => Err(ApiError::Forbidden),
        _ => Err(ApiError::NotFound),
    }
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("reports/{id}").get(show_report);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/reports/1
# visits,42
curl http://127.0.0.1:8698/reports/2
# {"message":"report is private","path":"/reports/2"}
```

## 如何选择

| | `Scribe` | `Writer` |
| --- | --- | --- |
| 方法 | `fn render(self, res: &mut Response)` | `async fn write(self, req: &mut Request, depot: &mut Depot, res: &mut Response)` |
| 可以 await | 否 | 是 |
| 可以读取请求和 Depot | 否 | 是 |
| 可以作为返回值 | 是 | 是 |
| 可以用于 `res.render(value)` | 是 | 否，需调用 `value.write(req, depot, res).await` |

除非需要请求、[Depot](/guide/concepts/depot) 或 `await`，否则实现 `Scribe`。不要为同一个类型同时实现两者，编译器会报告冲突。

`Writer::write` 是 trait 中普通的 `async fn`，实现时不需要任何属性宏或辅助 crate。它返回的 Future 必须是 `Send`。这个 trait 不能用作 `dyn Writer`。

## 追加还是替换响应体

如果类型表示一份完整的文档，应该像示例那样替换已有内容：`res.headers_mut().insert(..)` 加 `res.body(..)`。如果类型只是追加一个片段，请调用 `write_body`：

```rust
struct Footer;

impl Scribe for Footer {
    fn render(self, res: &mut Response) {
        // Fails only if the body is a stream, and logs that itself.
        let _ = res.write_body("<footer>Example Ltd</footer>");
    }
}
```

## 内置实现

| 类型 | Trait | 写入内容 |
| --- | --- | --- |
| `()` | `Scribe` | 无 |
| `StatusCode` | `Scribe` | 状态码 |
| `&str`、`String`、`&String`、`Cow<str>` | `Scribe` | `text/plain`，追加 |
| `Vec<u8>`、`&[u8]`、`Bytes` | `Scribe` | `application/octet-stream`，追加 |
| `Text<&'static str>`、`Text<String>` | `Scribe` | HTML、CSS、CSV 等文本类型，追加 |
| `Json<T>`，其中 `T: Serialize` | `Scribe` | `application/json`，替换 |
| `Redirect` | `Scribe` | 3xx 和 `Location` |
| `StatusError` | `Scribe` | 状态码和[错误页面](/guide/concepts/catcher) |
| `salvo::Error` | `Scribe` | 内部的 `StatusError`，否则为 500 |
| `Problem<T>` | `Scribe` | `application/problem+json`，需要 `rfc9457` Feature |
| `anyhow::Error`、`eyre::Report` | `Scribe` | 500，需要 `anyhow`、`eyre` Feature |
| `ParseError` | `Writer` | 请求体过大为 413，其余为 400 |
| `NamedFile`、`ReadSeeker` | `Writer` | 文件，见[发送文件](/guide/topics/send-file) |
| `Option<T>` | `Writer` | `T`，`None` 为 404 |
| `Result<T, E>` | `Writer` | `T` 或 `E` |
| 最多 8 个元素的元组 | `Writer` | 按顺序写入每个元素 |

其中 `T` 和 `E` 自身也必须实现 `Writer`。元组可以把状态码和响应体组合起来：

```rust
#[handler]
async fn create_article() -> (StatusCode, Json<u64>) {
    (StatusCode::CREATED, Json(1))
}
```

## 配合 OpenAPI 使用

从 `#[endpoint]` 返回的类型还必须实现 `EndpointOutRegister`，用来在文档中描述响应。[错误处理](/guide/topics/handle-error)演示了如何为错误类型实现这两个 trait。

## 相关内容

- [响应](/guide/concepts/response)
- [错误处理](/guide/topics/handle-error)
- [Handler](/guide/concepts/handler)
- [示例：catch-error](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/catch-error)
