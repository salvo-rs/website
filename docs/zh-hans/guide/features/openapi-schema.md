---
title: OpenAPI Schema
description: 用 ToSchema、ToParameters、ToResponse 和 ToResponses 在文档中描述类型：属性、枚举、泛型、格式与命名。
---

# OpenAPI Schema

[`#[endpoint]`](/guide/features/openapi) 生成的文档中，请求体和响应用到的每个类型都有一个 Schema。为这些类型派生 `ToSchema`，为一组参数的结构体派生 `ToParameters`，为经常使用的响应派生 `ToResponse` 或 `ToResponses`。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["oapi"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::oapi::extract::JsonBody;
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

/// An article on the site.
#[derive(Serialize, Deserialize, ToSchema)]
struct Article {
    #[salvo(schema(min_length = 1, max_length = 200, example = "Hello"))]
    title: String,
    /// Shown in lists
    summary: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    status: Status,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
enum Status {
    Draft,
    Published,
}

#[endpoint]
async fn check_article(article: JsonBody<Article>) -> Json<Article> {
    Json(article.into_inner())
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("articles").post(check_article);
    let doc = OpenApi::new("Articles", "1.0.0").merge_router(&router);
    let router = Router::new()
        .push(router)
        .push(doc.into_router("/api-doc/openapi.json"));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

`curl 'http://127.0.0.1:8698/api-doc/openapi.json?pretty'` 会显示 `Article` 的 Schema，名称为 `my_app.Article`：

```json
{
  "type": "object",
  "description": "An article on the site.",
  "required": ["title", "status"],
  "properties": {
    "status": { "$ref": "#/components/schemas/my_app.Status" },
    "summary": { "type": ["string", "null"], "description": "Shown in lists" },
    "tags": { "type": "array", "items": { "type": "string" } },
    "title": { "type": "string", "examples": ["Hello"], "maxLength": 200, "minLength": 1 }
  }
}
```

endpoint 用到的类型会自动加入文档，不需要维护清单。属性按名称排序。文档注释会成为描述，`#[deprecated]` 会把类型或字段标为已弃用。

## 类型的属性

以 `#[salvo(schema(...))]` 的形式写在结构体或枚举上：

| 属性 | 作用 |
| --- | --- |
| `description = "..."` | 代替文档注释 |
| `example = json!({...})`、`examples(json!(...), json!(...))` | 示例。`json!` 不需要导入。 |
| `name = Article` | 文档中的名称，见[下文](#文档中的名称) |
| `title = "..."` | Schema 的 `title`，不是它的名称 |
| `inline` | 在使用类型的位置直接写出 Schema，而不是引用 |
| `rename_all = "camelCase"` | 重命名所有字段或变体，与 `#[serde(rename_all)]` 相同 |
| `value_type = String`、`format = Email` | 用于元组结构体：改为显示这个类型和格式 |
| `default` | 默认值取自 `Default` |
| `min_properties = 1`、`max_properties = 10` | 属性的数量 |
| `deprecated` | 把类型标为已弃用 |
| `no_recursion` | 用于包含自身的类型，不加时文档中会多出一个辅助 Schema。加上后，字段只引用各自的类型，因此其中的其他类型必须在 API 的别处用到。 |

## 字段的属性

| 属性 | 作用 |
| --- | --- |
| `example`、`examples`、`deprecated` | 与类型上的相同 |
| `default = 20` | 文档中显示的默认值 |
| `format = Password` | 字符串或数字的格式，见[格式](#格式与其他-crate-的类型) |
| `value_type = Vec<String>` | 显示这个类型而不是实际类型。`value_type = Object` 表示任意对象。 |
| `minimum`、`maximum`、`exclusive_minimum`、`exclusive_maximum`、`multiple_of` | 数字的限制 |
| `min_length`、`max_length`、`pattern = "^[a-z]+$"` | 字符串的限制 |
| `min_items`、`max_items` | 数组的限制 |
| `read_only`、`write_only` | 只出现在响应中，或只出现在请求中 |
| `required`、`required = false` | 指定字段是否必填 |
| `nullable`、`nullable = false` | 指定是否允许 `null` |
| `rename = "..."` | 字段名称。`#[serde(rename)]` 优先，也更推荐使用。 |
| `skip` | 不把字段写入 Schema |
| `inline` | 直接写出字段的 Schema |
| `schema_with = function` | 调用一个返回 Schema 的函数 |
| `additional_properties`、`content_encoding`、`content_media_type`、`xml(...)` | 对应的同名关键字 |

这些关键字供读者和客户端生成器参考。Salvo 读取请求时不会检查它们，值的校验要在 Handler 中完成。

## 必填与可为空的字段

| 字段 | 必填 | 允许 `null` |
| --- | --- | --- |
| `title: String` | 是 | 否 |
| `summary: Option<String>` | 否 | 是 |
| `#[serde(default)] tags: Vec<String>` | 否 | 否 |
| `#[serde(skip_serializing_if = "...")]` | 否 | 仅限 `Option` |

## Serde 属性

`ToSchema` 会读取 serde 属性，不必重复书写，Schema 就能与 JSON 一致：`rename`、`rename_all`、`rename_all_fields`、`default`、`flatten`、`skip`、`skip_serializing`、`skip_serializing_if`、`tag`、`content`、`untagged`、`transparent` 和 `deny_unknown_fields`。如果读取和写出时的名称不同，Schema 使用写出时的名称。

枚举的结构由它们决定：

| 枚举 | Schema |
| --- | --- |
| 只有单元变体 | 带有 `enum` 值的字符串 |
| 没有 serde 属性 | `oneOf`，每个变体一个对象，`{"Text": {...}}` |
| `#[serde(tag = "type")]` | `oneOf`，标签是其中一个属性，并带有 `discriminator` |
| `#[serde(tag = "type", content = "data")]` | `oneOf`，对象中有 `type` 和 `data` |
| `#[serde(untagged)]` | 各变体组成的 `anyOf` |

```rust
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Block {
    Text { body: String },
    Image { url: String, alt: Option<String> },
}
```

## 泛型

类型参数需要 `ToSchema + 'static`。每种用到的组合都有各自的 Schema：

```rust
use serde::Serialize;

#[derive(Serialize, ToSchema)]
struct Page<T: ToSchema + 'static> {
    items: Vec<T>,
    total: u64,
}

#[endpoint]
async fn list_articles() -> Json<Page<Article>> {
    Json(Page { items: vec![], total: 0 })
}
```

## 格式与其他 crate 的类型

`format` 可以是下面的名称，也可以是 `format = "color"` 这样的任意字符串：`Int32`、`Int64`、`Float`、`Double`、`Byte`、`Binary`、`Date`、`DateTime`、`Duration`、`Password`、`Email`、`IdnEmail`、`Hostname`、`IdnHostname`、`UriTemplate`、`JsonPointer`、`RelativeJsonPointer`、`Regex`。

用 `oapi-preset` 代替 `oapi`，就能在自己的类型中使用这些 crate 的类型：

| 类型 | Schema |
| --- | --- |
| `uuid::Uuid` | 字符串，`uuid` |
| `jiff::Timestamp`、`jiff::Zoned`、`jiff::civil::DateTime` | 字符串，`date-time` |
| `jiff::civil::Date`、`jiff::civil::Time` | 字符串，`date`、`time` |
| `jiff::Span`、`jiff::SignedDuration` | 字符串，`duration` |
| `url::Url` | 字符串，`uri` |
| `rust_decimal::Decimal` | 字符串，`decimal` |
| `ulid::Ulid` | 字符串，`ulid` |
| `compact_str::CompactString` | 字符串 |
| `smallvec::SmallVec<[T; N]>` | 数组 |
| `indexmap::IndexMap<K, V>` | 对象 |

`oapi-preset` 还会让整数带上准确的格式，例如最小值为 0 的 `uint32`。只用 `oapi` 时，较小的整数都是 `int32`，`u64` 是 `int64`。

`chrono` 和 `time` 不在这个预设中。要启用它们，请把 `salvo-oapi` 加入依赖，Cargo 会让 Salvo 也用上这个 Feature：

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["oapi"] }
salvo-oapi = { version = "2.0.0-rc.3", default-features = false, features = ["chrono"] }
```

其他类型可以用 `value_type` 说明它在 JSON 中的样子，或者用函数构造 Schema：

```rust
use salvo::oapi::{BasicType, Object, Schema};
use serde::Serialize;

fn hex_color() -> Schema {
    Object::new()
        .schema_type(BasicType::String)
        .pattern("^#[0-9a-f]{6}$")
        .into()
}

#[derive(Serialize, ToSchema)]
struct Theme {
    #[salvo(schema(schema_with = hex_color))]
    accent: String,
    #[salvo(schema(value_type = u64))]
    updated_at: std::time::SystemTime,
}
```

## 文档中的名称

Schema 默认以类型的完整路径命名，例如 `my_app.models.Article`。namer 可以改变整个文档的命名方式：

```rust
use salvo::oapi::naming::FlexNamer;

let namer = FlexNamer::new().short_mode(true).generic_delimiter("_", "_");
let doc = OpenApi::new("Articles", "1.0.0")
    .namer(namer)
    .merge_router(&routes());
```

| 设置 | `my_app::Page<my_app::Article>` |
| --- | --- |
| 默认 | `my_app.Page_3Cmy_app.Article_3E` |
| `short_mode(true)` | `Page_3CArticle_3E` |
| `short_mode(true).generic_delimiter("_", "_")` | `Page_Article_` |

- 要在 `merge_router` 之前调用 `namer`，已经在文档中的 Schema 不会改名。
- 名称中不允许出现 `<` 和 `>`，它们会写成 `_3C` 和 `_3E`，可以用 `generic_delimiter` 换成别的字符。
- 如果两个类型最终的名称相同，第二个会带上数字，例如 `Article2`。
- `#[salvo(schema(name = Article))]` 指定单个类型的名称，不受 namer 影响。
- 需要其他规则时，可以实现 `salvo::oapi::naming::Namer`。

## 把参数读入结构体

`ToParameters` 描述一组参数，并让结构体可以作为 endpoint 的函数参数：

```rust
use serde::Deserialize;

#[derive(Deserialize, ToParameters)]
#[salvo(parameters(default_parameter_in = Query))]
struct ArticleQuery {
    /// Page, starting at 1
    #[serde(default = "first_page")]
    #[salvo(parameter(minimum = 1, example = 1))]
    page: u32,
    #[salvo(parameter(maximum = 100))]
    limit: Option<u32>,
    #[serde(default)]
    tag: Vec<String>,
    #[salvo(parameter(rename = "x-tenant", parameter_in = Header))]
    tenant: String,
}

fn first_page() -> u32 {
    1
}

#[endpoint]
async fn search_articles(query: ArticleQuery) -> String {
    let limit = query.limit.unwrap_or(20).min(100);
    format!("page {} of {limit} for {}", query.page, query.tenant)
}
```

| 属性 | 位置 | 作用 |
| --- | --- | --- |
| `default_parameter_in` | 结构体 | 所有字段的来源：`Query`（默认）、`Path`、`Header` 或 `Cookie` |
| `rename_all` | 结构体 | 重命名所有参数 |
| `names("id", "lang")` | 元组结构体 | 按顺序给出各字段的名称 |
| `parameter_in` | 字段 | 这个字段的来源 |
| `rename` | 字段 | 参数名称，优先于 `#[serde(rename)]` |
| `style`、`explode` | 字段 | 列表的写法。查询参数中的列表默认重复书写，即 `?tag=a&tag=b`；`style = Form, explode = false` 则读取 `?tag=a,b`。 |
| `required`、`allow_reserved` | 字段 | 对应的同名关键字 |

Schema 字段的属性，例如 `minimum`、`format`、`example`、`value_type` 和 `schema_with`，在这里同样可用。值缺失或格式不对时返回 400；`Option` 字段如果有值但格式不对，也是如此。

## 复用响应

`ToResponses` 用枚举描述一个 endpoint 的所有响应，或者用结构体描述一个响应。每个响应都要有 `status_code`，并且必须写在最前面。派生宏只负责文档，真正发送响应的是 `Writer`：

```rust
#[derive(ToResponses)]
enum ShowArticle {
    /// The article
    #[salvo(response(status_code = 200))]
    Found(Article),
    /// There is no such article
    #[salvo(response(status_code = 404))]
    Missing,
}

impl Writer for ShowArticle {
    async fn write(self, _req: &mut Request, _depot: &mut Depot, res: &mut Response) {
        match self {
            Self::Found(article) => res.render(Json(article)),
            Self::Missing => res.render(StatusError::not_found()),
        }
    }
}

#[endpoint]
async fn show_article() -> ShowArticle {
    ShowArticle::Missing
}
```

`ToResponse` 描述一个不带状态码的响应，并保存到 `components.responses` 中：

```rust
#[derive(ToResponse)]
#[salvo(response(description = "The article is locked"))]
struct Locked {
    locked_by: String,
}

#[endpoint(responses((status_code = 423, response = Locked)))]
async fn edit_article() -> &'static str {
    "saved"
}
```

实现了 `ToResponses` 的类型也可以列在那里，写成 `responses(ShowArticle)`。两个派生宏都支持在 `#[salvo(response(...))]` 中使用 `description`、`content_type`、`headers`、`example` 和 `examples`。

## 相关内容

- [OpenAPI](/guide/features/openapi)
- [提取器](/guide/concepts/extractors)
- [示例：oapi-generics](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/oapi-generics)
- [示例：oapi-todos](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/oapi-todos)
