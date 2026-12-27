---
title: Ecosystem
description: The Salvo CLI, libraries that go well with Salvo, projects built on it, and where to get help.
---

# Ecosystem

## Salvo CLI

[salvo-cli](https://github.com/salvo-rs/salvo-cli) works inside an existing project. It copies modules such as JWT authentication or S3 storage into your source tree, and generates structs, handlers, routes and OpenAPI documentation from SQL queries.

```bash
cargo install salvo-cli
salvo init
salvo list
```

## Libraries

Salvo does not wrap these crates; use them directly. The choices match what Salvo itself and its examples use.

| Need | Crate | Notes |
| --- | --- | --- |
| Async runtime | [tokio](https://docs.rs/tokio) | Required, with `macros` and `rt-multi-thread` |
| Serialization | [serde](https://docs.rs/serde) | Required for `Json<T>` and extractors, with `derive` |
| PostgreSQL, MySQL, SQLite | [sqlx](https://docs.rs/sqlx) | See [Databases](/guide/topics/working-with-database) |
| Date and time | [jiff](https://docs.rs/jiff) | Used inside Salvo; OpenAPI schemas through the `jiff` feature of `salvo-oapi` |
| Errors | [thiserror](https://docs.rs/thiserror), [anyhow](https://docs.rs/anyhow) | See [Error handling](/guide/topics/handle-error) |
| Logs and traces | [tracing](https://docs.rs/tracing), [tracing-subscriber](https://docs.rs/tracing-subscriber) | See [Logging](/guide/features/logging) |
| HTTP client | [reqwest](https://docs.rs/reqwest) | Create one client and share it with [affix_state](/guide/features/affix-state) |
| Templates | [askama](https://docs.rs/askama) | See [Templates](/guide/topics/use-template-engine) |
| Middleware from tower | [tower](https://docs.rs/tower), [tower-http](https://docs.rs/tower-http) | See [tower](/guide/features/tower-compat) |
| Memory allocator | [tikv-jemallocator](https://docs.rs/tikv-jemallocator) | Can lower memory use of long-running servers on Linux |

Middleware published by the community is listed in [Third-party middleware](/guide/features/third-party).

## Built with Salvo

- [Seelen UI](https://github.com/eythaann/Seelen-UI): a customizable desktop environment for Windows
- [dora](https://github.com/dora-rs/dora): a dataflow framework for robotics
- [RMQTT](https://github.com/rmqtt/rmqtt): a distributed MQTT broker
- [AI00 Server](https://github.com/Ai00-X/ai00_server): an inference server for RWKV models
- [Palpo](https://github.com/palpo-matrix-server/palpo): a Matrix server
- [mvt-rs](https://github.com/mvt-proj/mvt-rs): a vector tile server for PostGIS
- [Terraphim AI](https://github.com/terraphim/terraphim-ai): a private AI assistant
- [Gatel](https://github.com/salvo-rs/gatel): a reverse proxy and web server configured with KDL

The full list is in [ECOSYSTEM.md](https://github.com/salvo-rs/salvo/blob/v2.0.0-rc.3/ECOSYSTEM.md). Pull requests with your project are welcome.

## Getting help

- [GitHub issues](https://github.com/salvo-rs/salvo/issues) for bugs and feature requests
- [Discord](https://discord.gg/G8KfmS6ByH) for questions in English
- [QQ group](https://qm.qq.com/q/IfBy8ezZEk) for questions in Chinese
- [Documentation source](https://github.com/salvo-rs/website) for corrections to these pages
