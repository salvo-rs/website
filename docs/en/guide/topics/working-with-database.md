---
title: Databases
description: Use PostgreSQL with sqlx in Salvo - connection pool, queries, 404 and 409 responses, transactions, migrations and pool settings.
---

# Databases

Salvo works with every async database crate. This page uses PostgreSQL with [sqlx](https://docs.rs/sqlx/0.9); [examples for other crates](#other-databases-and-orms) are listed at the end.

## Dependencies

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

## Create the database

sqlx applies SQL files from the `migrations` directory. Install its command line tool and create the first one:

```bash
cargo install sqlx-cli --no-default-features --features rustls,postgres
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/app
sqlx database create
sqlx migrate add create_users
```

Write the table definition into the new file `migrations/<timestamp>_create_users.sql`:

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

## Example

The pool is created once and added to every request with [affix_state](/guide/features/affix-state). `AppError` turns database errors into responses, so handlers can use `?` on every query:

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

- `PgPool` is a handle. Cloning it for every request is cheap and does not open a connection.
- Do not look for the email first and insert afterwards: two requests at the same time can both pass such a check. Let the unique constraint decide and translate its error.
- UUIDv7 values begin with a timestamp, so `ORDER BY id DESC` lists the newest users first. The client gets the next page with `?before=<last id>`, which stays fast on large tables, unlike `OFFSET`.
- With PostgreSQL 18 the database can create the ids itself: `id uuid PRIMARY KEY DEFAULT uuidv7()`.
- Pass values with `bind`, never with `format!`. `sqlx::query` and `query_as` accept only `&'static str`, unless you wrap a string in `AssertSqlSafe`.

`AppError` is explained in [Error handling](/guide/topics/handle-error).

## Transactions

Begin a transaction on the pool and run the queries on it. If the function returns early, `tx` is dropped and everything is rolled back:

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

- A transaction keeps one connection of the pool until it ends. Do not wait for other services while it is open.
- When the client disconnects, Salvo drops the running handler, which also rolls back. Move work that has to finish in any case into `tokio::spawn`.

## Migrations

`sqlx migrate run` applies the files that are new, in the order of their timestamps, and records them in the table `_sqlx_migrations`. Do not change a file after it was applied; add another one.

To deploy a single binary, embed the files and apply them at startup, before the server binds its address: `sqlx::migrate!().run(&pool).await?` reads `migrations/` at compile time. A lock in the database makes sure that several instances starting together do not apply them twice. Run `sqlx migrate build-script` once: it creates a `build.rs`, without which Cargo does not notice a new file.

## Pool settings

| Method of `PgPoolOptions` | Default | Effect |
| --- | --- | --- |
| `max_connections(n)` | 10 | Upper limit for this process. The sum over all instances has to stay below `max_connections` of PostgreSQL, which is 100 by default |
| `min_connections(n)` | 0 | Connections kept open while idle |
| `acquire_timeout(d)` | 30 s | How long a query waits for a free connection before it fails with `PoolTimedOut` |
| `idle_timeout(d)` | 10 min | Close connections that were not used for this long |
| `max_lifetime(d)` | 30 min | Replace connections after this time |
| `test_before_acquire(b)` | `true` | Check a connection before it is used. Costs one round trip |

- `connect` opens a connection and fails if the database cannot be reached. `connect_lazy` does not, so the server starts without the database.
- A pool reconnects by itself after the database was restarted.
- Close the pool after a [graceful shutdown](/guide/topics/graceful-shutdown), when `serve` has returned: `pool.close().await`.

## Queries checked at compile time

The macros `sqlx::query!` and `sqlx::query_as!` compare the SQL with a real database while compiling. They need `DATABASE_URL`, or the `.sqlx` directory that `cargo sqlx prepare` writes, which you commit so that CI can build without a database.

## Other databases and ORMs

The Salvo repository contains complete applications:

| Crate | Database | Example |
| --- | --- | --- |
| [sqlx](https://docs.rs/sqlx/0.9) | PostgreSQL | [db-postgres-sqlx](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-postgres-sqlx) |
| [SeaORM](https://www.sea-ql.org/SeaORM/) | PostgreSQL | [db-postgres-sea-orm](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-postgres-sea-orm) |
| SeaORM | SQLite | [db-sea-orm](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-sea-orm) |
| [Diesel](https://diesel.rs) | PostgreSQL | [db-postgres-diesel](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-postgres-diesel) |
| [Toasty](https://github.com/tokio-rs/toasty) | PostgreSQL | [db-postgres-toasty](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-postgres-toasty) |
| [RBatis](https://github.com/rbatis/rbatis) | MySQL | [db-mysql-rbatis](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-mysql-rbatis) |
| [mongodb](https://docs.rs/mongodb) | MongoDB | [db-mongodb](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-mongodb) |
| [Juniper](https://docs.rs/juniper) | GraphQL endpoint, data in memory | [db-graphql](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/db-graphql) |

Diesel is synchronous. Run its queries inside `tokio::task::spawn_blocking`, so that they do not block other requests.

## Related

- [Shared state](/guide/features/affix-state)
- [Error handling](/guide/topics/handle-error)
- [Testing](/guide/topics/testing)
- [Deployment](/guide/topics/deployment)
