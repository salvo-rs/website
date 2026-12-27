---
title: 生态
description: Salvo CLI、适合与 Salvo 搭配的库、基于 Salvo 的项目，以及获取帮助的途径。
---

# 生态

## Salvo CLI

[salvo-cli](https://github.com/salvo-rs/salvo-cli) 用在已有的项目里。它可以把 JWT 认证、S3 存储等模块的源码直接加进你的工程，也可以从 SQL 查询生成结构体、Handler、路由和 OpenAPI 文档。

```bash
cargo install salvo-cli
salvo init
salvo list
```

## 常用库

Salvo 没有封装这些 crate，直接使用即可。这里的选择与 Salvo 自身及其示例一致。

| 需求 | Crate | 说明 |
| --- | --- | --- |
| 异步运行时 | [tokio](https://docs.rs/tokio) | 必需，启用 `macros` 和 `rt-multi-thread` |
| 序列化 | [serde](https://docs.rs/serde) | 使用 `Json<T>` 和提取器时必需，启用 `derive` |
| PostgreSQL、MySQL、SQLite | [sqlx](https://docs.rs/sqlx) | 见[数据库](/guide/topics/working-with-database) |
| 日期与时间 | [jiff](https://docs.rs/jiff) | Salvo 内部也在使用；通过 `salvo-oapi` 的 `jiff` feature 生成 OpenAPI Schema |
| 错误处理 | [thiserror](https://docs.rs/thiserror)、[anyhow](https://docs.rs/anyhow) | 见[错误处理](/guide/topics/handle-error) |
| 日志与追踪 | [tracing](https://docs.rs/tracing)、[tracing-subscriber](https://docs.rs/tracing-subscriber) | 见[日志](/guide/features/logging) |
| HTTP 客户端 | [reqwest](https://docs.rs/reqwest) | 只创建一个客户端，用 [affix_state](/guide/features/affix-state) 共享 |
| 模板 | [askama](https://docs.rs/askama) | 见[模板](/guide/topics/use-template-engine) |
| tower 中间件 | [tower](https://docs.rs/tower)、[tower-http](https://docs.rs/tower-http) | 见 [tower](/guide/features/tower-compat) |
| 内存分配器 | [tikv-jemallocator](https://docs.rs/tikv-jemallocator) | 可以降低 Linux 上长期运行的服务的内存占用 |

社区发布的中间件见[第三方中间件](/guide/features/third-party)。

## 使用 Salvo 的项目

- [Seelen UI](https://github.com/eythaann/Seelen-UI)：可定制的 Windows 桌面环境
- [dora](https://github.com/dora-rs/dora)：面向机器人的数据流框架
- [RMQTT](https://github.com/rmqtt/rmqtt)：分布式 MQTT Broker
- [AI00 Server](https://github.com/Ai00-X/ai00_server)：RWKV 模型的推理服务器
- [Palpo](https://github.com/palpo-matrix-server/palpo)：Matrix 服务器
- [mvt-rs](https://github.com/mvt-proj/mvt-rs)：面向 PostGIS 的矢量瓦片服务器
- [Terraphim AI](https://github.com/terraphim/terraphim-ai)：注重隐私的 AI 助手
- [Gatel](https://github.com/salvo-rs/gatel)：用 KDL 配置的反向代理和 Web 服务器

完整列表见 [ECOSYSTEM.md](https://github.com/salvo-rs/salvo/blob/v2.0.0-rc.3/ECOSYSTEM.md)，欢迎提交 PR 加入你的项目。

## 获取帮助

- [GitHub Issues](https://github.com/salvo-rs/salvo/issues)：反馈缺陷和功能建议
- [Discord](https://discord.gg/G8KfmS6ByH)：英文交流
- [QQ 群](https://qm.qq.com/q/IfBy8ezZEk)：中文交流
- [文档源码](https://github.com/salvo-rs/website)：修正这些页面
