---
title: Basic authentication
description: Ask for a username and password with HTTP Basic authentication, check them against your own user store and read the username in handlers.
---

# Basic authentication

`BasicAuth` is a middleware that reads the credentials from the `Authorization: Basic ...` header and passes them to a validator that you write. Use it for internal tools and simple machine-to-machine calls; browsers show their own login dialog for it.

:::warning
The browser sends the username and password with every request, only Base64-encoded. Use it over HTTPS only.
:::

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["basic-auth"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::prelude::*;

struct Admin {
    username: String,
    password: String,
}

impl BasicAuthValidator for Admin {
    async fn validate(&self, username: &str, password: &str, _depot: &mut Depot) -> bool {
        // `&` instead of `&&`, so that both values are always compared.
        same(username, &self.username) & same(password, &self.password)
    }
}

/// Compares two strings without revealing through timing where they differ.
fn same(left: &str, right: &str) -> bool {
    left.len() == right.len()
        && left
            .bytes()
            .zip(right.bytes())
            .fold(0, |diff, (a, b)| diff | (a ^ b))
            == 0
}

#[handler]
async fn dashboard(depot: &mut Depot) -> String {
    let username = depot.basic_auth_username().unwrap_or_default();
    format!("Hello, {username}")
}

#[tokio::main]
async fn main() {
    let admin = Admin {
        username: std::env::var("ADMIN_USERNAME").expect("ADMIN_USERNAME must be set"),
        password: std::env::var("ADMIN_PASSWORD").expect("ADMIN_PASSWORD must be set"),
    };
    let router = Router::with_path("dashboard")
        .hoop(BasicAuth::new(admin).set_realm("Admin area"))
        .get(dashboard);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
ADMIN_USERNAME=admin ADMIN_PASSWORD=correct-horse cargo run

curl -i http://127.0.0.1:8698/dashboard
# HTTP/1.1 401 Unauthorized
# www-authenticate: Basic realm="Admin area"

curl -u admin:correct-horse http://127.0.0.1:8698/dashboard
# Hello, admin
```

## Check a user table

The validator is an ordinary struct, so it can own a database pool. It also receives the Depot, where it can leave the user it loaded for the handlers behind it. `verify_password` stands for the check of your password hashing library, such as `argon2`.

```rust
#[derive(Clone, sqlx::FromRow)]
struct User {
    id: i64,
    name: String,
    password_hash: String,
}

struct UserTable {
    pool: sqlx::PgPool,
}

impl BasicAuthValidator for UserTable {
    async fn validate(&self, username: &str, password: &str, depot: &mut Depot) -> bool {
        let user = sqlx::query_as::<_, User>(
            "SELECT id, name, password_hash FROM users WHERE name = $1",
        )
        .bind(username)
        .fetch_optional(&self.pool)
        .await;
        match user {
            Ok(Some(user)) if verify_password(password, &user.password_hash) => {
                depot.insert_typed(user);
                true
            }
            Ok(_) => false,
            Err(error) => {
                tracing::error!(?error, "could not load the user");
                false
            }
        }
    }
}

#[handler]
async fn profile(depot: &mut Depot) -> Result<String, StatusError> {
    let user = depot
        .get_typed::<User>()
        .map_err(|_| StatusError::unauthorized())?;
    Ok(format!("{} has the ID {}", user.name, user.id))
}
```

The check runs on every request. Password hashes are slow on purpose, so run them in `tokio::task::spawn_blocking`, and use [sessions](/guide/features/session) or [JWT](/guide/features/jwt-auth) instead for busy sites.

## Protect some of the routes

The middleware applies to the router that has the hoop and to everything below it. Put public routes next to that router, not below it:

```rust
let router = Router::new()
    .push(Router::with_path("health").get(health))
    .push(
        Router::with_path("admin")
            .hoop(BasicAuth::new(validator))
            .push(Router::with_path("users").get(list_users)),
    );
```

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `set_realm(realm)` | `"realm"` | Name of the protected area, sent in `WWW-Authenticate`. Use ASCII: with other characters the header is only `Basic`. |
| `set_header_names(names)` | `Authorization` | Headers searched for credentials, in order |

## Behavior

- Without credentials, with malformed credentials, or when `validate` returns `false`, the response is `401 Unauthorized` with a `WWW-Authenticate: Basic realm="..."` header, and neither later middleware nor the handler runs.
- After a successful check, `depot.basic_auth_username()` returns the username. On routes without the middleware it returns `None`.
- The scheme name is matched without regard to case. The decoded credentials must be UTF-8; they are split at the first `:`, so a password may contain colons and a username may not.
- There is no lockout after failed attempts. Add the [rate limiter](/guide/features/rate-limiter) in front of it.

## Related

- [Force HTTPS](/guide/features/force-https)
- [JWT authentication](/guide/features/jwt-auth)
- [Sessions](/guide/features/session)
- [Example: basic-auth](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/basic-auth)
