---
title: 核心概念
description: Salvo 应用由哪些部分组成，以及每个部分由哪一页说明，从匹配路由到运行服务器。
---

# 核心概念

一个请求依次经过这些部分：**Server** 接受连接，**Router** 选出路由，**中间件**和 **Handler** 依次执行，返回值的 **Writer** 写入响应。如果响应是错误且没有响应体，由 **Catcher** 补上错误页面。

除非页面中另有说明，这些内容都包含在 `salvo` crate 中，不需要额外的 Cargo Feature。

## 处理请求

| 页面 | 用途 |
| --- | --- |
| [Router](/guide/concepts/router) | 把路径、请求方法和主机映射到 Handler，查阅路径语法和匹配顺序 |
| [Handler](/guide/concepts/handler) | 编写 Handler，选择参数和返回类型 |
| [中间件](/guide/concepts/middleware) | 在 Handler 前后执行代码，或提前终止请求 |
| [Depot](/guide/concepts/depot) | 在一次请求内把值从中间件传给 Handler |

## 读取输入

| 页面 | 用途 |
| --- | --- |
| [提取器](/guide/concepts/extractors) | 用 Handler 参数直接接收解析好的带类型的值。处理 JSON 和表单时先看这一页 |
| [请求](/guide/concepts/request) | 手动读取参数、Header、Cookie、请求体和文件 |

## 生成输出

| 页面 | 用途 |
| --- | --- |
| [响应](/guide/concepts/response) | 设置状态码、Header 和 Cookie，输出 JSON、HTML、重定向和流 |
| [Writer 与 Scribe](/guide/concepts/writer) | 让 Handler 返回自己的类型 |
| [错误页面](/guide/concepts/catcher) | 替换默认错误页面，例如改为 JSON |

## 运行服务器

| 页面 | 用途 |
| --- | --- |
| [Server 与 Listener](/guide/concepts/server) | 绑定地址和 Unix socket、限制连接数、设置超时 |

## 相关内容

- [实践](/guide/topics/)：错误处理、数据库、测试、TLS、部署
- [功能](/guide/features/)：内置中间件和较大的功能模块
- [速查表](/guide/cheatsheet)：在一页中查看最常用的代码
