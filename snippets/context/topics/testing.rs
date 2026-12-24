pub struct User {
    pub name: String,
}

#[handler]
pub async fn hello() -> &'static str {
    "Hello World"
}

#[handler]
pub async fn show_profile(depot: &mut Depot) -> Result<String, StatusError> {
    let user = depot
        .get_typed::<User>()
        .map_err(|_| StatusError::unauthorized())?;
    Ok(user.name.clone())
}

#[handler]
pub async fn login(res: &mut Response) {
    res.add_cookie(salvo::http::cookie::Cookie::new("session", "abc"));
}

#[handler]
pub async fn account(req: &mut Request) -> Result<String, StatusError> {
    let session = req
        .cookie("session")
        .ok_or_else(StatusError::unauthorized)?;
    Ok(format!("session {}", session.value()))
}

#[handler]
pub async fn upload(req: &mut Request) -> Result<String, StatusError> {
    let file = req
        .file("file")
        .await
        .ok_or_else(StatusError::bad_request)?;
    Ok(format!("{} bytes", file.size()))
}

#[handler]
pub async fn countdown(res: &mut Response) {
    let events = futures_util::stream::iter([2, 1].map(|n| {
        Ok::<_, std::convert::Infallible>(SseEvent::default().text(n.to_string()))
    }));
    salvo::sse::stream(res, events);
}
