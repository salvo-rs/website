---
title: Depot
description: 在一次请求内把当前用户等值从中间件传给 Handler，可按类型或名称存取，并安全地读取。
---

# Depot

`Depot` 可以在一次请求期间保存任意类型的值。中间件把值放进去，之后运行的 Handler 再读出来。

## 依赖

`Depot` 是核心功能，位于 `salvo::prelude`：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

中间件存入当前用户，再用一个扩展 trait 让 Handler 以带类型的方式读取：

```rust
use salvo::prelude::*;

struct User {
    name: String,
}

fn find_user(token: &str) -> Option<User> {
    (token == "Bearer secret").then(|| User {
        name: "ann".to_owned(),
    })
}

#[handler]
async fn authenticate(req: &mut Request, depot: &mut Depot) -> Result<(), StatusError> {
    let user = req
        .header::<String>("authorization")
        .and_then(|token| find_user(&token))
        .ok_or_else(StatusError::unauthorized)?;
    depot.insert_typed(user);
    Ok(())
}

trait CurrentUser {
    fn current_user(&self) -> Result<&User, StatusError>;
}

impl CurrentUser for Depot {
    fn current_user(&self) -> Result<&User, StatusError> {
        self.get_typed::<User>()
            .map_err(|_| StatusError::unauthorized())
    }
}

#[handler]
async fn show_profile(depot: &mut Depot) -> Result<String, StatusError> {
    let user = depot.current_user()?;
    Ok(format!("Hello, {}", user.name))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("profile")
        .hoop(authenticate)
        .get(show_profile);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -H 'Authorization: Bearer secret' http://127.0.0.1:8698/profile
# Hello, ann
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8698/profile
# 401
```

中间件返回 `Err(StatusError)` 会结束请求，所以只有用户已知时才会运行 `show_profile`。`current_user` 中的第二次检查用于防范某个路由漏挂了中间件。

## 按类型或按名称存放

某个类型只有一个值时，按类型存放。有多个值，或者值是 `String` 这样的常见类型时，按名称存放：

```rust
depot.insert_typed(User {
    name: "ann".to_owned(),
});
depot.insert("tenant", "acme".to_owned());

let name = depot.get_typed::<User>().map(|user| user.name.as_str());
let tenant = depot.get::<String>("tenant").map(String::as_str);
```

两种方式互相独立：用 `insert_typed` 存入的值不能用 `get` 读取，反之亦然。

## 修改或取出值

```rust
if let Ok(user) = depot.get_typed_mut::<User>() {
    user.name.push_str(" (admin)");
}

if let Ok(user) = depot.remove_typed::<User>() {
    let name: String = user.name;
}

let tenant: Option<String> = depot
    .remove("tenant")
    .and_then(|value| value.downcast::<String>().ok())
    .map(|value| *value);
```

取出后就拥有这个值的所有权，不需要 `Clone`。

## 方法

| 按类型 | 按名称 | 返回值 |
| --- | --- | --- |
| `insert_typed(value)` | `insert(name, value)` | `&mut Depot`，会替换已有的值 |
| `get_typed::<T>()` | `get::<T>(name)` | `Result<&T, Option<&Box<dyn Any + Send + Sync>>>` |
| `get_typed_mut::<T>()` | `get_mut::<T>(name)` | `Result<&mut T, Option<&mut Box<dyn Any + Send + Sync>>>` |
| `remove_typed::<T>()` | | `Result<T, Option<Box<dyn Any + Send + Sync>>>` |
| | `remove(name)` | `Option<Box<dyn Any + Send + Sync>>`，需要 `downcast` |
| `contains_typed::<T>()` | `contains_key(name)` | `bool` |

`Err` 能区分两种失败：`Err(None)` 表示没有这个值，`Err(Some(value))` 表示该名称下存的是另一种类型。这个错误类型没有实现 `std::error::Error`，使用 `?` 之前需要转换，例如 `.map_err(|_| StatusError::internal_server_error())`。

## 行为说明

- 每个请求都有自己的 Depot。从第一个中间件到 [Catcher](/guide/concepts/catcher) 都可以使用它，响应就绪后即被 drop，因此不会有任何内容带到同一连接的下一个请求。
- 值必须满足 `Send + Sync + 'static`。要在 spawn 出去的任务或流式响应体中使用，请先克隆或取出。
- 类型必须完全一致。`insert("n", 1)` 存入的是 `i32`，用 `get::<i64>("n")` 找不到；`insert("s", "a")` 存入的是 `&'static str`，不是 `String`；`Arc<User>` 也不能用 `User` 读取。
- 按名称存放的值还可以由[提取器](/guide/concepts/extractors)通过 `source(from = "depot")` 读取。

## 在请求之间共享状态

每个请求开始时 Depot 都是空的。要让数据库连接池或配置在各处可用，请用 [`affix_state`](/guide/features/affix-state)，这个中间件会把值的克隆放进每个 Depot。

## Salvo 中间件存入的值

有几个 Feature 会把结果放进 Depot，并提供读取方法。这些 trait 都在 `salvo::prelude` 中：

| Feature | Trait | 方法 |
| --- | --- | --- |
| [`basic-auth`](/guide/features/basic-auth) | `BasicAuthDepotExt` | `basic_auth_username()` |
| [`jwt-auth`](/guide/features/jwt-auth) | `JwtAuthDepotExt` | `jwt_auth_state()`、`jwt_auth_data::<C>()`、`jwt_auth_token()` |
| [`session`](/guide/features/session) | `SessionDepotExt` | `session()`、`session_mut()` |
| [`csrf`](/guide/features/csrf) | `CsrfDepotExt` | `csrf_token()` |

## 相关内容

- [共享状态](/guide/features/affix-state)
- [中间件](/guide/concepts/middleware)
- [提取器](/guide/concepts/extractors)
- [示例：use-depot](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/use-depot)
