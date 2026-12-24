use salvo::oapi::ToSchema;
use serde::Serialize;

#[derive(Serialize, ToSchema)]
pub struct ErrorBody {
    pub code: &'static str,
    pub message: String,
}

pub struct AppError;

impl Writer for AppError {
    async fn write(self, _req: &mut Request, _depot: &mut Depot, _res: &mut Response) {}
}

pub struct QuotaExceeded {
    pub limit: u32,
}

pub fn router() -> Router {
    Router::new()
}
