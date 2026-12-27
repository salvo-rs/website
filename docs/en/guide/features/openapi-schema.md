---
title: OpenAPI schemas
description: Describe your types in the OpenAPI document with ToSchema, ToParameters, ToResponse and ToResponses - attributes, enums, generics, formats and names.
---

# OpenAPI schemas

The document that [`#[endpoint]`](/guide/features/openapi) produces contains a schema for every type in a body or response. Derive `ToSchema` for these types, `ToParameters` for a struct of parameters, and `ToResponse` or `ToResponses` for responses you use often.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["oapi"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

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

`curl 'http://127.0.0.1:8698/api-doc/openapi.json?pretty'` shows this schema for `Article`, under the name `my_app.Article`:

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

A type that is reached from an endpoint is added to the document on its own; there is no list to maintain. Properties are sorted by name. Doc comments become descriptions, and `#[deprecated]` marks a type or field as deprecated.

## Attributes of a type

Written as `#[salvo(schema(...))]` on the struct or enum:

| Attribute | Effect |
| --- | --- |
| `description = "..."` | Replaces the doc comment |
| `example = json!({...})`, `examples(json!(...), json!(...))` | Examples. `json!` needs no import. |
| `name = Article` | Name in the document, see [below](#names-in-the-document) |
| `title = "..."` | `title` of the schema, not its name |
| `inline` | Writes the schema where the type is used instead of referring to it |
| `rename_all = "camelCase"` | Renames all fields or variants, as `#[serde(rename_all)]` does |
| `value_type = String`, `format = Email` | For tuple structs: the type and format to show instead |
| `default` | Takes the default values from `Default` |
| `min_properties = 1`, `max_properties = 10` | Number of properties |
| `deprecated` | Marks the type as deprecated |
| `no_recursion` | For a type that contains itself. Without it the document gets an extra helper schema. The fields then only refer to their types, so other types in them must be used by another part of the API. |

## Attributes of a field

| Attribute | Effect |
| --- | --- |
| `example`, `examples`, `deprecated` | As for a type |
| `default = 20` | Default value shown in the document |
| `format = Password` | Format of a string or number, see [formats](#formats-and-types-from-other-crates) |
| `value_type = Vec<String>` | Shows this type instead of the real one. `value_type = Object` stands for any object. |
| `minimum`, `maximum`, `exclusive_minimum`, `exclusive_maximum`, `multiple_of` | Limits of a number |
| `min_length`, `max_length`, `pattern = "^[a-z]+$"` | Limits of a string |
| `min_items`, `max_items` | Limits of an array |
| `read_only`, `write_only` | Appears only in responses, or only in requests |
| `required`, `required = false` | Overrides whether the field is required |
| `nullable`, `nullable = false` | Overrides whether `null` is allowed |
| `rename = "..."` | Name of the field. `#[serde(rename)]` wins and is the better choice. |
| `skip` | Leaves the field out of the schema |
| `inline` | Writes the schema of the field in place |
| `schema_with = function` | Calls a function that returns the schema |
| `additional_properties`, `content_encoding`, `content_media_type`, `xml(...)` | The keywords of the same name |

These keywords inform the reader and client generators. Salvo does not check them when it reads a request, so validate the values in the handler.

## Required and nullable fields

| Field | Required | Allows `null` |
| --- | --- | --- |
| `title: String` | Yes | No |
| `summary: Option<String>` | No | Yes |
| `#[serde(default)] tags: Vec<String>` | No | No |
| `#[serde(skip_serializing_if = "...")]` | No | Only with `Option` |

## Serde attributes

`ToSchema` reads the serde attributes, so the schema fits the JSON without repeating anything: `rename`, `rename_all`, `rename_all_fields`, `default`, `flatten`, `skip`, `skip_serializing`, `skip_serializing_if`, `tag`, `content`, `untagged`, `transparent` and `deny_unknown_fields`. If the names for reading and writing differ, the schema has those for writing.

The shape of an enum follows from them:

| Enum | Schema |
| --- | --- |
| Only unit variants | A string with `enum` values |
| No serde attribute | `oneOf` with one object per variant, `{"Text": {...}}` |
| `#[serde(tag = "type")]` | `oneOf` with the tag as a property, and a `discriminator` |
| `#[serde(tag = "type", content = "data")]` | `oneOf` of objects with `type` and `data` |
| `#[serde(untagged)]` | `anyOf` of the variants |

```rust
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Block {
    Text { body: String },
    Image { url: String, alt: Option<String> },
}
```

## Generic types

The type parameters need `ToSchema + 'static`. Every combination that is used gets its own schema:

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

## Formats and types from other crates

`format` takes one of these names, or any string such as `format = "color"`: `Int32`, `Int64`, `Float`, `Double`, `Byte`, `Binary`, `Date`, `DateTime`, `Duration`, `Password`, `Email`, `IdnEmail`, `Hostname`, `IdnHostname`, `UriTemplate`, `JsonPointer`, `RelativeJsonPointer`, `Regex`.

Enable `oapi-preset` instead of `oapi` to use the types of these crates in your own:

| Type | Schema |
| --- | --- |
| `uuid::Uuid` | String, `uuid` |
| `jiff::Timestamp`, `jiff::Zoned`, `jiff::civil::DateTime` | String, `date-time` |
| `jiff::civil::Date`, `jiff::civil::Time` | String, `date`, `time` |
| `jiff::Span`, `jiff::SignedDuration` | String, `duration` |
| `url::Url` | String, `uri` |
| `rust_decimal::Decimal` | String, `decimal` |
| `ulid::Ulid` | String, `ulid` |
| `compact_str::CompactString` | String |
| `smallvec::SmallVec<[T; N]>` | Array |
| `indexmap::IndexMap<K, V>` | Object |

`oapi-preset` also gives integers their exact format, such as `uint32` with a minimum of 0. With `oapi` alone, small integers are `int32` and `u64` is `int64`.

`chrono` and `time` are not part of the preset. Add `salvo-oapi` to your dependencies to enable them; Cargo then turns the feature on for Salvo too:

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["oapi"] }
salvo-oapi = { version = "2.0.0-rc.3", default-features = false, features = ["chrono"] }
```

For any other type, say what it looks like in JSON with `value_type`, or build the schema in a function:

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

## Names in the document

By default a schema is named after the full path of the type, such as `my_app.models.Article`. A namer changes this for the whole document:

```rust
use salvo::oapi::naming::FlexNamer;

let namer = FlexNamer::new().short_mode(true).generic_delimiter("_", "_");
let doc = OpenApi::new("Articles", "1.0.0")
    .namer(namer)
    .merge_router(&routes());
```

| Setting | `my_app::Page<my_app::Article>` |
| --- | --- |
| Default | `my_app.Page_3Cmy_app.Article_3E` |
| `short_mode(true)` | `Page_3CArticle_3E` |
| `short_mode(true).generic_delimiter("_", "_")` | `Page_Article_` |

- Call `namer` before `merge_router`. Schemas that are already in the document keep their names.
- `<` and `>` are not allowed in names and are written as `_3C` and `_3E`; `generic_delimiter` replaces them.
- If two types end up with the same name, the second one gets a number, `Article2`.
- `#[salvo(schema(name = Article))]` sets the name of one type, whatever the namer does.
- For other rules, implement `salvo::oapi::naming::Namer`.

## Read parameters into a struct

`ToParameters` describes a group of parameters and makes the struct an argument of an endpoint:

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

| Attribute | On | Effect |
| --- | --- | --- |
| `default_parameter_in` | Struct | `Query` (the default), `Path`, `Header` or `Cookie` for all fields |
| `rename_all` | Struct | Renames all parameters |
| `names("id", "lang")` | Tuple struct | Names of the fields, in order |
| `parameter_in` | Field | Source of this field |
| `rename` | Field | Name of the parameter. It wins over `#[serde(rename)]`. |
| `style`, `explode` | Field | How a list is written. By default a query list is repeated, `?tag=a&tag=b`; `style = Form, explode = false` reads `?tag=a,b`. |
| `required`, `allow_reserved` | Field | The keywords of the same name |

The attributes of a schema field, such as `minimum`, `format`, `example`, `value_type` and `schema_with`, work here too. A missing or malformed value is answered with 400, also for an `Option` field that is present but malformed.

## Reuse responses

`ToResponses` describes all responses of an endpoint as an enum, or one response as a struct. Each needs a `status_code`, which must come first. The derive only documents the type; `Writer` is what sends it:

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

`ToResponse` describes one response without a status code and stores it under `components.responses`:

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

A type with `ToResponses` can also be listed there, as `responses(ShowArticle)`. Both derives accept `description`, `content_type`, `headers`, `example` and `examples` in `#[salvo(response(...))]`.

## Related

- [OpenAPI](/guide/features/openapi)
- [Extractors](/guide/concepts/extractors)
- [Example: oapi-generics](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/oapi-generics)
- [Example: oapi-todos](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/oapi-todos)
