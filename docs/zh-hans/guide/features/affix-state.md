---
title: 共享状态
description: 用 affix_state 把数据库连接池、配置或客户端一次性放进 Depot，供所有 Handler 使用。
---

# 共享状态

`affix_state` 是一个中间件，会把某个值的克隆放进每个请求的 [Depot](/guide/concepts/depot)。数据库连接池、配置、HTTP 客户端这类与服务器同生命周期的值都适合用它共享。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["affix-state"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use salvo::prelude::*;

#[derive(Clone)]
struct Config {
    greeting: String,
}

#[derive(Default)]
struct Metrics {
    visits: AtomicU64,
}

#[handler]
async fn hello(depot: &mut Depot) -> Result<String, StatusError> {
    let config = depot
        .get_typed::<Config>()
        .map_err(|_| StatusError::internal_server_error())?;
    let metrics = depot
        .get_typed::<Arc<Metrics>>()
        .map_err(|_| StatusError::internal_server_error())?;
    let visits = metrics.visits.fetch_add(1, Ordering::Relaxed) + 1;
    Ok(format!("{}, visitor {visits}", config.greeting))
}

#[tokio::main]
async fn main() {
    let config = Config {
        greeting: "Hello".to_owned(),
    };
    let router = Router::new()
        .hoop(affix_state::inject(config).inject(Arc::new(Metrics::default())))
        .get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698
# Hello, visitor 1
```

## 存放多个同类型的值

`inject` 按类型存放，同一类型的第二个值会覆盖第一个。这时用 `insert` 给每个值起名，再用 `get` 读取：

```rust
let hoop = affix_state::insert("primary_url", "postgres://primary/app")
    .insert("replica_url", "postgres://replica/app");
let router = Router::new().hoop(hoop);

let replica = depot.get::<&str>("replica_url");
```

也可以定义 `struct ReplicaPool(PgPool)` 这样的包装类型再 `inject`，效果相同，而且有编译器检查。

## API

| 函数 | 存放依据 | 读取方式 |
| --- | --- | --- |
| `affix_state::inject(value)` | 值的类型 | `depot.get_typed::<T>()` |
| `affix_state::insert(key, value)` | 字符串键 | `depot.get::<T>(key)` |

两者都返回 `AffixList`，它同样有这两个方法，可以链式调用。

## 行为说明

- 值必须满足 `Clone + Send + Sync + 'static`。每个请求都会克隆一次，克隆开销大或需要修改的值请用 `Arc` 包装。`sqlx::PgPool` 这类连接池本身克隆就很便宜。
- `get_typed` 的类型必须完全一致。以 `Arc<Metrics>` 存入的值，用 `Metrics` 读取会返回 `Err`。
- 状态对挂载该 hoop 的 Router 及其所有子级可见，包括在它之后添加的 hoop。

## 相关内容

- [Depot](/guide/concepts/depot)
- [数据库](/guide/topics/working-with-database)
- [示例：affix-state](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/affix-state)
