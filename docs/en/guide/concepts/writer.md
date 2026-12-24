---
title: Writer and Scribe
description: Return your own types from handlers by implementing Writer or Scribe, and look up which built-in types already implement them.
---

# Writer and Scribe

A handler can return any type that implements `Writer`. `Scribe` is the simpler version for types that need nothing but the response; every `Scribe` is also a `Writer`.

## Dependencies

Both traits are in `salvo::prelude`:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

`Csv` is a response format, so it implements `Scribe`. `ApiError` includes the path of the request, so it implements `Writer`.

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

## Choose between them

| | `Scribe` | `Writer` |
| --- | --- | --- |
| Method | `fn render(self, res: &mut Response)` | `async fn write(self, req: &mut Request, depot: &mut Depot, res: &mut Response)` |
| Can await | no | yes |
| Can read the request and the Depot | no | yes |
| Works as a return value | yes | yes |
| Works with `res.render(value)` | yes | no; call `value.write(req, depot, res).await` |

Implement `Scribe` unless you need the request, the [Depot](/guide/concepts/depot) or an `await`. Do not implement both for the same type; the compiler reports a conflict.

`Writer::write` is a plain `async fn` in the trait. An implementation needs no attribute or helper crate. Its future must be `Send`. The trait cannot be used as `dyn Writer`.

## Append or replace the body

A type that is a complete document should replace what is in the body, as in the example: `res.headers_mut().insert(..)` and `res.body(..)`. A type that adds a fragment should call `write_body`, which appends:

```rust
struct Footer;

impl Scribe for Footer {
    fn render(self, res: &mut Response) {
        // Fails only if the body is a stream, and logs that itself.
        let _ = res.write_body("<footer>Example Ltd</footer>");
    }
}
```

## Built-in implementations

| Type | Trait | Writes |
| --- | --- | --- |
| `()` | `Scribe` | nothing |
| `StatusCode` | `Scribe` | the status |
| `&str`, `String`, `&String`, `Cow<str>` | `Scribe` | `text/plain`, appends |
| `Vec<u8>`, `&[u8]`, `Bytes` | `Scribe` | `application/octet-stream`, appends |
| `Text<&'static str>`, `Text<String>` | `Scribe` | HTML, CSS, CSV and other text types, appends |
| `Json<T>` where `T: Serialize` | `Scribe` | `application/json`, replaces |
| `Redirect` | `Scribe` | 3xx and `Location` |
| `StatusError` | `Scribe` | status and [error page](/guide/concepts/catcher) |
| `salvo::Error` | `Scribe` | the wrapped `StatusError`, or 500 |
| `Problem<T>` | `Scribe` | `application/problem+json`, feature `rfc9457` |
| `anyhow::Error`, `eyre::Report` | `Scribe` | 500, features `anyhow` and `eyre` |
| `ParseError` | `Writer` | 413 for a body that is too large, otherwise 400 |
| `NamedFile`, `ReadSeeker` | `Writer` | a file, see [Send files](/guide/topics/send-file) |
| `Option<T>` | `Writer` | `T`, or 404 for `None` |
| `Result<T, E>` | `Writer` | `T` or `E` |
| tuples of up to 8 writers | `Writer` | each element, in order |

`T` and `E` must be writers themselves. A tuple combines a status with a body:

```rust
#[handler]
async fn create_article() -> (StatusCode, Json<u64>) {
    (StatusCode::CREATED, Json(1))
}
```

## Use the type with OpenAPI

A type returned from an `#[endpoint]` must also implement `EndpointOutRegister`, which describes the response in the document. [Error handling](/guide/topics/handle-error) shows both traits on an error type.

## Related

- [Response](/guide/concepts/response)
- [Error handling](/guide/topics/handle-error)
- [Handler](/guide/concepts/handler)
- [Example: catch-error](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/catch-error)
