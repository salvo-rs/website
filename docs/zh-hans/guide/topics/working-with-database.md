---
title: 数据库
description: 在 Salvo 中用 sqlx 访问 PostgreSQL：连接池、查询、404 与 409 响应、事务、迁移和连接池设置。
---

# 数据库

Salvo 可以搭配任何异步数据库 crate 使用。本页使用 PostgreSQL 和 [sqlx](https://docs.rs/sqlx/0.9)，[其他 crate 的示例](#其他数据库与-orm)列在最后。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["affix-state"] }
serde = { version = "1", features = ["derive"] }
sqlx = { version = "0.9", features = ["postgres", "runtime-tokio", "tls-rustls-aws-lc-rs", "uuid"] }
thiserror = "2"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = "0.3"
uuid = { version = "1", features = ["serde", "v7"] }
```

## 创建数据库

sqlx 会执行 `migrations` 目录中的 SQL 文件。安装它的命令行工具，并创建第一个文件：

```bash
cargo install sqlx-cli --no-default-features --features rustls,postgres
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/app
sqlx database create
sqlx migrate add create_users
```

把表定义写入新文件 `migrations/<timestamp>_create_users.sql`：

```sql
CREATE TABLE users (
    id    uuid PRIMARY KEY,
    email text NOT NULL CONSTRAINT users_email_key UNIQUE,
    name  text NOT NULL
);
```

```bash
sqlx migrate run
```

## 示例

连接池只创建一次，由 [affix_state](/guide/features/affix-state) 添加到每个请求中。`AppError` 把数据库错误转换为响应，所以 Handler 可以对每个查询使用 `?`：

```rust
use std::time::Duration;

use salvo::http::ParseError;
use salvo::prelude::*;
use serde::{Deserialize, Serialize};
use sqlx::postgres::{PgPool, PgPoolOptions};
use uuid::Uuid;

#[derive(Debug, thiserror::Error)]
enum AppError {
    #[error("the user does not exist")]
    NotFound,
    #[error("the email address is already in use")]
    EmailTaken,
    #[error("invalid request: {0}")]
    Request(#[from] ParseError),
    #[error("database error: {0}")]
    Database(sqlx::Error),
    #[error("no database pool in the depot")]
    NoPool,
}

impl From<sqlx::Error> for AppError {
    fn from(error: sqlx::Error) -> Self {
        let constraint = error.as_database_error().and_then(|e| e.constraint());
        match constraint {
            Some("users_email_key") => Self::EmailTaken,
            _ => Self::Database(error),
        }
    }
}

impl Writer for AppError {
    async fn write(self, _req: &mut Request, _depot: &mut Depot, res: &mut Response) {
        let response = match &self {
            Self::NotFound => StatusError::not_found(),
            Self::EmailTaken => StatusError::conflict(),
            Self::Request(ParseError::PayloadTooLarge) => StatusError::payload_too_large(),
            Self::Request(_) => StatusError::bad_request(),
            Self::Database(sqlx::Error::PoolTimedOut) => {
                tracing::error!("no free database connection");
                return res.render(StatusError::service_unavailable());
            }
            Self::Database(_) | Self::NoPool => {
                tracing::error!(error = %self, "request failed");
                return res.render(StatusError::internal_server_error());
            }
        };
        res.render(response.brief(self.to_string()));
    }
}

#[derive(Serialize, sqlx::FromRow)]
struct User {
    id: Uuid,
    email: String,
    name: String,
}

#[derive(Deserialize)]
struct NewUser {
    email: String,
    name: String,
}

#[derive(Deserialize)]
struct Page {
    before: Option<Uuid>,
    limit: Option<i64>,
}

fn pool(depot: &Depot) -> Result<&PgPool, AppError> {
    depot.get_typed::<PgPool>().map_err(|_| AppError::NoPool)
}

#[handler]
async fn list_users(req: &mut Request, depot: &mut Depot) -> Result<Json<Vec<User>>, AppError> {
    let page = req.parse_queries::<Page>()?;
    let users = sqlx::query_as::<_, User>(
        "SELECT id, email, name FROM users
         WHERE $1::uuid IS NULL OR id < $1
         ORDER BY id DESC LIMIT $2",
    )
    .bind(page.before)
    .bind(page.limit.unwrap_or(20).clamp(1, 100))
    .fetch_all(pool(depot)?)
    .await?;
    Ok(Json(users))
}

#[handler]
async fn show_user(req: &mut Request, depot: &mut Depot) -> Result<Json<User>, AppError> {
    let id = req.try_param::<Uuid>("id")?;
    let user = sqlx::query_as::<_, User>("SELECT id, email, name FROM users WHERE id = $1")
        .bind(id)
        .fetch_optional(pool(depot)?)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(Json(user))
}

#[handler]
async fn create_user(
    req: &mut Request,
    depot: &mut Depot,
) -> Result<(StatusCode, Json<User>), AppError> {
    let input = req.parse_json::<NewUser>().await?;
    let user = sqlx::query_as::<_, User>(
        "INSERT INTO users (id, email, name) VALUES ($1, $2, $3) RETURNING id, email, name",
    )
    .bind(Uuid::now_v7())
    .bind(&input.email)
    .bind(&input.name)
    .fetch_one(pool(depot)?)
    .await?;
    Ok((StatusCode::CREATED, Json(user)))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt().init();

    let pool = PgPoolOptions::new()
        .max_connections(20)
        .acquire_timeout(Duration::from_secs(5))
        .connect(&std::env::var("DATABASE_URL")?)
        .await?;

    let router = Router::with_path("users")
        .hoop(affix_state::inject(pool))
        .get(list_users)
        .post(create_user)
        .push(Router::with_path("{id}").get(show_user));
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
    Ok(())
}
```

```bash
curl --json '{"email":"ada@example.com","name":"Ada"}' http://127.0.0.1:8698/users
# {"id":"01a2a982-bed5-735a-ba22-67e9ac82ce97","email":"ada@example.com","name":"Ada"}
curl --json '{"email":"ada@example.com","name":"Ada"}' http://127.0.0.1:8698/users
# {"error":{"code":409,"name":"Conflict","brief":"the email address is already in use"}}
curl -H 'accept: application/json' http://127.0.0.1:8698/users/0198c0de-0000-7000-8000-000000000000
# {"error":{"code":404,"name":"Not Found","brief":"the user does not exist"}}
```

- `PgPool` 只是一个句柄。为每个请求克隆它的开销很小，也不会打开新连接。
- 不要先查询邮箱是否存在再插入：同时到达的两个请求可能都通过这种检查。应由唯一约束来判断，再转换它的错误。
- UUIDv7 以时间戳开头，所以 `ORDER BY id DESC` 会先列出最新的用户。客户端用 `?before=<最后一个 id>` 获取下一页；与 `OFFSET` 不同，这种方式在大表上依然很快。
- 使用 PostgreSQL 18 时，可以由数据库生成 id：`id uuid PRIMARY KEY DEFAULT uuidv7()`。
- 用 `bind` 传值，不要用 `format!`。`sqlx::query` 和 `query_as` 只接受 `&'static str`，除非用 `AssertSqlSafe` 包装字符串。

`AppError` 的写法见[错误处理](/guide/topics/handle-error)。

## 事务

在连接池上开启事务，并在事务上执行查询。如果函数提前返回，`tx` 会被丢弃，所有修改都会回滚：

```rust
use sqlx::PgPool;
use uuid::Uuid;

async fn transfer(pool: &PgPool, from: Uuid, to: Uuid, amount: i64) -> Result<bool, sqlx::Error> {
    let mut tx = pool.begin().await?;

    let debit = "UPDATE accounts SET balance = balance - $1 WHERE id = $2 AND balance >= $1";
    let debited = sqlx::query(debit)
        .bind(amount)
        .bind(from)
        .execute(&mut *tx)
        .await?;
    if debited.rows_affected() == 0 {
        return Ok(false);
    }

    let credit = "UPDATE accounts SET balance = balance + $1 WHERE id = $2";
    let credited = sqlx::query(credit)
        .bind(amount)
        .bind(to)
        .execute(&mut *tx)
        .await?;
    if credited.rows_affected() == 0 {
        return Ok(false);
    }

    tx.commit().await?;
    Ok(true)
}
```

- 事务在结束之前一直占用连接池中的一个连接。事务期间不要等待其他服务。
- 客户端断开连接时，Salvo 会丢弃正在运行的 Handler，事务也随之回滚。无论如何都必须完成的工作，应放进 `tokio::spawn`。

## 迁移

`sqlx migrate run` 按时间戳顺序执行尚未执行过的文件，并记录在 `_sqlx_migrations` 表中。文件执行之后不要再修改，应添加新的文件。

如果只想部署一个可执行文件，可以把这些文件嵌入程序，并在启动时、服务器绑定地址之前执行：`sqlx::migrate!().run(&pool).await?` 会在编译时读取 `migrations/`。数据库中的锁保证同时启动的多个实例不会重复执行。请运行一次 `sqlx migrate build-script`：它会创建 `build.rs`，没有这个文件，Cargo 不会注意到新增的迁移文件。

## 连接池设置

| `PgPoolOptions` 的方法 | 默认值 | 作用 |
| --- | --- | --- |
| `max_connections(n)` | 10 | 当前进程的连接数上限。所有实例之和必须小于 PostgreSQL 的 `max_connections`，后者默认为 100 |
| `min_connections(n)` | 0 | 空闲时保持打开的连接数 |
| `acquire_timeout(d)` | 30 秒 | 查询等待空闲连接的最长时间，超过后返回 `PoolTimedOut` 错误 |
| `idle_timeout(d)` | 10 分钟 | 关闭闲置超过这个时间的连接 |
| `max_lifetime(d)` | 30 分钟 | 连接使用超过这个时间后更换 |
| `test_before_acquire(b)` | `true` | 使用连接之前先检查，多一次网络往返 |

- `connect` 会打开一个连接，数据库无法访问时返回错误。`connect_lazy` 不会，所以没有数据库时服务器也能启动。
- 数据库重启之后，连接池会自动重新连接。
- 在[优雅停机](/guide/topics/graceful-shutdown)之后，即 `serve` 返回时关闭连接池：`pool.close().await`。

## 编译时检查查询

宏 `sqlx::query!` 和 `sqlx::query_as!` 在编译时用真实的数据库检查 SQL。它们需要 `DATABASE_URL`，或者由 `cargo sqlx prepare` 生成的 `.sqlx` 目录；把这个目录提交到仓库，CI 就可以在没有数据库的情况下构建。

## 其他数据库与 ORM

Salvo 仓库中有完整的应用：

| crate | 数据库 | 示例 |
| --- | --- | --- |
| [sqlx](https://docs.rs/sqlx/0.9) | PostgreSQL | [db-postgres-sqlx](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-postgres-sqlx) |
| [SeaORM](https://www.sea-ql.org/SeaORM/) | PostgreSQL | [db-postgres-sea-orm](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-postgres-sea-orm) |
| SeaORM | SQLite | [db-sea-orm](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-sea-orm) |
| [Diesel](https://diesel.rs) | PostgreSQL | [db-postgres-diesel](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-postgres-diesel) |
| [Toasty](https://github.com/tokio-rs/toasty) | PostgreSQL | [db-postgres-toasty](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-postgres-toasty) |
| [RBatis](https://github.com/rbatis/rbatis) | MySQL | [db-mysql-rbatis](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-mysql-rbatis) |
| [mongodb](https://docs.rs/mongodb) | MongoDB | [db-mongodb](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-mongodb) |
| [Juniper](https://docs.rs/juniper) | GraphQL 接口，数据保存在内存中 | [db-graphql](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-graphql) |

Diesel 是同步的。请在 `tokio::task::spawn_blocking` 中执行它的查询，以免阻塞其他请求。

## 相关内容

- [共享状态](/guide/features/affix-state)
- [错误处理](/guide/topics/handle-error)
- [测试](/guide/topics/testing)
- [部署](/guide/topics/deployment)
