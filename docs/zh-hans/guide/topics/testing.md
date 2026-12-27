---
title: 测试
description: 用 TestClient 在内存中测试路由、中间件、JSON、Cookie、上传和事件流，必要时在空闲端口上运行真实服务器。
---

# 测试

`TestClient` 在测试进程内把请求发送给 `Service`、`Router` 或 Handler。它不打开端口，所以测试很快，也可以并行运行。

## 依赖

`TestClient` 需要 `test` Feature，只在测试时启用即可：

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["affix-state"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "sync"] }

[dev-dependencies]
salvo = { version = "2.0.0-rc.3", features = ["test"] }
```

## 示例

把构建 Service 的代码放进一个接收共享状态的函数。`main` 和测试调用同一个函数，每个测试都从自己的状态开始：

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

## 构造请求

`TestClient` 为每种方法提供了函数：`get`、`post`、`put`、`patch`、`delete`、`head`、`options`、`trace` 和 `query`。URL 必须是绝对地址，其中的主机名只对按主机过滤的路由有意义。URL 或 Header 的值无效时会 panic。

| 方法 | 作用 |
| --- | --- |
| `query(name, value)`、`queries(pairs)` | 添加查询参数，自动做百分号编码 |
| `json(&value)`、`raw_json(text)` | JSON 请求体和 `Content-Type` |
| `form(&value)`、`raw_form(text)` | URL 编码的请求体和 `Content-Type` |
| `text(text)`、`bytes(vec)` | 以 `text/plain` 或 `application/octet-stream` 发送请求体 |
| `body(value)` | 请求体，不带 `Content-Type` |
| `add_header(name, value, overwrite)` | 设置 Header；`false` 表示再追加一个值 |
| `basic_auth(user, Some(password))`、`bearer_auth(token)` | 设置 `Authorization` |
| `send(target)` | 执行请求并返回 `Response` |
| `build()` | 返回 `Request`，不发送 |

## 选择测试对象

| `send` 的参数 | 运行的内容 |
| --- | --- |
| `&service` | 路由、所有中间件和[错误页面](/guide/concepts/catcher) |
| `Router` 或 `Arc<Router>` | 同上，放在使用默认错误页面的 `Service` 中运行 |
| Handler | 只运行这个 Handler，没有路径参数和中间件 |

一个测试要发送多个请求时，用 `&service`。`Router` 会被移动到调用中。

## 读取响应

`send` 返回 [`Response`](/guide/concepts/response)。`ResponseExt` trait 为它添加了读取响应体的方法：

| 表达式 | 值 |
| --- | --- |
| `res.status_code` | `Option<StatusCode>`，发送给 Service 或 Router 之后总是 `Some` |
| `res.headers().get("etag")` | `Option<&HeaderValue>` |
| `res.cookie("name")` | `Option<&Cookie>` |
| `res.take_string().await` | 解码并解压后的文本 |
| `res.take_json::<T>().await` | 反序列化后的响应体，响应经过压缩时会失败 |
| `res.take_bytes(None).await` | 原样发送的字节 |

`take_` 系列方法会取走响应体，第二次调用得到空内容。

## 测试中间件和 Depot

在 Handler 前面放一个中间件，存入它需要的值：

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

## 回传 Cookie

`TestClient` 不保存 Cookie，需要从上一个响应复制到下一个请求：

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

## 测试文件上传

没有构造 multipart 表单的方法，需要手写请求体，每行以 `\r\n` 结尾：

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

## 测试事件流

`take_string` 会等到响应体结束，因此适用于会结束的[事件流](/guide/features/sse)：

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

对于不会结束的流，让 Handler 从 Depot 获取数据源，在测试中换成有限的数据源。

## 使用真实服务器

`TestClient` 不经过网络连接。`req.remote_addr()` 是未知地址，也无法测试 WebSocket、WebTransport、TLS 和不同 HTTP 版本的行为。这时绑定端口 0 得到一个空闲端口，再用真实的客户端访问：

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

这个示例使用了 `reqwest`。测试 [WebSocket](/guide/features/websocket) 时，用 `tokio-tungstenite` 之类的客户端连接同一地址。测试的 runtime 结束时，服务器随之停止。

## 相关内容

- [共享状态](/guide/features/affix-state)
- [响应](/guide/concepts/response)
- [Depot](/guide/concepts/depot)
- [示例：todos](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/todos)
