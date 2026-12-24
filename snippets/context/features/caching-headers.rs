#[handler]
pub async fn hello() -> &'static str {
    "Hello World"
}

pub async fn article_updated_at() -> std::time::SystemTime {
    std::time::SystemTime::now()
}
