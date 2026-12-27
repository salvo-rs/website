use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, ToSchema)]
pub struct Article {
    pub title: String,
}

#[endpoint]
pub async fn list_todos() {}

pub fn routes() -> Router {
    Router::with_path("todos").get(list_todos)
}

pub use routes as todo_routes;
pub use routes as user_routes;
