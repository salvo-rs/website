---
title: 第三方中间件
description: 为 Salvo 提供中间件的社区 crate、它们各自需要的 Salvo 版本，以及添加之前如何检查。
---

# 第三方中间件

这些 crate 在 Salvo 仓库之外开发。添加之前请检查它是否支持 Salvo 2.0：为其他主版本编写的中间件没有为你所用的 `salvo` 实现 `Handler` trait，无法编译。

## crate 列表

表中是 2026 年 12 月时 crates.io 上的最新版本。

| crate | 用途 | 能否用于 2.0.0-rc.3 |
| --- | --- | --- |
| [socketioxide](https://github.com/Totodore/socketioxide) | Socket.IO 服务器 | 可以，0.19.2 作为 [Tower 服务](/guide/features/tower-compat)使用 |
| [protect-salvo](https://github.com/DDtKey/protect-endpoints) | 用 Handler 上的宏检查权限 | 不能，0.2.0 需要 `salvo` 0.75 |
| [salvo-casbin](https://github.com/apache/casbin-rust-salvo-casbin) | 基于 Casbin 策略的访问控制 | 不能，0.73.3 需要 `>=0.73`，这个要求不匹配候选版本 |
| [salvo-captcha](https://crates.io/crates/salvo-captcha) | 验证码 | 不能，0.4.1 需要 `salvo_core` 0.79 或更早的版本 |

Socketioxide 不依赖 Salvo。用 `SocketIo::new_svc()` 创建服务，再按[接受任意请求体类型的 Service](/guide/features/tower-compat#接受任意请求体类型的-service) 中的方法挂载到 `socket.io/{**rest}`。长轮询和 WebSocket 都可以使用。

检查权限时，在 [JWT 认证](/guide/features/jwt-auth)或 [Basic 认证](/guide/features/basic-auth)之后加一个自己编写的小型[中间件](/guide/concepts/middleware)，往往就够了。

## 检查 crate

在 crates.io 的依赖列表中查看它对 `salvo` 或 `salvo_core` 的版本要求，其中必须写明版本 2。添加之后，再确认构建中只有一个 Salvo 版本：

```bash
cargo tree -i salvo_core
```

如果命令报告 specification 有歧义（ambiguous）并列出两个版本，说明这个 crate 需要另一个 Salvo 版本。不要用覆盖依赖的方式绕过，因为两者的 API 不同。

- `>=0.73` 这样的要求不能说明是否支持 2.0：Cargo 会接受之后的任何正式版本，不管这个 crate 能否用它编译。
- 只有版本要求本身写明了候选版本（例如 `2.0.0-rc.3`），Cargo 才会选择候选版本。
- 提供 Tower `Layer` 或 `Service` 的 crate 不依赖 Salvo 版本，可以通过 [Tower 兼容](/guide/features/tower-compat)使用。

## 相关内容

- [生态](/guide/ecosystem)
- [Tower 兼容](/guide/features/tower-compat)
- [ECOSYSTEM.md](https://github.com/salvo-rs/salvo/blob/v2.0.0-rc.3/ECOSYSTEM.md)：可以把你自己的 crate 添加到这个列表
