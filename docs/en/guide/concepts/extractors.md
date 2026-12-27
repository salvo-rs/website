---
title: Extractors
description: Fill a typed handler parameter from path, query, headers, cookies, body and Depot with derive(Extractible) or wrappers such as JsonBody.
---

# Extractors

An extractor is a handler parameter that Salvo fills from the request before the handler runs. Derive `Extractible` for a struct that combines several sources, or use a wrapper such as `JsonBody<T>` or `PathParam<T>` for a single value.

## Dependencies

Extractors are part of the default features:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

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

`title` and `tags` have no source of their own and use `default_source`. The body may be JSON or a form.

## Choose the kind of extractor

| Need | Use |
| --- | --- |
| One struct from several parts of the request | `#[derive(Extractible)]` on a struct |
| The whole body, or a single parameter | the wrappers below |
| OpenAPI documentation | either one, with `#[endpoint]` instead of `#[handler]`, see [OpenAPI](/guide/features/openapi) |
| Your own error response | `req.extract::<T>(depot).await`, or the methods of [Request](/guide/concepts/request) |

## Wrapper types

They live in `salvo::extract` and need no Cargo feature. For parameters, cookies and headers, the name of the argument is the name of the value:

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

| Type | Reads | Optional form |
| --- | --- | --- |
| `PathParam<T>` | the path parameter named like the argument | none |
| `QueryParam<T>` | a query parameter | `QueryParam<T, false>` |
| `HeaderParam<T>` | a header; an argument `user_agent` looks for `user_agent`, not `user-agent` | `HeaderParam<T, false>` |
| `CookieParam<T>` | a cookie | `CookieParam<T, false>` |
| `JsonBody<T>` | the whole body as JSON | `Option<JsonBody<T>>` |
| `FormBody<T>` | the whole body as a form | `Option<FormBody<T>>` |
| `FormFile`, `FormFiles` | uploaded files, see [Upload files](/guide/topics/upload-file) | `Option<FormFile>` |

- `into_inner()` returns the value; `T` for the required form, `Option<T>` for the `false` form.
- The `false` form is also `None` when the value is present but invalid.
- `salvo::oapi::extract` exports the same types. With `#[endpoint]` they also add the parameter or request body to the OpenAPI document.

## Attributes

`#[derive(Extractible)]` works on structs with named fields that also implement `serde::Deserialize`. The settings go inside `#[salvo(extract(...))]`.

On the struct:

| Attribute | Effect |
| --- | --- |
| `default_source(from = "...")` | Source for every field without a `source`. Can be repeated. |
| `rename_all = "..."` | Case of all names: `lowercase`, `UPPERCASE`, `PascalCase`, `camelCase`, `snake_case`, `SCREAMING_SNAKE_CASE`, `kebab-case` or `SCREAMING-KEBAB-CASE`. |

On a field:

| Attribute | Effect |
| --- | --- |
| `source(from = "...")` | Where the field comes from, instead of the default sources. Can be repeated. |
| `source(from = "...", parse = "...")` | The same, with an explicit format. |
| `rename = "..."` | Name to look for, overrides `rename_all`. |
| `alias = "..."` | Another accepted name. Can be repeated. |
| `flatten` | Fill the field from its own `Extractible` type. Cannot be combined with `source` or `alias`. |

Values of `from`:

| `from` | Reads |
| --- | --- |
| `param` | path parameters |
| `query` | the query string |
| `header` | headers |
| `cookie` | cookies |
| `body` | members of a JSON object or fields of a form |
| `depot` | values stored with `depot.insert(name, value)` |

Values of `parse`:

| `parse` | Effect |
| --- | --- |
| `smart` | Default. The body is parsed by its `Content-Type`; other sources hold plain values. |
| `json` | The value is JSON: a member of a JSON body, or the text of a query parameter, header, cookie or form field, which is parsed as a JSON document. |
| `multimap` | The body must be a form; a JSON body fails with 400. |

serde attributes on the same struct also apply: `rename`, `rename_all`, `alias`, `default` and `skip`. An `extract` name wins over the serde name. `#[serde(flatten)]` is a compile error; use `#[salvo(extract(flatten))]`.

:::warning
Write the inner `extract(...)`. `#[salvo(default_source(from = "query"))]` or `#[salvo(rename = "x")]` without it compiles and is ignored, so required fields always fail with 400.
:::

## Combine extractors with flatten

`flatten` reuses a group of fields. Each group keeps its own sources:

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

An `Option<Group>` is `None` when the request has none of the group's values. If only some of the required ones are there, the extraction fails.

## Accept several names or sources

Sources are tried in order. The first one that has the name is used, and if its value is invalid the extraction fails without trying the next one:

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

This accepts `?searchText=salvo` and `?q=salvo`, and `?filter=[1,2]` as a JSON array.

## Read values set by a middleware

`from = "depot"` finds values by field name. They must be stored with `depot.insert` as a `String`, `&'static str`, `Arc<String>`, `Arc<str>`, an integer, a float or a `bool`; values stored by type are not found.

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

## Borrow from the request

Fields can borrow strings instead of copying them:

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

A `&str` field fails with 400 when the JSON string contains an escape such as `\"` or `\n`, because the decoded text does not exist in the body. Use `Cow<str>` with `#[serde(borrow)]`, or `String`.

## Handle failures yourself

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

`Result<T, E>` cannot be used as a handler parameter.

## Behavior

| Situation | Result |
| --- | --- |
| Required field is missing, or a value does not convert | 400, the handler does not run |
| The body needs a value but is not JSON or a form | 400 |
| Body larger than the [size limit](/guide/concepts/request), 64 KiB by default | 413 |
| Field of type `Option<T>`, value missing or JSON `null` | `None` |
| Field of type `Option<T>`, value invalid | 400 |
| Field with `#[serde(default)]`, value missing | the default |
| Parameter of type `Option<MyExtractor>`, anything missing or invalid | `None`; an oversized body still gives 413 |
| Name occurs several times in a query, header or form | the first value, or all for `Vec<T>` |

- The client sees `parse http data failed` as the reason, not the field name.
- A handler can take several extractors. The body is cached, so more than one may read it.
- Header names contain hyphens. Use `rename = "user-agent"` or `rename_all = "kebab-case"` for a field called `user_agent`.
- A field without a source in a struct without a `default_source` is always missing.

## Related

- [Request](/guide/concepts/request)
- [OpenAPI](/guide/features/openapi)
- [Upload files](/guide/topics/upload-file)
- [Error handling](/guide/topics/handle-error)
- [Example: extract-nested](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/extract-nested)
