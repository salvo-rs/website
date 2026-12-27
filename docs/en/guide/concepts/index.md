---
title: Concepts
description: The building blocks of a Salvo application and the page that explains each one, from routing a request to running the server.
---

# Concepts

A request passes through these parts in order: the **server** accepts the connection, the **router** selects the route, **middleware** and the **handler** run, and the **writer** of the returned value fills the response. If the response is an error without a body, the **catcher** adds an error page.

All of this is part of the `salvo` crate without extra Cargo features, unless a page says otherwise.

## Handle a request

| Page | Read it to |
| --- | --- |
| [Router](/guide/concepts/router) | Map paths, methods and hosts to handlers, and look up path syntax and matching order |
| [Handler](/guide/concepts/handler) | Write a handler and choose its parameters and return type |
| [Middleware](/guide/concepts/middleware) | Run code before and after handlers, or stop a request early |
| [Depot](/guide/concepts/depot) | Pass values from middleware to handlers within one request |

## Read input

| Page | Read it to |
| --- | --- |
| [Extractors](/guide/concepts/extractors) | Receive typed, parsed values as handler parameters. Start here for JSON and forms |
| [Request](/guide/concepts/request) | Read parameters, headers, cookies, bodies and files by hand |

## Produce output

| Page | Read it to |
| --- | --- |
| [Response](/guide/concepts/response) | Set status, headers and cookies, and render JSON, HTML, redirects and streams |
| [Writer and Scribe](/guide/concepts/writer) | Return your own types from handlers |
| [Error pages](/guide/concepts/catcher) | Replace the default error pages, for example with JSON |

## Run the server

| Page | Read it to |
| --- | --- |
| [Server and listeners](/guide/concepts/server) | Bind addresses and Unix sockets, limit connections, and set timeouts |

## Related

- [Tasks](/guide/topics/): error handling, databases, testing, TLS, deployment
- [Features](/guide/features/): built-in middleware and larger building blocks
- [Cheat sheet](/guide/cheatsheet): the most used code on one page
