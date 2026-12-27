---
title: Shared state
description: Share a database pool, configuration or client with every handler by adding it to the Depot once with affix_state.
---

# Shared state

`affix_state` is a middleware that puts a clone of a value into the [Depot](/guide/concepts/depot) of every request. Use it for database pools, configuration, HTTP clients and other values that live as long as the server.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["affix-state"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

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

## Store several values of the same type

`inject` stores a value by its type, so a second value of the same type replaces the first. Give each one a name with `insert` and read it with `get`:

```rust
let hoop = affix_state::insert("primary_url", "postgres://primary/app")
    .insert("replica_url", "postgres://replica/app");
let router = Router::new().hoop(hoop);

let replica = depot.get::<&str>("replica_url");
```

A wrapper type such as `struct ReplicaPool(PgPool)` with `inject` does the same and is checked by the compiler.

## API

| Function | Stores the value under | Read it with |
| --- | --- | --- |
| `affix_state::inject(value)` | its type | `depot.get_typed::<T>()` |
| `affix_state::insert(key, value)` | a string key | `depot.get::<T>(key)` |

Both return an `AffixList` that has the same two methods, so calls can be chained.

## Behavior

- Values must be `Clone + Send + Sync + 'static`. They are cloned for every request; wrap anything expensive to clone, or anything that has to be mutated, in an `Arc`. Pools such as `sqlx::PgPool` are already cheap to clone.
- The type passed to `get_typed` must match exactly. A value injected as `Arc<Metrics>` is not found as `Metrics`, and the call returns `Err`.
- The state is available to the router that has the hoop and to everything below it, including hoops added after it.

## Related

- [Depot](/guide/concepts/depot)
- [Databases](/guide/topics/working-with-database)
- [Example: affix-state](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/affix-state)
