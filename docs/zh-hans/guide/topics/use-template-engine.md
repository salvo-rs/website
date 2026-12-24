---
title: 模板
description: 用 askama 模板在服务器端渲染 HTML，通过 Text::Html 返回，并了解转义、模板文件、布局和错误处理。
---

# 模板

模板引擎把数据转换为字符串，[`Text::Html`](https://docs.rs/salvo/2.0.0-rc.3/salvo/writing/enum.Text.html) 再把这个字符串作为 HTML 页面发送。Salvo 没有自带模板引擎。本页使用 [askama](https://askama.rs/en/stable/)，它会在编译时检查模板。

## 依赖

```toml
[dependencies]
askama = "0.16"
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = "0.3"
```

## 示例

结构体的字段就是模板中的变量。`source` 是模板内容，`ext` 告诉 askama 这是 HTML：

```rust
use askama::Template;
use salvo::prelude::*;

#[derive(Template)]
#[template(
    ext = "html",
    source = r#"<!doctype html>
<title>Hello</title>
<h1>Hello {{ name }}</h1>
{% if visits > 1 %}<p>This is visit {{ visits }}.</p>{% endif %}
"#
)]
struct HelloPage<'a> {
    name: &'a str,
    visits: u32,
}

fn render(page: &impl Template) -> Result<Text<String>, StatusError> {
    page.render().map(Text::Html).map_err(|error| {
        tracing::error!(%error, "rendering failed");
        StatusError::internal_server_error()
    })
}

#[handler]
async fn hello(req: &mut Request) -> Result<Text<String>, StatusError> {
    let page = HelloPage {
        name: req.query("name").unwrap_or("World"),
        visits: req.query("visits").unwrap_or(1),
    };
    render(&page)
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().init();

    let router = Router::new().get(hello);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -G --data-urlencode 'name=<b>Ada</b>' -d visits=2 http://127.0.0.1:8698
# <!doctype html>
# <title>Hello</title>
# <h1>Hello &#60;b&#62;Ada&#60;/b&#62;</h1>
# <p>This is visit 2.</p>
```

## 模板文件与布局

较大的模板应放在 `Cargo.toml` 旁边的 `templates` 目录中。布局（这里是 `templates/base.html`）定义若干个块：

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>{% block title %}{% endblock %} - Example</title>
  </head>
  <body>
    <main>{% block content %}{% endblock %}</main>
  </body>
</html>
```

页面（这里是 `templates/users.html`）继承布局并填充这些块：

```html
{% extends "base.html" %}

{% block title %}Users{% endblock %}

{% block content %}
<ul>
  {% for user in users %}
  <li><a href="/users/{{ user.id }}">{{ user.name }}</a></li>
  {% else %}
  <li>No users yet</li>
  {% endfor %}
</ul>
{% endblock %}
```

结构体用 `path` 引用模板文件：

```rust
use askama::Template;
use salvo::prelude::*;

struct User {
    id: u64,
    name: String,
}

#[derive(Template)]
#[template(path = "users.html")]
struct UsersPage {
    users: Vec<User>,
}

#[handler]
async fn list_users() -> Result<Text<String>, StatusError> {
    let page = UsersPage {
        users: vec![User {
            id: 1,
            name: "Ada".to_owned(),
        }],
    };
    let html = page
        .render()
        .map_err(|_| StatusError::internal_server_error())?;
    Ok(Text::Html(html))
}
```

模板文件会编译进程序，所以运行时不需要 `templates` 目录，修改模板之后则需要重新构建。语法见 [askama 手册](https://askama.rs/en/stable/template_syntax.html)。

## 转义

如果文件扩展名或 `ext` 是 `html`、`htm`、`xml`、`svg`、`askama`、`j2`、`jinja`、`jinja2`、`rinja` 之一，`{{ value }}` 会转义 `<`、`>`、`&`、`"` 和 `'`。其他模板（例如 `txt` 和 `md`）不做任何转义。

- 转义能保护文本和**带引号**的属性值，但不能保证值在 `<script>` 或 `<style>` 内部、不带引号的属性中或作为 URL 时是安全的：用户输入的链接仍然可能是 `javascript:...`，所以要先检查它的协议。
- `{{ value|safe }}` 会关闭转义。只应用于由程序自己生成或已经清理过的 HTML。
- 要把数据传给脚本，启用 askama 的 `serde_json` Feature，并写成 `<script>const data = {{ data|json|safe }};</script>`。`json` 过滤器会转义可能结束 script 元素的字符。

## 错误

语法错误、未知变量和缺少文件都是编译错误。`render` 只会在写入某个值时失败，例如它的 `Display` 实现或某个过滤器返回了错误。请像示例那样记录错误并返回 500。此时还没有向客户端发送任何内容，因为 `render` 会先生成完整的字符串。

要让错误页面与网站的设计一致，可以在 [Catcher](/guide/concepts/catcher) 中渲染模板。

## 其他引擎

Tera、MiniJinja、Handlebars 和 maud 的用法相同：生成一个 `String`，然后返回 `Text::Html`。在运行时加载模板的引擎只需创建一次，并通过 [affix_state](/guide/features/affix-state) 共享。

## 相关内容

- [响应](/guide/concepts/response)
- [静态文件](/guide/features/serve-static)：样式表、脚本和图片
- [CSRF 防护](/guide/features/csrf)：在表单中加入 token
- [示例：template-askama](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/template-askama)
