---
title: Templates
description: Render HTML on the server with askama templates and return it with Text::Html, escape user input, use template files and layouts, and handle errors.
---

# Templates

A template engine turns data into a string, and [`Text::Html`](https://docs.rs/salvo/2.0.0-rc.3/salvo/writing/enum.Text.html) sends that string as an HTML page. Salvo has no engine of its own. This page uses [askama](https://askama.rs/en/stable/), which checks templates while compiling.

## Dependencies

```toml
[dependencies]
askama = "0.16"
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing = "0.1"
tracing-subscriber = "0.3"
```

## Example

The fields of the struct are the variables of the template. `source` contains the template itself, and `ext` tells askama that it is HTML:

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

## Template files and layouts

Keep larger templates in the directory `templates` next to `Cargo.toml`. A layout, here `templates/base.html`, defines blocks:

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

A page, here `templates/users.html`, extends the layout and fills the blocks:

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

The struct refers to the file with `path`:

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

The files are compiled into the program, so it does not need the `templates` directory at runtime, and a changed template needs a new build. The syntax is described in the [askama book](https://askama.rs/en/stable/template_syntax.html).

## Escaping

`{{ value }}` replaces `<`, `>`, `&`, `"` and `'` when the extension of the file, or `ext`, is one of `html`, `htm`, `xml`, `svg`, `askama`, `j2`, `jinja`, `jinja2` or `rinja`. In all other templates, such as `txt` and `md`, nothing is escaped.

- Escaping protects text and **quoted** attribute values. It does not make a value safe inside `<script>` or `<style>`, in an attribute without quotes, or as a URL: a link from user input can still be `javascript:...`, so check its scheme first.
- `{{ value|safe }}` turns escaping off. Use it only for HTML that your program created or sanitized.
- To pass data to a script, enable the `serde_json` feature of askama and write `<script>const data = {{ data|json|safe }};</script>`. The `json` filter escapes the characters that could end the script element.

## Errors

Mistakes in the syntax, unknown variables and missing files are compile errors. `render` fails only while a value is written, for example because its `Display` implementation or a filter returned an error. Log the error and answer with 500, as in the example. Nothing has been sent to the client at that point, because `render` creates the complete string first.

To show error pages in the design of your site, render a template in a [Catcher](/guide/concepts/catcher).

## Other engines

Tera, MiniJinja, Handlebars and maud work the same way: create a `String` and return `Text::Html`. Engines that load templates at runtime are created once and shared with [affix_state](/guide/features/affix-state).

## Related

- [Response](/guide/concepts/response)
- [Static files](/guide/features/serve-static): stylesheets, scripts and images
- [CSRF protection](/guide/features/csrf): add the token to a form
- [Example: template-askama](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/template-askama)
