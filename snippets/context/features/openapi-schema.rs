use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, ToSchema)]
pub struct Article {
    pub title: String,
}

pub fn routes() -> Router {
    Router::new()
}
