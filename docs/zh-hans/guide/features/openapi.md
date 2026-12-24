---
title: OpenAPI
description: 用 endpoint 从 Handler 生成 OpenAPI 文档，配上 Swagger UI 等界面，并描述参数、响应与认证方式。
---

# OpenAPI

启用 `oapi` Feature 后，用 `#[endpoint]` 代替 `#[handler]`，就会记录函数的参数、请求体和响应。`OpenApi` 从 Router 中收集这些记录，生成 [OpenAPI](https://spec.openapis.org/oas/v3.1.0) 文档。文档中的类型用 [`ToSchema`](/guide/features/openapi-schema) 描述。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["oapi"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

如果你的类型中有其他 crate 的 `uuid::Uuid`、`jiff::Timestamp` 等[类型](/guide/features/openapi-schema)，请用 `oapi-preset` 代替 `oapi`。

## 示例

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
    // 先收集文档，再添加提供文档的路由。
    let doc = OpenApi::new("Todo API", "1.0.0").merge_router(&router);
    let router = router
        .push(doc.into_router("/api-doc/openapi.json"))
        .push(SwaggerUi::new("/api-doc/openapi.json").into_router("/swagger-ui"));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

打开 <http://127.0.0.1:8698/swagger-ui> 就能看到界面。文档本身位于 `/api-doc/openapi.json`，加上 `?pretty` 更便于阅读。

## 描述 endpoint

大部分描述直接来自代码：

| 来源 | 对应内容 |
| --- | --- |
| 文档注释的第一段 | `summary` |
| 文档注释的其余部分 | `description` |
| `#[deprecated]` | `deprecated: true` |
| 提取器参数 | 参数和请求体 |
| 返回类型 | 响应 |
| 模块路径加函数名 | `operationId`，例如 `my_app.todos.list_todos` |

其余信息写在 `#[endpoint(...)]` 的参数里。参数名用单数或复数含义相同。

| 参数 | 示例 | 作用 |
| --- | --- | --- |
| `tags` | `tags("todos", "public")` | 给 operation 分组 |
| `summary`、`description` | `summary = "List todos"` | 代替文档注释中的文字 |
| `operation_id` | `operation_id = "listTodos"` | 客户端生成器使用的名称。如果移动函数时不希望生成的客户端跟着变，就设置它。 |
| `status_codes` | `status_codes(200, 404)` | 只保留这些状态码，其他的全部去掉，包括 `responses` 中写的。`"5XX"` 这样的范围和 `default` 会保留。 |
| `responses` | `responses((status_code = 409, description = "Exists"))` | 添加或替换响应 |
| `parameters` | `parameters(("page" = u32, Query, description = "Page"))` | 添加不是提取器参数的参数 |
| `request_body` | `request_body(content = TodoInput, description = "The todo")` | 描述手动读取的请求体，或者补充提取器的请求体 |
| `security` | `security(("bearer" = []))` | 这个 operation 的认证要求 |

`#[endpoint]` 也可以写在带有 `handle` 方法的 `impl` 块上，与 [`#[handler]`](/guide/concepts/handler) 一样；[`#[craft(endpoint)]`](/guide/features/craft) 则可以用于任意方法。

## 读取参数和请求体

`salvo::oapi::extract` 中的提取器在读取值的同时写入文档。函数参数的名称就是请求参数的名称。

| 提取器 | 读取内容 |
| --- | --- |
| `PathParam<T>` | 路径参数 |
| `QueryParam<T>` | 查询参数 |
| `HeaderParam<T>` | 请求头 |
| `CookieParam<T>` | Cookie |
| `JsonBody<T>` | JSON 请求体 |
| `FormBody<T>` | URL 编码或 multipart 表单 |
| `FormFile`、`FormFiles` | 一个上传的文件，或同一字段的所有文件 |

`QueryParam`、`HeaderParam` 和 `CookieParam` 默认必填。加上 `false` 就变为可选，此时 `into_inner()` 返回 `Option`。可选的请求体或文件写成 `Option<JsonBody<T>>`、`Option<FormFile>`。同一个函数中的表单和文件会合并为一个 multipart 请求体写入文档。

- 必填的值缺失或格式不对时，函数不会运行，直接返回 400。这个响应不会自动写入文档，需要自己列出。
- 可选参数无法解析时（例如 `?overwrite=maybe`）会变成 `None`，没有任何提示。
- 带连字符的请求头不能用作函数参数名，请用 [`ToParameters`](/guide/features/openapi-schema) 结构体读取。参数很多时也适合用它。

要描述某个函数参数，在 `parameters` 中写它的名称，不写位置。写了位置的条目会添加一个不属于函数参数的参数：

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

`minimum` 这类 Schema 关键字需要写出类型，而写了类型的条目会把参数标为必填。可选参数需要这类关键字时，请用 `ToParameters` 结构体。关键字只是文档，提取器不会据此校验。

## 描述响应

返回类型决定文档中有哪些响应：

| 返回类型 | 响应 |
| --- | --- |
| `Json<T>` | 200，带有 `T` 的 Schema |
| `String`、`&'static str`、`Text<_>` | 200，内容为文本 |
| `(StatusCode, T)` | `T` 的响应；用 `status_codes` 指明状态码 |
| `Option<T>` | `T` 的响应，加上 404 |
| `Result<T, StatusError>` | `T` 的响应，以及错误格式：作为 `default`，或用于 `status_codes` 中的错误码 |
| `StatusCode` | 所有状态码，务必用 `status_codes` 限定 |
| 无 | 一个空的默认响应 |

其余的用 `responses` 描述：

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

一个响应可以有这些键：`status_code`（数字、`"4XX"`、`"default"` 或 `StatusCode`）、`description`、`body`（类型，或 `inline(Type)`）、`content_type`（一个值，或 `["application/json", "text/xml"]`）、`headers`、`example = json!(...)`、`examples` 和 `links`。要复用响应，请派生 [`ToResponse` 或 `ToResponses`](/guide/features/openapi-schema)，然后写 `response = NotFound`，或者只写类型。

## 设置文档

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

- `merge_router` 只读取调用时已有的路由，之后添加到 Router 的路由不会出现在文档中。
- 用 `#[handler]` 写的 Handler 不会进入文档，不想公开的路由可以用它。
- `merge_router_with_base(&router, "/api")` 在每个路径前加上 `/api`，适合 Router 挂载在别处或由代理添加前缀的情况。
- `into_router(path)` 以 JSON 提供文档。`to_json()`、`to_pretty_json()` 以及 `to_yaml()`（需要 `oapi-preset` 中的 `yaml` Feature）直接返回文档内容，可以写入文件交给客户端生成器。
- 文档使用 OpenAPI 3.1。`openapi_version(OpenApiVersion::Version3_2)` 切换到 3.2，要描述 `QUERY` 路由就需要它。

## 提供文档界面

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

| 类型 | JavaScript | 能否发送请求 |
| --- | --- | --- |
| `SwaggerUi` | 内置在程序中 | 能 |
| `Scalar`、`RapiDoc` | 由浏览器从 CDN 加载 | 能 |
| `ReDoc` | 由浏览器从 CDN 加载 | 不能 |

参数是文档的 URL。`SwaggerUi` 还可以接收 `swagger_ui::Config`，其中是 [Swagger UI 的设置](https://swagger.io/docs/open-source-tools/swagger-ui/usage/configuration/)。使用 CDN 的三种会加载库的当前版本。生产环境中请用 `lib_url(url)` 和 `integrity(hash)` 固定版本，或者自行托管该文件。

## 为一组路由设置标签和认证要求

Router 会把它们传给下面的所有 endpoint：

```rust
use salvo::oapi::SecurityRequirement;

let router = Router::with_path("admin")
    .oapi_tag("admin")
    .oapi_security(SecurityRequirement::new("bearer", Vec::<String>::new()))
    .push(Router::with_path("todos").get(list_todos));
```

这里的认证要求与 endpoint 自身的要求是“或”的关系，满足其中一个即可。endpoint 无法去掉它，所以公开的 endpoint 不要放在这样的 Router 下面。

标签和认证要求只是描述 API，不提供任何保护。真正检查请求的中间件仍要另外添加，文档也不会自动识别中间件。

## 描述认证方式

先用一个名称注册认证方案，再在文档、Router 或 endpoint 上按名称引用：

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

| endpoint 上的写法 | 含义 |
| --- | --- |
| 没有 `security` | 使用文档的要求 |
| `security(("bearer" = []))` | 需要 `bearer` |
| `security(("bearer" = []), ("api_key" = []))` | 两者任选其一 |
| `security(("bearer" = [], "api_key" = []))` | 两者都需要 |
| `security()` | 公开，即使文档设置了要求。Router 上设置的要求仍然有效。 |

方括号中的字符串是 OAuth2 scope。`salvo::oapi::security` 中还有支持全部流程的 `OAuth2`，以及 `OpenIdConnect`。

## 在 Swagger UI 中登录

下面的程序带有 OAuth2 密码模式的 token 接口，因此 Swagger UI 的“Authorize”按钮会要求输入用户名和密码，换取 token，并在之后的每个请求中带上它。它需要 `jwt-auth` Feature 和 `jsonwebtoken = "12"`，这部分见 [JWT 认证](/guide/features/jwt-auth)。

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

// 实际项目中应查询用户，并校验保存的密码哈希。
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

用 `JWT_SECRET=$(openssl rand -hex 32) ADMIN_PASSWORD=correct-horse cargo run` 启动，打开 `/swagger-ui`，点击“Authorize”，以 `admin` 登录。client ID 和 secret 可以留空。token 接口不能放在需要 token 的 Router 下面。

:::warning
密码模式只适合在自己的 API 文档中使用自己的登录。面向他人的应用请使用授权码模式 `Flow::AuthorizationCode`。
:::

## 合并多个文档

大型应用可以让每个模块生成一份文档，再合并起来：

```rust
let todos = OpenApi::new("Todos", "1.0.0").merge_router(&todo_routes());
let users = OpenApi::new("Users", "1.0.0").merge_router(&user_routes());
let doc = OpenApi::new("Everything", "1.0.0")
    .merge(todos)
    .nest("/v2", users);
```

`nest` 会在另一份文档的路径前加上前缀。路径和方法相同时，以最后合并的文档为准。标题、版本和 servers 沿用外层文档的设置。名称相同但内容不同的 Schema 会被重命名。

## 用测试发现错误

遇到无法正确描述的路由，`merge_router` 只会记录一条警告日志。`try_merge_router` 则返回这些问题，可以让测试失败：

```rust
#[test]
fn every_route_is_documented_correctly() {
    if let Err(problems) = OpenApi::new("Test", "1.0.0").try_merge_router(&routes()) {
        panic!("{problems:#?}");
    }
}
```

| `RouterIssue` | 原因 |
| --- | --- |
| `MissingParameter` | 路径中有 endpoint 没有描述的参数 |
| `UnknownParameter` | endpoint 的路径参数在路径中不存在，多半是拼写错误 |
| `DuplicateOperation` | 两个 endpoint 的路径和方法相同，保留第一个 |
| `MissingMethod` | endpoint 是用 `goal` 添加的，没有指定方法 |
| `UnsupportedMethod` | OpenAPI 3.1 无法描述这个方法 |

## 相关内容

- [OpenAPI Schema](/guide/features/openapi-schema)
- [用方法编写 Handler](/guide/features/craft)
- [JWT 认证](/guide/features/jwt-auth)
- [示例：oapi-todos](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/oapi-todos)
