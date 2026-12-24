#[handler]
pub async fn hello() -> &'static str {
    "Hello"
}
#[handler]
pub async fn metrics() -> &'static str {
    "metrics"
}
#[handler]
pub async fn log_request() {}
