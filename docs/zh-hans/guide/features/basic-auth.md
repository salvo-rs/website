---
title: Basic 认证
description: 用 HTTP Basic 认证要求用户名和密码，对照自己的用户数据校验，并在 Handler 中读取用户名。
---

# Basic 认证

`BasicAuth` 是一个中间件，从 `Authorization: Basic ...` 请求头读取凭据，交给你编写的校验器判断。它适合内部工具和简单的服务间调用，浏览器会为它弹出自带的登录框。

:::warning
浏览器的每个请求都会带上用户名和密码，而且只做了 Base64 编码。只能在 HTTPS 下使用。
:::

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["basic-auth"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::prelude::*;

struct Admin {
    username: String,
    password: String,
}

impl BasicAuthValidator for Admin {
    async fn validate(&self, username: &str, password: &str, _depot: &mut Depot) -> bool {
        // 用 `&` 而不是 `&&`，两个值总会都比较一遍。
        same(username, &self.username) & same(password, &self.password)
    }
}

/// 比较两个字符串，耗时不会暴露差异出现的位置。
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

## 对照用户表校验

校验器就是普通的结构体，可以持有数据库连接池。它还能拿到 Depot，把查到的用户留给后面的 Handler 使用。`verify_password` 代表密码哈希库（例如 `argon2`）的校验函数。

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

每个请求都会校验一次。密码哈希本来就设计得很慢，应放进 `tokio::task::spawn_blocking` 执行；访问量大的站点请改用 [Session](/guide/features/session) 或 [JWT](/guide/features/jwt-auth)。

## 只保护部分路由

中间件对挂载该 hoop 的 Router 及其所有子级生效。公开的路由要放在它旁边，而不是它下面：

```rust
let router = Router::new()
    .push(Router::with_path("health").get(health))
    .push(
        Router::with_path("admin")
            .hoop(BasicAuth::new(validator))
            .push(Router::with_path("users").get(list_users)),
    );
```

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `set_realm(realm)` | `"realm"` | 受保护区域的名称，写在 `WWW-Authenticate` 中。请使用 ASCII 字符，否则该响应头只剩 `Basic`。 |
| `set_header_names(names)` | `Authorization` | 按顺序查找凭据的请求头 |

## 行为说明

- 没有凭据、凭据格式错误，或 `validate` 返回 `false` 时，响应为 `401 Unauthorized`，并带有 `WWW-Authenticate: Basic realm="..."`，后续中间件和 Handler 都不会执行。
- 校验通过后，`depot.basic_auth_username()` 返回用户名；在没有该中间件的路由上返回 `None`。
- 认证方案名不区分大小写。解码后的凭据必须是 UTF-8，并在第一个 `:` 处分割，因此密码可以包含冒号，用户名不可以。
- 多次失败不会锁定账号。请在它前面加上[限流](/guide/features/rate-limiter)。

## 相关内容

- [强制 HTTPS](/guide/features/force-https)
- [JWT 认证](/guide/features/jwt-auth)
- [Session](/guide/features/session)
- [示例：basic-auth](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/basic-auth)
