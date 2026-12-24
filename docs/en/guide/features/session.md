---
title: Sessions
description: Keep users logged in with cookie-based sessions - choose a store, log in and out safely, and set the lifetime and attributes of the cookie.
---

# Sessions

`SessionHandler` is a middleware that recognizes a browser by a signed cookie and gives handlers a `Session`, a key-value store that survives between requests. Use it for logins, carts and other state per visitor.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["session"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::prelude::*;
use salvo::session::MemoryStore;
use serde::Deserialize;

#[derive(Deserialize)]
struct Credentials {
    username: String,
    password: String,
}

// Replace this with a lookup of the user and a check of the stored password hash.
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
    // A new ID, so that a cookie planted before the login is worthless.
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

The secret must have at least 64 bytes; with a shorter one, `builder` panics. Keep it stable: if it changes, all users are logged out.

## Read and write values

`depot.session()` and `depot.session_mut()` return the session, or `None` on routes without the middleware.

| Method | Effect |
| --- | --- |
| `get::<T>(key)` | Returns the value, or `None` if it is missing or has another type |
| `insert(key, value)` | Stores any `Serialize` value |
| `remove(key)` | Removes one value |
| `regenerate()` | Keeps the values, but gives the session a new ID and cookie. The old cookie stops working. |
| `destroy()` | Deletes the session and the cookie |

Changes are saved after the handlers have run. Call `regenerate()` whenever the rights of the visitor change, above all at login, and `destroy()` at logout.

## Require a login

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

## Choose a store

| Store | Data is kept in | Notes |
| --- | --- | --- |
| `salvo::session::MemoryStore` | The process | Lost on restart and not shared between instances. Expired sessions stay in memory until you call `cleanup()`. |
| `salvo::session::CookieStore` | The cookie | Nothing to operate. The user can read the data but not change it. At most 3,800 encoded bytes. Logout only deletes the cookie; a copy of it works until it expires. |
| `RedisStore`, `SqlxPostgresStore`, `SqlxMySqlStore`, `SqlxSqliteStore`, `MongoDbStore` | A database | Shared between instances. From the [saysion](https://docs.rs/saysion/0.7.0/saysion/) crate. |

For a database store, add `saysion` with the matching feature: `redis`, `sqlx-postgres`, `sqlx-mysql`, `sqlx-sqlite` or `mongodb`.

```toml
[dependencies]
saysion = { version = "0.7", features = ["redis"] }
```

Then pass the store to `SessionHandler::builder`, for example `RedisStore::from_url("redis://127.0.0.1:6379").await?`. For the SQL stores, call `migrate()` once to create the table and `cleanup()` regularly to delete expired rows. Your own store implements `salvo::session::SessionStore`.

`cleanup()` removes up to 1,000 expired sessions per call. Run it in the background:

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

## Log out everywhere

Bind the session to the user at login with `session.set_principal(username)`. The stores that keep data on the server can then delete all sessions of that user, for example after a password change:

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

## Change the secret

Sign new cookies with the new secret and keep accepting the old one for as long as a session lives:

```rust
use salvo::http::cookie::Key;
use salvo::session::MemoryStore;

let secret = std::env::var("SESSION_SECRET")?;
let old_secret = std::env::var("OLD_SESSION_SECRET")?;
let sessions = SessionHandler::builder(MemoryStore::new(), secret.as_bytes())
    .add_fallback_key(Key::from(old_secret.as_bytes()))
    .build()?;
```

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `cookie_name(name)` | `salvo.session.id` | Use different names for applications on the same domain |
| `cookie_path(path)` | `/` | Path the cookie is sent for |
| `cookie_domain(domain)` | Not set | Without it, the cookie is sent only to the host that set it, not to subdomains |
| `session_ttl(Option<Duration>)` | One day | Lifetime of the session and of the cookie. With `None` the stored session never expires. |
| `same_site_policy(SameSite)` | `Lax` | `SameSite` attribute. With `SameSite::None` the cookie is always `Secure`. |
| `secure_cookie(bool)` | Automatic | By default the cookie is `Secure` if the request came over HTTPS |
| `save_unchanged(bool)` | `true` | `true` creates a session and a cookie for every visitor, `false` only when a handler stores something |
| `store_error_policy(policy)` | `FailClosed` | `StoreErrorPolicy::Ignore` logs errors of the store and continues with an empty session |
| `add_fallback_key(key)` | None | Another key whose signatures are accepted |

:::warning
Behind a proxy that terminates TLS, Salvo sees plain HTTP and leaves out `Secure`. Set `.secure_cookie(true)` there.
:::

## Behavior

- The cookie is always `HttpOnly` and signed with HMAC-SHA256. A cookie with a wrong signature, an unknown ID or an expired session is ignored and the visitor gets a new, empty session.
- If the store fails, the response is `503 Service Unavailable`. When loading fails, no handler runs; when saving fails, the handler has already run and its response is replaced. A `CookieStore` session that is too large ends in the same way.
- Every request extends the session in the store by the full lifetime, but with a server-side store the cookie is sent only when the session is created or regenerated. The browser therefore drops it one lifetime after that, even if the user is active. Call `regenerate()` to extend a login. With `CookieStore`, every response renews the cookie.
- Middleware that uses the session, such as [CSRF](/guide/features/csrf) or [flash messages](/guide/features/flash) with a session store, must come after `SessionHandler`.
- Changes are lost if a handler calls `ctrl.cease()`. `ctrl.skip_rest()` is fine.
- `SameSite=Lax` keeps the cookie out of cross-site `POST` requests, but not out of cross-site links. Never change data in a `GET` handler, and add [CSRF protection](/guide/features/csrf) to forms.

## Related

- [CSRF protection](/guide/features/csrf)
- [Flash messages](/guide/features/flash)
- [JWT authentication](/guide/features/jwt-auth)
- [Example: session-login](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/session-login)
