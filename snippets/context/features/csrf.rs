#[handler]
pub async fn show_form() {}

#[handler]
pub async fn submit_form() {}

#[handler]
pub async fn payment_webhook() {}

#[allow(non_upper_case_globals)]
pub const csrf_key: [u8; 32] = [0; 32];
