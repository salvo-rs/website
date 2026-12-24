---
title: CSRF 防护
description: 用 CSRF token 拒绝伪造的表单提交和 API 调用，token 保存在 Cookie 或 Session 中，由表单字段或请求头带回。
---

# CSRF 防护

`Csrf` 是防御[跨站请求伪造](https://developer.mozilla.org/zh-CN/docs/Glossary/CSRF)的中间件。它在 `GET` 请求时签发 token，之后拒绝没有带回 token 的 `POST`、`PUT`、`PATCH` 和 `DELETE` 请求。如果浏览器会自动完成身份认证（Session Cookie 或 HTTP 认证），就需要它；客户端自己发送 `Authorization: Bearer` 请求头时则不需要。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["csrf"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::csrf::{CookieStore, FormFinder, HeaderFinder, hmac_csrf};
use salvo::prelude::*;

#[handler]
async fn show_form(depot: &mut Depot) -> Text<String> {
    let token = depot.csrf_token().unwrap_or_default();
    Text::Html(format!(
        r#"<!DOCTYPE html>
<title>Feedback</title>
<form method="post">
  <input type="hidden" name="csrf_token" value="{token}">
  <input name="message">
  <button>Send</button>
</form>"#
    ))
}

#[handler]
async fn submit_form(req: &mut Request) -> Result<String, StatusError> {
    let message = req
        .form::<String>("message")
        .await
        .ok_or_else(StatusError::bad_request)?;
    Ok(format!("Received: {message}"))
}

#[tokio::main]
async fn main() {
    let secret = std::env::var("CSRF_SECRET").expect("CSRF_SECRET must be set");
    let key: [u8; 32] = secret
        .as_bytes()
        .try_into()
        .expect("CSRF_SECRET must have 32 characters");

    // `CookieStore::new()` 的 Cookie 需要 HTTPS，本地开发时换用另一种。
    let store = if cfg!(debug_assertions) {
        CookieStore::unprefixed()
    } else {
        CookieStore::new()
    };
    let csrf = hmac_csrf(key, store, HeaderFinder::new("x-csrf-token"))
        .add_finder(FormFinder::new("csrf_token"));

    let router = Router::with_path("feedback")
        .hoop(csrf)
        .get(show_form)
        .post(submit_form);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
CSRF_SECRET=$(openssl rand -hex 16) cargo run

curl -s -o /dev/null -w '%{http_code}\n' -d 'message=hi' http://127.0.0.1:8698/feedback
# 403

TOKEN=$(curl -s -c cookies.txt http://127.0.0.1:8698/feedback | sed -n 's/.*value="\([^"]*\)".*/\1/p')
curl -b cookies.txt -d "message=hi&csrf_token=$TOKEN" http://127.0.0.1:8698/feedback
# Received: hi
```

token 是在 `GET` 请求时创建的，所以中间件要加在同时包含页面和提交路由的 Router 上。

## 用 JavaScript 发送 token

把 token 写进页面，再放到 `HeaderFinder` 读取的请求头里发送：

```html
<meta name="csrf-token" content="{token}">
<script>
  const token = document.querySelector('meta[name="csrf-token"]').content;
  fetch('/feedback', {
    method: 'POST',
    headers: { 'x-csrf-token': token },
    body: new URLSearchParams({ message: 'hi' }),
  });
</script>
```

单页应用可以从一个返回 `depot.csrf_token()` 的 `GET` 路由获取 token。直接读 Cookie 行不通：该 Cookie 是 `HttpOnly`，而且它的值并不是 token。

| Finder | 读取位置 |
| --- | --- |
| `HeaderFinder::new(name)` | 请求头 |
| `FormFinder::new(name)` | URL 编码或 multipart 表单的字段 |
| `JsonFinder::new(name)` | JSON 请求体顶层的字符串字段 |

finder 按添加顺序尝试，只校验最先找到的 token，其余的会被忽略。其他来源可以自己实现 `CsrfTokenFinder`。

## 把 token 存入 Session

`CookieStore` 能证明页面来自你的网站，但 token 与登录状态无关。如果网站使用了 [Session](/guide/features/session)，应把 token 放在里面。`csrf_key` 代表示例中的 32 字节密钥。

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["csrf", "session"] }
```

```rust
use salvo::csrf::{FormFinder, hmac_session_csrf};
use salvo::session::MemoryStore;

let secret = std::env::var("SESSION_SECRET")?;
let sessions = SessionHandler::builder(MemoryStore::new(), secret.as_bytes()).build()?;
let router = Router::with_path("feedback")
    .hoop(sessions)
    .hoop(hmac_session_csrf(csrf_key, FormFinder::new("csrf_token")))
    .get(show_form)
    .post(submit_form);
```

`session.regenerate()` 会保留 token。用户登录时还要调用 `session.remove("salvo.csrf")`，让他得到新的 token。

## 排除部分请求

由其他服务器调用的路由（例如 webhook）不要添加该中间件：

```rust
use salvo::csrf::{FormFinder, hmac_cookie_csrf};

let router = Router::new()
    .push(Router::with_path("webhooks/payment").post(payment_webhook))
    .push(
        Router::with_path("feedback")
            .hoop(hmac_cookie_csrf(csrf_key, FormFinder::new("csrf_token")))
            .get(show_form)
            .post(submit_form),
    );
```

如果路由无法分开，可以设置 skipper。它会替换默认的 skipper，因此必须自己放行安全方法：

```rust
use salvo::csrf::{FormFinder, hmac_cookie_csrf};

let csrf = hmac_cookie_csrf(csrf_key, FormFinder::new("csrf_token")).skipper(
    |req: &mut Request, _depot: &Depot| {
        req.method().is_safe() || req.uri().path().starts_with("/webhooks/")
    },
);
```

## 选择 cipher

cipher 用来证明保存的 token 由本服务器签发。没有特殊要求时用 HMAC。

| Cipher | 函数 | Feature |
| --- | --- | --- |
| `HmacCipher`（HMAC-SHA256） | `hmac_csrf`、`hmac_cookie_csrf`、`hmac_session_csrf` | `csrf` |
| `AesGcmCipher`（AES-256-GCM） | `aes_gcm_csrf`、`aes_gcm_cookie_csrf`、`aes_gcm_session_csrf` | `csrf-aes-gcm` |
| `CcpCipher`（ChaCha20-Poly1305） | `ccp_csrf`、`ccp_cookie_csrf`、`ccp_session_csrf` | `csrf-ccp` |
| `BcryptCipher` | `bcrypt_csrf`、`bcrypt_cookie_csrf`、`bcrypt_session_csrf` | `csrf-bcrypt` |

它们都需要 32 字节的密钥。`*_csrf(key, store, finder)` 可以指定存储，`*_cookie_csrf(key, finder)` 使用 `CookieStore::new()`，`*_session_csrf(key, finder)` 使用 `SessionStore::new()`，需要 `session` Feature。`BcryptCipher` 在每个请求上都会消耗可观的 CPU 时间。应用的所有实例要使用同一个密钥；更换密钥后，已经打开的页面需要重新加载。

## 选项

`Csrf` 的方法：

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `add_finder(finder)` | 构造函数传入的 finder | 增加一个查找 token 的位置 |
| `skipper(skipper)` | 跳过 `GET`、`HEAD`、`OPTIONS`、`TRACE` 和 `QUERY` | 不需要 token 的请求 |
| `rotation_policy(policy)` | `CsrfRotationPolicy::PerSession` | `PerRequest` 在每个通过的请求后更换 token，其他标签页中已打开的页面会随之失效 |
| `token_masking(bool)` | `true` | 每个响应都返回不同的 token |

`CookieStore` 的方法：

| 方法 | `new()` | `unprefixed()` |
| --- | --- | --- |
| `name(name)` | `__Host-salvo.csrf` | `salvo.csrf` |
| `ttl(duration)` | 一天 | 一天 |
| `path(path)` | `/` | `/` |
| `domain(domain)` | 不设置 | 不设置 |
| `secure(bool)` | `true` | 请求通过 HTTPS 到达时为 `true` |

浏览器只在 HTTPS、路径为 `/` 且没有域名时接受 `__Host-` 开头的 Cookie，这样其他子域名就无法覆盖它。要修改这几项，请从 `unprefixed()` 开始；在 `new()` 上修改会让请求返回 500。

## 行为说明

- token 缺失或错误，或者缺少 token 所属的 Cookie 或 Session 时，响应 `403 Forbidden`，后续中间件和 Handler 都不会执行。
- 无法保存 token 时响应 `500 Internal Server Error`，例如使用了 `SessionStore`，前面却没有 `SessionHandler`。
- 该 Cookie 总是 `HttpOnly` 和 `SameSite=Strict`。
- `depot.csrf_token()` 返回以 `m.` 开头的字符串，每个响应中都不一样。只要保存的 token 有效，它们就全都有效。这种掩码可以防止攻击者根据[压缩](/guide/features/compression)后响应的大小推测 token。
- 在没有该中间件的路由上，`depot.csrf_token()` 返回 `None`。
- 该中间件不检查 `Origin` 请求头；如果网站存在跨站脚本漏洞，它也起不到作用。

## 相关内容

- [Session](/guide/features/session)
- [CORS](/guide/features/cors)
- [示例：csrf-cookie-store](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/csrf-cookie-store)
- [示例：csrf-session-store](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/csrf-session-store)
