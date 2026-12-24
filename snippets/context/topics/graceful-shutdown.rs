#[handler]
pub async fn hello() -> &'static str {
    "Hello"
}

pub async fn shutdown_signal() {}
