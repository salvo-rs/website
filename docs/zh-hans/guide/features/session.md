---
title: Session
description: 用基于 Cookie 的 Session 保持登录：选择存储、安全地登录与退出，并设置 Cookie 的有效期和属性。
---

# Session

`SessionHandler` 是一个中间件，它用签名 Cookie 识别浏览器，并为 Handler 提供一个 `Session`，也就是能跨请求保存的键值存储。登录状态、购物车等与访客相关的数据都可以放在里面。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["session"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::prelude::*;
use salvo::session::MemoryStore;
use serde::Deserialize;

#[derive(Deserialize)]
struct Credentials {
    username: String,
    password: String,
}

// 实际项目中应查询用户，并校验保存的密码哈希。
fn verify_password(username: &str, password: &str) -> bool {
    username == "admin" && std::env::var("ADMIN_PASSWORD").is_ok_and(|value| value == password)
}

#[handler]
async fn login(req: &mut Request, depot: &mut Depot) -> Result<Redirect, StatusError> {
    let credentials = req
        .parse_form::<Credentials>()
        .await
        .map_err(|_| StatusError::bad_request())?;
    if !verify_password(&credentials.username, &credentials.password) {
        return Err(StatusError::unauthorized());
    }
    let session = depot
        .session_mut()
        .ok_or_else(StatusError::internal_server_error)?;
    // 换一个新 ID，登录前被人植入的 Cookie 就失去作用。
    session.regenerate();
    session
        .insert("username", credentials.username)
        .map_err(|_| StatusError::internal_server_error())?;
    Ok(Redirect::other("/profile"))
}

#[handler]
async fn logout(depot: &mut Depot) -> Redirect {
    if let Some(session) = depot.session_mut() {
        session.destroy();
    }
    Redirect::other("/")
}

#[handler]
async fn profile(depot: &mut Depot) -> Result<String, StatusError> {
    let username = depot
        .session()
        .and_then(|session| session.get::<String>("username"))
        .ok_or_else(StatusError::unauthorized)?;
    Ok(format!("Hello, {username}"))
}

#[handler]
async fn home() -> &'static str {
    "Home"
}

