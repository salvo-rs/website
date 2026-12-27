pub use std::time::Duration;

#[handler]
pub async fn pay() {}

#[handler]
pub async fn list_articles() {}

#[handler]
pub async fn export() {}

pub fn report_chunks()
-> impl futures_util::Stream<Item = Result<&'static str, std::io::Error>> + Send + 'static {
    futures_util::stream::iter([Ok("chunk")])
}
