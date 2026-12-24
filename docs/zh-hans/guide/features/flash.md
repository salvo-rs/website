---
title: Flash 消息
description: 重定向之后在页面上显示“已保存”之类的一次性消息，由签名 Cookie 或 Session 携带。
---

# Flash 消息

Flash 消息在一个请求中写入，在下一个请求中读取，通常显示在表单提交后重定向到的页面上。`FlashHandler` 是负责携带消息的中间件，消息可以放在 Cookie 或 [Session](/guide/features/session) 中。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["flash"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::flash::{CookieStore, FlashDepotExt};
use salvo::http::cookie::Key;
use salvo::prelude::*;

#[handler]
async fn save_article(depot: &mut Depot) -> Redirect {
    depot.outgoing_flash_mut().success("The article was saved.");
    Redirect::other("/articles")
}

#[handler]
async fn list_articles(depot: &mut Depot) -> String {
    let mut page = String::from("Articles\n");
    if let Some(messages) = depot.incoming_flash() {
        for message in messages.iter() {
            page.push_str(&format!("[{}] {}\n", message.level, message.value));
        }
    }
    page
}

#[tokio::main]
async fn main() {
    let secret = std::env::var("FLASH_SECRET").expect("FLASH_SECRET must be set");
    let flash = CookieStore::new()
        .key(Key::from(secret.as_bytes()))
        .into_handler();

    let router = Router::with_path("articles")
        .hoop(flash)
        .get(list_articles)
        .post(save_article);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
FLASH_SECRET=$(openssl rand -hex 32) cargo run

curl -c cookies.txt -X POST http://127.0.0.1:8698/articles
curl -b cookies.txt -c cookies.txt http://127.0.0.1:8698/articles
# Articles
# [success] The article was saved.
curl -b cookies.txt http://127.0.0.1:8698/articles
# Articles
```

`Key::from` 至少需要 64 字节，不足时会 panic。如果不设置 `key`，`CookieStore` 会在启动时随机生成密钥，重启后消息会丢失，其他实例也不认这些消息。

## 写入和读取消息

`outgoing_flash_mut()` 收集留给下一个请求的消息，`incoming_flash()` 返回上一个请求留下的消息。在 Handler 和 `FlashHandler` 之后的中间件里都可以使用。

```rust
use salvo::flash::FlashDepotExt;

depot
    .outgoing_flash_mut()
    .info("Two files were skipped.")
    .error("One file could not be read.");
```

级别有 `debug`、`info`、`success`、`warning` 和 `error`。每条 `FlashMessage` 有 `level` 和 `value` 两个字段，`level` 可以直接用作 CSS 类名。`value` 是纯文本，写入 HTML 时要转义。

## 把消息存入 Session

同时启用 `session` Feature，并把 `FlashHandler` 放在 `SessionHandler` 之后：

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["flash", "session"] }
```

```rust
use salvo::flash::SessionStore;
use salvo::session::MemoryStore;

let secret = std::env::var("SESSION_SECRET")?;
let sessions = SessionHandler::builder(MemoryStore::new(), secret.as_bytes()).build()?;
let router = Router::new()
    .hoop(sessions)
    .hoop(SessionStore::new().into_handler());
```

这样消息保存在服务端，不受 Cookie 大小限制，也不需要单独的密钥。

## 过滤次要的消息

```rust
use salvo::flash::{CookieStore, FlashLevel};

let mut flash = CookieStore::new().into_handler();
flash.minimum_level(FlashLevel::Info);
let router = Router::new().hoop(flash);
```

低于该级别的消息既不会发送，也不会由 `incoming_flash()` 返回。`minimum_level` 直接修改 Handler 本身，不能链式写在 `hoop` 里。

## 选项

`CookieStore` 的方法：

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `name(name)` | `salvo.flash` | Cookie 名称 |
| `key(key)` | 随机生成 | 为 Cookie 签名的密钥 |
| `max_age(duration)` | 60 秒 | 浏览器保留未读消息的时间，类型是 `salvo::http::cookie::time::Duration` |
| `path(path)` | `/` | 发送该 Cookie 的路径 |
| `same_site(SameSite)` | `Lax` | `SameSite` 属性。设为 `SameSite::None` 时，Cookie 总是带 `Secure`。 |
| `http_only(bool)` | `true` | 不让 JavaScript 读取该 Cookie |
| `secure(bool)` | 自动 | 默认情况下，请求通过 HTTPS 到达时 Cookie 带 `Secure`。如果 TLS 由前面的代理终止，请设为 `true`。 |

`SessionStore` 只有 `name(key)`，即消息在 Session 中的键，默认是 `salvo.flash`。

## 行为说明

- 第一个非重定向的响应之后，消息就会被丢弃，不管 Handler 有没有读取。重定向以及 `HEAD`、`OPTIONS` 请求会保留消息。请只在显示消息的页面上添加该中间件，以免图片或 API 请求把消息消耗掉。
- Handler 写入新消息时，会替换尚未读取的消息。
- Cookie 有签名但没有加密，用户能看到内容。浏览器限制单个 Cookie 约 4 KB，更多内容请使用 Session。
- 签名错误的 Cookie 会被忽略。
- 在没有该中间件的路由上，`outgoing_flash_mut()` 会 panic，`try_outgoing_flash_mut()` 则返回 `None`。
- 使用 `SessionStore` 但前面没有 `SessionHandler` 时，消息会被丢弃，并记录一条错误日志。

## 相关内容

- [Session](/guide/features/session)
- [响应](/guide/concepts/response)
- [模板](/guide/topics/use-template-engine)
- [示例：flash-cookie-store](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/flash-cookie-store)
