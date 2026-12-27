---
title: OpenAPI
description: Generate an OpenAPI document from handlers with endpoint, serve it with Swagger UI, Scalar, RapiDoc or ReDoc, and describe parameters, responses and security.
---

# OpenAPI

With the `oapi` feature, `#[endpoint]` replaces `#[handler]` and records the parameters, body and responses of the function. `OpenApi` collects these records from a router into an [OpenAPI](https://spec.openapis.org/oas/v3.1.0) document. The types in the document are described with [`ToSchema`](/guide/features/openapi-schema).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["oapi"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

Use `oapi-preset` instead of `oapi` if your types contain `uuid::Uuid`, `jiff::Timestamp` and [similar types](/guide/features/openapi-schema) from other crates.

## Example

```rust
use std::sync::Mutex;

use salvo::oapi::extract::{JsonBody, PathParam, QueryParam};
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

static TODOS: Mutex<Vec<Todo>> = Mutex::new(Vec::new());

#[derive(Clone, Serialize, ToSchema)]
struct Todo {
    id: u64,
    title: String,
    done: bool,
}

#[derive(Deserialize, ToSchema)]
struct TodoInput {
    #[salvo(schema(min_length = 1, example = "Buy milk"))]
    title: String,
    #[serde(default)]
    done: bool,
}

/// List todos.
///
/// Returns at most `limit` items, 20 by default.
#[endpoint]
async fn list_todos(limit: QueryParam<usize, false>) -> Json<Vec<Todo>> {
    let limit = limit.into_inner().unwrap_or(20);
    let todos = TODOS.lock().expect("lock poisoned");
    Json(todos.iter().take(limit).cloned().collect())
}

/// Create a todo.
#[endpoint(status_codes(201))]
async fn create_todo(input: JsonBody<TodoInput>) -> (StatusCode, Json<Todo>) {
    let input = input.into_inner();
    let mut todos = TODOS.lock().expect("lock poisoned");
    let todo = Todo {
        id: todos.last().map_or(1, |todo| todo.id + 1),
        title: input.title,
        done: input.done,
    };
    todos.push(todo.clone());
    (StatusCode::CREATED, Json(todo))
}

/// Delete a todo.
#[endpoint(status_codes(204, 404))]
async fn delete_todo(id: PathParam<u64>) -> Result<StatusCode, StatusError> {
    let id = id.into_inner();
    let mut todos = TODOS.lock().expect("lock poisoned");
    let index = todos
        .iter()
        .position(|todo| todo.id == id)
        .ok_or_else(StatusError::not_found)?;
    todos.remove(index);
    Ok(StatusCode::NO_CONTENT)
}

fn routes() -> Router {
    Router::with_path("todos")
        .oapi_tag("todos")
        .get(list_todos)
        .post(create_todo)
        .push(Router::with_path("{id}").delete(delete_todo))
}

#[tokio::main]
async fn main() {
    let router = Router::new().push(routes());
    // Collect the document before the routes that serve it are added.
    let doc = OpenApi::new("Todo API", "1.0.0").merge_router(&router);
    let router = router
        .push(doc.into_router("/api-doc/openapi.json"))
        .push(SwaggerUi::new("/api-doc/openapi.json").into_router("/swagger-ui"));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

Open <http://127.0.0.1:8698/swagger-ui> for the user interface. The document itself is at `/api-doc/openapi.json`; add `?pretty` for a readable version.

## Describe an endpoint

Most of the description comes from the code:

| Source | Becomes |
| --- | --- |
| First paragraph of the doc comment | `summary` |
| Rest of the doc comment | `description` |
| `#[deprecated]` | `deprecated: true` |
| Extractor arguments | Parameters and request body |
| Return type | Responses |
| Module path and function name | `operationId`, such as `my_app.todos.list_todos` |

The arguments of `#[endpoint(...)]` add what is missing. Singular and plural names mean the same.

| Argument | Example | Effect |
| --- | --- | --- |
| `tags` | `tags("todos", "public")` | Groups the operation |
| `summary`, `description` | `summary = "List todos"` | Replaces the text of the doc comment |
| `operation_id` | `operation_id = "listTodos"` | Name used by client generators. Set it if generated clients must not change when you move a function. |
| `status_codes` | `status_codes(200, 404)` | Keeps only these status codes and drops all others, including those in `responses`. Ranges such as `"5XX"` and `default` stay. |
| `responses` | `responses((status_code = 409, description = "Exists"))` | Adds or replaces responses |
| `parameters` | `parameters(("page" = u32, Query, description = "Page"))` | Adds parameters that are not extractor arguments |
| `request_body` | `request_body(content = TodoInput, description = "The todo")` | Describes a body read by hand, or adds to that of an extractor |
| `security` | `security(("bearer" = []))` | Security requirements of this operation |

`#[endpoint]` can also be written on an `impl` block with a `handle` method, like [`#[handler]`](/guide/concepts/handler), and [`#[craft(endpoint)]`](/guide/features/craft) does the same for any method.

## Read parameters and bodies

The extractors in `salvo::oapi::extract` read a value and document it. The name of the argument is the name of the parameter.

| Extractor | Reads |
| --- | --- |
| `PathParam<T>` | A parameter of the path |
| `QueryParam<T>` | A query parameter |
| `HeaderParam<T>` | A header |
| `CookieParam<T>` | A cookie |
| `JsonBody<T>` | A JSON body |
| `FormBody<T>` | A URL-encoded or multipart form |
| `FormFile`, `FormFiles` | One uploaded file, or all files of one field |

`QueryParam`, `HeaderParam` and `CookieParam` are required by default. Add `false` to make them optional; `into_inner()` then returns an `Option`. An optional body or file is written `Option<JsonBody<T>>` or `Option<FormFile>`. A form and files in the same function are documented as one multipart body.

- A missing or malformed required value is answered with 400 before the function runs. This response is not in the document unless you list it.
- An optional parameter that cannot be parsed, such as `?overwrite=maybe`, silently becomes `None`.
- A header name with a hyphen cannot be an argument name. Read it with a [`ToParameters`](/guide/features/openapi-schema) struct, which also suits long parameter lists.

To describe an argument, name it in `parameters` and leave out its location. With a location, the entry adds a parameter that is not an argument:

```rust
use salvo::oapi::extract::{PathParam, QueryParam};

#[endpoint(parameters(
    ("id" = u64, description = "Number of the article", minimum = 1),
    ("lang", description = "Language of the text", example = "en"),
    ("x-tenant" = String, Header, description = "Read by a middleware"),
))]
async fn show_article(id: PathParam<u64>, lang: QueryParam<String, false>) -> String {
    let lang = lang.into_inner().unwrap_or_else(|| "en".to_owned());
    format!("article {id} in {lang}")
}
```

Schema keywords such as `minimum` need the type, and an entry with a type marks the parameter as required. For an optional parameter with such keywords, use a `ToParameters` struct. The keywords are documentation: the extractor does not enforce them.

## Describe responses

The return type decides which responses are documented:

| Return type | Responses |
| --- | --- |
| `Json<T>` | 200 with the schema of `T` |
| `String`, `&'static str`, `Text<_>` | 200 with text |
| `(StatusCode, T)` | Those of `T`; name the status with `status_codes` |
| `Option<T>` | Those of `T`, and 404 |
| `Result<T, StatusError>` | Those of `T`, and the error format as `default` or for the error codes in `status_codes` |
| `StatusCode` | Every status code; always limit it with `status_codes` |
| Nothing | An empty default response |

Describe the rest with `responses`:

```rust
use salvo::oapi::extract::JsonBody;

#[endpoint(
    status_codes(201, 409),
    responses(
        (
            status_code = 409,
            description = "An article with this title exists",
            body = StatusError,
            headers(("retry-after" = u32, description = "Seconds to wait")),
        ),
        (status_code = "5XX", description = "Try again later"),
    )
)]
async fn create_article(
    article: JsonBody<Article>,
) -> Result<(StatusCode, Json<Article>), StatusError> {
    Ok((StatusCode::CREATED, Json(article.into_inner())))
}
```

A response has these keys: `status_code` (a number, `"4XX"`, `"default"` or a `StatusCode`), `description`, `body` (a type, or `inline(Type)`), `content_type` (one or `["application/json", "text/xml"]`), `headers`, `example = json!(...)`, `examples` and `links`. To reuse a response, derive [`ToResponse` or `ToResponses`](/guide/features/openapi-schema) and write `response = NotFound` or just the type.

## Set up the document

```rust
use salvo::oapi::{Contact, Info, OpenApi, Server, Tag};

let info = Info::new("Todo API", env!("CARGO_PKG_VERSION"))
    .description("Manage todos.")
    .contact(Contact::new().email("api@example.com"));
let doc = OpenApi::with_info(info)
    .servers([Server::new("https://api.example.com")])
    .tags([Tag::new("todos").description("Everything about todos")])
    .merge_router(&routes());
let json = doc.to_pretty_json()?;
```

- `merge_router` reads the routes that exist at that moment. Routes added to the router later are missing from the document.
- Handlers written with `#[handler]` are left out. Use that for routes that should not be public knowledge.
- `merge_router_with_base(&router, "/api")` puts `/api` before every path. Use it if the router is mounted elsewhere or a proxy adds the prefix.
- `into_router(path)` serves the document as JSON. `to_json()`, `to_pretty_json()` and, with the `yaml` feature of `oapi-preset`, `to_yaml()` return it, for example to write it to a file for a client generator.
- The document uses OpenAPI 3.1. `openapi_version(OpenApiVersion::Version3_2)` switches to 3.2, which is needed to document `QUERY` routes.

## Show a user interface

```rust
use salvo::oapi::swagger_ui::Config;

let url = "/api-doc/openapi.json";
let config = Config::new([url]).try_it_out_enabled(true);
let router = Router::new()
    .push(SwaggerUi::new(config).title("Todo API").into_router("/swagger-ui"))
    .push(Scalar::new(url).into_router("/scalar"))
    .push(RapiDoc::new(url).into_router("/rapidoc"))
    .push(ReDoc::new(url).into_router("/redoc"));
```

| Type | JavaScript | Sends requests |
| --- | --- | --- |
| `SwaggerUi` | Built into the binary | Yes |
| `Scalar`, `RapiDoc` | Loaded from a CDN by the browser | Yes |
| `ReDoc` | Loaded from a CDN by the browser | No |

The argument is the URL of the document. `SwaggerUi` also takes a `swagger_ui::Config` with the [settings of Swagger UI](https://swagger.io/docs/open-source-tools/swagger-ui/usage/configuration/). The three that use a CDN load the current version of the library. In production, pin a version with `lib_url(url)` and `integrity(hash)`, or host the file yourself.

## Set tags and security for a group

A router passes these on to every endpoint below it:

```rust
use salvo::oapi::SecurityRequirement;

let router = Router::with_path("admin")
    .oapi_tag("admin")
    .oapi_security(SecurityRequirement::new("bearer", Vec::<String>::new()))
    .push(Router::with_path("todos").get(list_todos));
```

The security requirement is an alternative to those of the endpoint: meeting either of them is enough. An endpoint cannot remove it, so do not put a public endpoint below such a router.

Tags and requirements describe the API and protect nothing. Add the middleware that checks the request as well; the document does not notice middleware on its own.

## Describe authentication

Register a scheme under a name, then require it by that name for the document, a router or an endpoint:

```rust
use salvo::oapi::security::{ApiKey, ApiKeyValue, Http, HttpAuthScheme};
use salvo::oapi::{OpenApi, SecurityRequirement, SecurityScheme};

let doc = OpenApi::new("Todo API", "1.0.0")
    .add_security_scheme(
        "bearer",
        SecurityScheme::Http(Http::new(HttpAuthScheme::Bearer).bearer_format("JWT")),
    )
    .add_security_scheme(
        "api_key",
        SecurityScheme::ApiKey(ApiKey::Header(ApiKeyValue::new("x-api-key"))),
    )
    .security([SecurityRequirement::new("bearer", Vec::<String>::new())]);
```

| Endpoint | Meaning |
| --- | --- |
| No `security` | The requirement of the document applies |
| `security(("bearer" = []))` | `bearer` is required |
| `security(("bearer" = []), ("api_key" = []))` | Either of the two |
| `security(("bearer" = [], "api_key" = []))` | Both |
| `security()` | Public, even if the document has a requirement. One set on a router still applies. |

The strings in the brackets are OAuth2 scopes. `salvo::oapi::security` also has `OAuth2` with all of its flows, and `OpenIdConnect`.

## Log in from Swagger UI

This program has an OAuth2 token endpoint for the password flow, so the "Authorize" button of Swagger UI asks for a username and password, gets a token and sends it with every request. It needs the `jwt-auth` feature and `jsonwebtoken = "12"`; [JWT authentication](/guide/features/jwt-auth) explains that part.

```rust
use jsonwebtoken::{EncodingKey, Header, encode, get_current_timestamp};
use salvo::jwt_auth::ConstDecoder;
use salvo::oapi::extract::FormBody;
use salvo::oapi::security::{Flow, OAuth2, Password, Scopes};
use salvo::oapi::{OpenApi, SecurityRequirement, SecurityScheme};
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

const TOKEN_LIFETIME_SECS: u64 = 15 * 60;

#[derive(Clone, Serialize, Deserialize)]
struct Claims {
    sub: String,
    exp: u64,
}

#[derive(Deserialize, ToSchema)]
struct PasswordGrant {
    #[salvo(schema(example = "password"))]
    grant_type: String,
    username: String,
    #[salvo(schema(format = Password))]
    password: String,
}

#[derive(Serialize, ToSchema)]
struct Token {
    access_token: String,
    token_type: String,
    expires_in: u64,
}

struct IssueToken {
    key: EncodingKey,
}

/// Exchange a username and password for a token.
#[endpoint(tags("auth"), status_codes(200, 400))]
impl IssueToken {
    async fn handle(&self, grant: FormBody<PasswordGrant>) -> Result<Json<Token>, StatusError> {
        let grant = grant.into_inner();
        if grant.grant_type != "password" || !verify_password(&grant.username, &grant.password) {
            return Err(StatusError::bad_request());
        }
        let claims = Claims {
            sub: grant.username,
            exp: get_current_timestamp() + TOKEN_LIFETIME_SECS,
        };
        let access_token = encode(&Header::default(), &claims, &self.key)
            .map_err(|_| StatusError::internal_server_error())?;
        Ok(Json(Token {
            access_token,
            token_type: "Bearer".to_owned(),
            expires_in: TOKEN_LIFETIME_SECS,
        }))
    }
}

// Replace this with a lookup of the user and a check of the stored password hash.
fn verify_password(username: &str, password: &str) -> bool {
    username == "admin" && std::env::var("ADMIN_PASSWORD").is_ok_and(|value| value == password)
}

/// Show the current user.
#[endpoint(tags("users"), status_codes(200, 401))]
async fn profile(depot: &mut Depot) -> Result<String, StatusError> {
    let token = depot
        .jwt_auth_data::<Claims>()
        .ok_or_else(StatusError::unauthorized)?;
    Ok(format!("Hello, {}", token.claims.sub))
}

#[tokio::main]
async fn main() {
    let secret = std::env::var("JWT_SECRET").expect("JWT_SECRET must be set");
    let key = EncodingKey::from_secret(secret.as_bytes()).expect("JWT_SECRET must not be empty");
    let decoder =
        ConstDecoder::from_secret(secret.as_bytes()).expect("JWT_SECRET must not be empty");
    let auth: JwtAuth<Claims, _> = JwtAuth::new(decoder);

    let router = Router::new()
        .push(Router::with_path("oauth/token").post(IssueToken { key }))
        .push(
            Router::with_path("profile")
                .hoop(auth)
                .oapi_security(SecurityRequirement::new("login", Vec::<String>::new()))
                .get(profile),
        );
    let login = OAuth2::new([Flow::Password(Password::new("/oauth/token", Scopes::new()))]);
    let doc = OpenApi::new("Example", "1.0.0")
        .add_security_scheme("login", SecurityScheme::OAuth2(login))
        .merge_router(&router);
    let router = router
        .push(doc.into_router("/api-doc/openapi.json"))
        .push(SwaggerUi::new("/api-doc/openapi.json").into_router("/swagger-ui"));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

Start it with `JWT_SECRET=$(openssl rand -hex 32) ADMIN_PASSWORD=correct-horse cargo run`, open `/swagger-ui`, click "Authorize" and log in as `admin`. The client ID and secret can stay empty. The token endpoint must be outside the router that requires the token.

:::warning
The password flow suits only your own login behind your own API documentation. Use the authorization code flow, `Flow::AuthorizationCode`, for applications of others.
:::

## Combine documents

Large applications can build one document per module and join them:

```rust
let todos = OpenApi::new("Todos", "1.0.0").merge_router(&todo_routes());
let users = OpenApi::new("Users", "1.0.0").merge_router(&user_routes());
let doc = OpenApi::new("Everything", "1.0.0")
    .merge(todos)
    .nest("/v2", users);
```

`nest` puts a prefix before the paths of the other document. For the same path and method, the document merged last wins. Title, version and servers of the outer document stay. Schemas that differ but have the same name are renamed.

## Find mistakes in a test

`merge_router` only logs a warning about routes it cannot document correctly. `try_merge_router` returns them, so that a test can fail:

```rust
#[test]
fn every_route_is_documented_correctly() {
    if let Err(problems) = OpenApi::new("Test", "1.0.0").try_merge_router(&routes()) {
        panic!("{problems:#?}");
    }
}
```

| `RouterIssue` | Cause |
| --- | --- |
| `MissingParameter` | The path has a parameter that the endpoint does not describe |
| `UnknownParameter` | The endpoint has a path parameter that is not in the path, often a typo |
| `DuplicateOperation` | Two endpoints have the same path and method; the first one is kept |
| `MissingMethod` | The endpoint was added with `goal`, without a method |
| `UnsupportedMethod` | OpenAPI 3.1 cannot describe the method |

## Related

- [OpenAPI schemas](/guide/features/openapi-schema)
- [Handlers from methods](/guide/features/craft)
- [JWT authentication](/guide/features/jwt-auth)
- [Example: oapi-todos](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/oapi-todos)