#[tokio::main]
async fn main() {
    let secret = std::env::var("SESSION_SECRET").expect("SESSION_SECRET must be set");
    let sessions = SessionHandler::builder(MemoryStore::new(), secret.as_bytes())
        .save_unchanged(false)
        .build()
        .expect("valid session configuration");

    let router = Router::new()
        .hoop(sessions)
        .get(home)
        .push(Router::with_path("login").post(login))
        .push(Router::with_path("logout").post(logout))
        .push(Router::with_path("profile").get(profile));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
SESSION_SECRET=$(openssl rand -hex 32) ADMIN_PASSWORD=correct-horse cargo run

curl -c cookies.txt -d 'username=admin&password=correct-horse' http://127.0.0.1:8698/login
curl -b cookies.txt http://127.0.0.1:8698/profile
# Hello, admin
```

密钥至少需要 64 字节，更短时 `builder` 会 panic。密钥要保持不变，一旦更换，所有用户都会退出登录。

## 读写数据

`depot.session()` 和 `depot.session_mut()` 返回 Session；在没有该中间件的路由上返回 `None`。

| 方法 | 作用 |
| --- | --- |
| `get::<T>(key)` | 返回对应的值；不存在或类型不符时返回 `None` |
| `insert(key, value)` | 保存任意实现了 `Serialize` 的值 |
| `remove(key)` | 删除一个值 |
| `regenerate()` | 保留数据，但换用新的 ID 和 Cookie，旧 Cookie 随即失效 |
| `destroy()` | 删除 Session 和 Cookie |

修改会在 Handler 执行完之后保存。访客的权限发生变化时都要调用 `regenerate()`，尤其是登录时；退出登录时调用 `destroy()`。

## 要求登录

```rust
#[handler]
async fn require_login(depot: &mut Depot, res: &mut Response, ctrl: &mut FlowCtrl) {
    let username = depot
        .session()
        .and_then(|session| session.get::<String>("username"));
    if username.is_none() {
        res.render(Redirect::other("/login"));
        ctrl.skip_rest();
    }
}

let router = Router::new()
    .push(Router::with_path("login").post(login))
    .push(
        Router::with_path("dashboard")
            .hoop(require_login)
            .get(dashboard),
    );
```

## 选择存储

| 存储 | 数据保存在 | 说明 |
| --- | --- | --- |
| `salvo::session::MemoryStore` | 进程内存 | 重启即丢失，多个实例之间不共享。过期的 Session 会一直占用内存，直到调用 `cleanup()`。 |
| `salvo::session::CookieStore` | Cookie 本身 | 无需运维。用户能读到数据，但无法修改。编码后最多 3,800 字节。退出登录只会删除 Cookie，被复制走的 Cookie 在过期前仍然有效。 |
| `RedisStore`、`SqlxPostgresStore`、`SqlxMySqlStore`、`SqlxSqliteStore`、`MongoDbStore` | 数据库 | 多个实例共享，由 [saysion](https://docs.rs/saysion/0.7.0/saysion/) crate 提供 |

使用数据库存储时，添加 `saysion` 并启用对应的 Feature：`redis`、`sqlx-postgres`、`sqlx-mysql`、`sqlx-sqlite` 或 `mongodb`。

```toml
[dependencies]
saysion = { version = "0.7", features = ["redis"] }
```

然后把存储传给 `SessionHandler::builder`，例如 `RedisStore::from_url("redis://127.0.0.1:6379").await?`。SQL 类存储需要先调用一次 `migrate()` 建表，并定期调用 `cleanup()` 删除过期的行。自己的存储可以实现 `salvo::session::SessionStore`。

`cleanup()` 每次最多删除 1,000 个过期的 Session，应放在后台定期执行：

```rust
use std::time::Duration;

use salvo::session::MemoryStore;

let store = MemoryStore::new();
let expired = store.clone();
tokio::spawn(async move {
    let mut interval = tokio::time::interval(Duration::from_secs(60));
    loop {
        interval.tick().await;
        if let Err(error) = expired.cleanup().await {
            tracing::error!(?error, "could not delete expired sessions");
        }
    }
});
```

## 退出所有设备

登录时用 `session.set_principal(username)` 把 Session 与用户绑定。数据保存在服务端的存储就可以删除该用户的全部 Session，例如在修改密码之后：

```rust
use salvo::session::MemoryStore;

async fn log_out_everywhere(store: &MemoryStore, username: &str) -> Result<(), StatusError> {
    store
        .destroy_principal(username)
        .await
        .map_err(|_| StatusError::internal_server_error())?;
    Ok(())
}
```

## 更换密钥

新 Cookie 用新密钥签名，同时在一个 Session 有效期内继续接受旧密钥：

```rust
use salvo::http::cookie::Key;
use salvo::session::MemoryStore;

let secret = std::env::var("SESSION_SECRET")?;
let old_secret = std::env::var("OLD_SESSION_SECRET")?;
let sessions = SessionHandler::builder(MemoryStore::new(), secret.as_bytes())
    .add_fallback_key(Key::from(old_secret.as_bytes()))
    .build()?;
```

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `cookie_name(name)` | `salvo.session.id` | 同一域名下的多个应用要使用不同的名称 |
| `cookie_path(path)` | `/` | 发送该 Cookie 的路径 |
| `cookie_domain(domain)` | 不设置 | 不设置时，Cookie 只发给设置它的主机，不发给子域名 |
| `session_ttl(Option<Duration>)` | 一天 | Session 和 Cookie 的有效期。设为 `None` 时，保存的 Session 永不过期。 |
| `same_site_policy(SameSite)` | `Lax` | `SameSite` 属性。设为 `SameSite::None` 时，Cookie 总是带 `Secure`。 |
| `secure_cookie(bool)` | 自动 | 默认情况下，请求通过 HTTPS 到达时 Cookie 带 `Secure` |
| `save_unchanged(bool)` | `true` | `true` 会为每个访客创建 Session 和 Cookie，`false` 只在 Handler 保存了数据时才创建 |
| `store_error_policy(policy)` | `FailClosed` | `StoreErrorPolicy::Ignore` 只记录存储的错误，并以空 Session 继续 |
| `add_fallback_key(key)` | 无 | 额外接受由该密钥签名的 Cookie |

:::warning
如果 TLS 由前面的代理终止，Salvo 看到的是普通 HTTP，不会加上 `Secure`。这时要设置 `.secure_cookie(true)`。
:::

## 行为说明

- Cookie 总是 `HttpOnly`，并用 HMAC-SHA256 签名。签名错误、ID 不存在或 Session 已过期时，该 Cookie 会被忽略，访客得到一个新的空 Session。
- 存储出错时响应 `503 Service Unavailable`。读取失败时 Handler 不会执行；保存失败时 Handler 已经执行完，它的响应会被替换。`CookieStore` 中的 Session 过大时结果也是如此。
- 每个请求都会把存储中的 Session 延长到完整的有效期，但使用服务端存储时，只有创建或重新生成 Session 才会发送 Cookie。因此即使用户一直活跃，浏览器也会在此后一个有效期时丢弃 Cookie。要延长登录，请调用 `regenerate()`。使用 `CookieStore` 时，每个响应都会更新 Cookie。
- 依赖 Session 的中间件必须放在 `SessionHandler` 之后，例如使用 Session 存储的 [CSRF](/guide/features/csrf) 和 [Flash 消息](/guide/features/flash)。
- Handler 调用 `ctrl.cease()` 会丢失所做的修改，`ctrl.skip_rest()` 则没有影响。
- `SameSite=Lax` 会阻止跨站 `POST` 请求携带 Cookie，但不会阻止跨站链接。不要在 `GET` Handler 中修改数据，并为表单加上 [CSRF 防护](/guide/features/csrf)。

## 相关内容

- [CSRF 防护](/guide/features/csrf)
- [Flash 消息](/guide/features/flash)
- [JWT 认证](/guide/features/jwt-auth)
- [示例：session-login](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/session-login)
