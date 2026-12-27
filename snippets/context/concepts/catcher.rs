#[handler]
pub async fn hello() -> &'static str {
    "Hello"
}

#[handler]
pub async fn not_found() {}

pub fn router() -> Router {
    Router::new().get(hello)
}
