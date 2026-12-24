---
title: 实践
description: 大多数应用都会遇到的任务及完整做法：错误处理、数据库、文件、模板、测试、TLS、停机和部署。
---

# 实践

每一页完整解决一个任务，其中的代码可以直接复制到项目中。

## 编写应用

| 任务 | 页面 |
| --- | --- |
| 把错误转换为响应，并记录原因 | [错误处理](/guide/topics/handle-error) |
| 用连接池和事务访问 PostgreSQL | [数据库](/guide/topics/working-with-database) |
| 接收表单中的文件 | [上传文件](/guide/topics/upload-file) |
| 发送供查看或下载的文件 | [发送文件](/guide/topics/send-file) |
| 在服务端渲染 HTML | [模板](/guide/topics/use-template-engine) |
| 不经过网络测试路由 | [测试](/guide/topics/testing) |

## 在生产环境运行

| 任务 | 页面 |
| --- | --- |
| 提供 HTTPS 和 HTTP/3，证书来自文件或 Let's Encrypt | [TLS 与 HTTP/3](/guide/topics/tls-and-http3) |
| 在进程结束前完成进行中的请求 | [优雅停机](/guide/topics/graceful-shutdown) |
| 构建发布版本、打包并在代理后面运行 | [部署](/guide/topics/deployment) |

## 相关内容

- [核心概念](/guide/concepts/)：这些页面用到的基础部分
- [功能](/guide/features/)：认证、限流、缓存、WebSocket 等
