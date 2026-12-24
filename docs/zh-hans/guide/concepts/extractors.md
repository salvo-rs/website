---
title: 提取器
description: 用 derive(Extractible) 或 JsonBody 等包装类型，把路径、查询、Header、Cookie、请求体和 Depot 填入带类型的 Handler 参数。
---

# 提取器

提取器是 Handler 的参数，Salvo 会在 Handler 运行前用请求中的数据填好它。需要合并多个来源时，为结构体派生 `Extractible`；只取一个值时，用 `JsonBody<T>`、`PathParam<T>` 这类包装类型。

## 依赖

提取器在默认 Feature 中：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize, Extractible)]
#[salvo(extract(default_source(from = "body")))]
struct UpdateArticle {
    #[salvo(extract(source(from = "param")))]
    id: u64,
    #[salvo(extract(source(from = "query")))]
    #[serde(default)]
    notify: bool,
    #[salvo(extract(source(from = "header"), rename = "user-agent"))]
    client: Option<String>,
    title: String,
    tags: Vec<String>,
}

#[handler]
async fn update_article(input: UpdateArticle) -> Json<UpdateArticle> {
    Json(input)
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("articles/{id}").put(update_article);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -X PUT -A demo --json '{"title":"Hello","tags":["rust"]}' 'http://127.0.0.1:8698/articles/7?notify=true'
# {"id":7,"notify":true,"client":"demo","title":"Hello","tags":["rust"]}
```

`title` 和 `tags` 没有指定来源，因此使用 `default_source`。请求体可以是 JSON，也可以是表单。

## 选择提取方式

| 需求 | 用法 |
| --- | --- |
| 从请求的多个部分得到一个结构体 | 在结构体上写 `#[derive(Extractible)]` |
| 整个请求体，或单个参数 | 下面的包装类型 |
| 生成 OpenAPI 文档 | 两种都可以，把 `#[handler]` 换成 `#[endpoint]`，见 [OpenAPI](/guide/features/openapi) |
| 自定义错误响应 | `req.extract::<T>(depot).await`，或[请求](/guide/concepts/request)中的方法 |

## 包装类型

它们位于 `salvo::extract`，不需要额外的 Feature。对于参数、Cookie 和 Header，参数名就是要读取的名称：

```rust
use salvo::extract::{JsonBody, PathParam, QueryParam};
use serde::Deserialize;

#[derive(Deserialize)]
struct NewComment {
    text: String,
}

#[handler]
async fn create_comment(
    article_id: PathParam<u64>,
    draft: QueryParam<bool, false>,
    body: JsonBody<NewComment>,
) -> String {
    let draft = draft.into_inner().unwrap_or(false);
    let comment = body.into_inner();
    format!("{}: {} (draft: {draft})", article_id.into_inner(), comment.text)
}
```

| 类型 | 读取来源 | 可选形式 |
| --- | --- | --- |
| `PathParam<T>` | 与参数同名的路径参数 | 无 |
| `QueryParam<T>` | 查询参数 | `QueryParam<T, false>` |
| `HeaderParam<T>` | Header；参数 `user_agent` 查找的是 `user_agent`，不是 `user-agent` | `HeaderParam<T, false>` |
| `CookieParam<T>` | Cookie | `CookieParam<T, false>` |
| `JsonBody<T>` | 按 JSON 解析的整个请求体 | `Option<JsonBody<T>>` |
| `FormBody<T>` | 按表单解析的整个请求体 | `Option<FormBody<T>>` |
| `FormFile`、`FormFiles` | 上传的文件，见[上传文件](/guide/topics/upload-file) | `Option<FormFile>` |

- `into_inner()` 取出值：必填形式得到 `T`，`false` 形式得到 `Option<T>`。
- 使用 `false` 形式时，值存在但无效也会得到 `None`。
- `salvo::oapi::extract` 导出的是同一批类型。配合 `#[endpoint]` 使用时，它们还会把参数或请求体写入 OpenAPI 文档。

## 属性

`#[derive(Extractible)]` 用于带具名字段的结构体，并且该结构体还要实现 `serde::Deserialize`。设置写在 `#[salvo(extract(...))]` 里。

结构体上的属性：

| 属性 | 作用 |
| --- | --- |
| `default_source(from = "...")` | 没有写 `source` 的字段使用的来源，可以重复 |
| `rename_all = "..."` | 所有名称的格式：`lowercase`、`UPPERCASE`、`PascalCase`、`camelCase`、`snake_case`、`SCREAMING_SNAKE_CASE`、`kebab-case` 或 `SCREAMING-KEBAB-CASE` |

字段上的属性：

| 属性 | 作用 |
| --- | --- |
| `source(from = "...")` | 该字段的来源，取代默认来源，可以重复 |
| `source(from = "...", parse = "...")` | 同上，并指定格式 |
| `rename = "..."` | 要查找的名称，优先于 `rename_all` |
| `alias = "..."` | 另一个可接受的名称，可以重复 |
| `flatten` | 用字段自身的 `Extractible` 类型来填充，不能与 `source` 或 `alias` 同时使用 |

`from` 的取值：

| `from` | 读取来源 |
| --- | --- |
| `param` | 路径参数 |
| `query` | 查询字符串 |
| `header` | Header |
| `cookie` | Cookie |
| `body` | JSON 对象的成员或表单字段 |
| `depot` | 用 `depot.insert(name, value)` 存入的值 |

`parse` 的取值：

| `parse` | 作用 |
| --- | --- |
| `smart` | 默认值。请求体按 `Content-Type` 解析，其他来源视为普通文本 |
| `json` | 值是 JSON：可以是 JSON 请求体的成员，也可以是查询参数、Header、Cookie 或表单字段的文本，这段文本会作为 JSON 文档解析 |
| `multimap` | 请求体必须是表单，JSON 请求体会返回 400 |

同一结构体上的 serde 属性也有效，包括 `rename`、`rename_all`、`alias`、`default` 和 `skip`。`extract` 中的名称优先于 serde 的名称。`#[serde(flatten)]` 会导致编译错误，请改用 `#[salvo(extract(flatten))]`。

:::warning
不要漏写内层的 `extract(...)`。`#[salvo(default_source(from = "query"))]` 和 `#[salvo(rename = "x")]` 可以通过编译，但会被忽略，结果是必填字段总是返回 400。
:::

## 用 flatten 组合提取器

`flatten` 可以复用一组字段，每组保留各自的来源：

```rust
use serde::Deserialize;

#[derive(Deserialize, Extractible)]
#[salvo(extract(default_source(from = "query")))]
struct Pagination {
    #[serde(default)]
    page: u32,
    per_page: Option<u32>,
}

#[derive(Deserialize, Extractible)]
struct ListArticles {
    #[salvo(extract(source(from = "param")))]
    author: String,
    #[salvo(extract(flatten))]
    pagination: Pagination,
}
```

请求中没有该组的任何值时，`Option<Group>` 为 `None`。如果必填的值只有一部分，提取会失败。

## 接受多个名称或来源

来源按顺序尝试，取第一个含有该名称的来源。如果它的值无效，提取直接失败，不会再尝试下一个：

```rust
use serde::Deserialize;

#[derive(Deserialize, Extractible)]
#[salvo(extract(rename_all = "camelCase"))]
struct Search {
    #[salvo(extract(source(from = "query"), source(from = "body"), alias = "q"))]
    search_text: String,
    #[salvo(extract(source(from = "query", parse = "json")))]
    filter: Option<Vec<u32>>,
}
```

它接受 `?searchText=salvo` 和 `?q=salvo`，也接受写成 JSON 数组的 `?filter=[1,2]`。

## 读取中间件写入的值

`from = "depot"` 按字段名查找。值必须用 `depot.insert` 存入，类型可以是 `String`、`&'static str`、`Arc<String>`、`Arc<str>`、整数、浮点数或 `bool`；按类型存入的值找不到。

```rust
use serde::Deserialize;

#[derive(Deserialize, Extractible)]
struct Context {
    #[salvo(extract(source(from = "depot")))]
    user_id: u64,
}

#[handler]
async fn authenticate(depot: &mut Depot) {
    depot.insert("user_id", 7u64);
}

#[handler]
async fn show_profile(context: Context) -> String {
    format!("user {}", context.user_id)
}
```

## 从请求中借用数据

字段可以借用字符串，避免复制：

```rust
use std::borrow::Cow;

use serde::Deserialize;

#[derive(Deserialize, Extractible)]
#[salvo(extract(default_source(from = "body")))]
struct Comment<'a> {
    #[serde(borrow)]
    text: Cow<'a, str>,
}

#[handler]
async fn create_comment(comment: Comment<'_>, res: &mut Response) {
    res.render(comment.text.as_ref());
}
```

如果 JSON 字符串含有 `\"`、`\n` 这样的转义，`&str` 字段会返回 400，因为解码后的文本在请求体中并不存在。这时用带 `#[serde(borrow)]` 的 `Cow<str>`，或者 `String`。

## 自行处理失败

```rust
use serde::Deserialize;

#[derive(Deserialize, Extractible)]
#[salvo(extract(default_source(from = "query")))]
struct Filter {
    status: String,
}

#[handler]
async fn list_articles(req: &mut Request, depot: &mut Depot) -> Result<String, StatusError> {
    let filter = req
        .extract::<Filter>(depot)
        .await
        .map_err(|error| StatusError::unprocessable_entity().brief(error.to_string()))?;
    Ok(filter.status)
}
```

`Result<T, E>` 不能用作 Handler 的参数。

## 行为说明

| 情况 | 结果 |
| --- | --- |
| 必填字段缺失，或值无法转换 | 400，Handler 不会运行 |
| 需要从请求体取值，但它既不是 JSON 也不是表单 | 400 |
| 请求体超过[大小限制](/guide/concepts/request)，默认 64 KiB | 413 |
| 字段类型为 `Option<T>`，值缺失或为 JSON `null` | `None` |
| 字段类型为 `Option<T>`，值无效 | 400 |
| 字段带有 `#[serde(default)]`，值缺失 | 默认值 |
| 参数类型为 `Option<MyExtractor>`，有任何缺失或无效 | `None`；请求体过大仍然返回 413 |
| 同一名称在查询、Header 或表单中出现多次 | 取第一个值，`Vec<T>` 取全部 |

- 客户端看到的原因是 `parse http data failed`，不包含字段名。
- 一个 Handler 可以有多个提取器。请求体有缓存，所以可以被多个提取器读取。
- Header 名称使用连字符。名为 `user_agent` 的字段需要 `rename = "user-agent"` 或 `rename_all = "kebab-case"`。
- 结构体没有 `default_source`、字段也没有来源时，该字段始终视为缺失。

## 相关内容

- [请求](/guide/concepts/request)
- [OpenAPI](/guide/features/openapi)
- [上传文件](/guide/topics/upload-file)
- [错误处理](/guide/topics/handle-error)
- [示例：extract-nested](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/extract-nested)
