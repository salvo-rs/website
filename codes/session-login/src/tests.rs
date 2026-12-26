use salvo::http::header::{COOKIE, SET_COOKIE};
use salvo::prelude::*;
use salvo::test::{ResponseExt, TestClient};

fn service() -> Service {
    Service::new(super::router(&[1; 64]))
}

fn session_cookie(res: &Response) -> &str {
    assert_eq!(res.status_code, Some(StatusCode::SEE_OTHER));
    res.headers()[SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
}

#[tokio::test]
async fn name_round_trip_and_removal() {
    let app = service();
    for (name, rendered) in [("Salvo", "Salvo"), ("Tom & Sam", "Tom &amp; Sam")] {
        let saved = TestClient::post("http://localhost/login")
            .form(&[("username", name)])
            .send(&app)
            .await;
        let cookie = session_cookie(&saved);
        let home = TestClient::get("http://localhost/")
            .add_header(COOKIE, cookie, true)
            .send(&app)
            .await
            .take_string()
            .await
            .unwrap();
        assert!(home.contains(&format!("Hello, {rendered}.")), "{home}");
        let removed = TestClient::post("http://localhost/logout")
            .add_header(COOKIE, cookie, true)
            .send(&app)
            .await;
        let home = TestClient::get("http://localhost/")
            .add_header(COOKIE, session_cookie(&removed), true)
            .send(&app)
            .await
            .take_string()
            .await
            .unwrap();
        assert!(home.contains(r#"<label for="username">"#));
        assert!(!home.contains("Hello,"));
    }
}

#[tokio::test]
async fn rejects_empty_or_long_names() {
    let app = service();
    for body in [
        "other=value",
        "username=",
        "username=+++",
        &format!("username={}", "a".repeat(81)),
    ] {
        let response = TestClient::post("http://localhost/login")
            .raw_form(body)
            .send(&app)
            .await;
        assert_eq!(response.status_code, Some(StatusCode::BAD_REQUEST));
    }
}
