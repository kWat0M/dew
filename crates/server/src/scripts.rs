//! スクリプトを動かして HTML を描く(試験版。21.6、ADR 0045)。dew の API に触れさせないよう、ブラウザでは dew と別の
//! オリジン(sandbox の allow-same-origin なし)で描く。別のオリジンには dew の Cookie が届かないので、URL の道筋に
//! 専用の鍵を入れて確かめる(`GET /js/<鍵>/<パス>`)。HTML には、使えない保存(localStorage など)とスクリプトの
//! エラーを dew に知らせ、dew からのスクロール・倍率を受け、Esc で dew に戻る小さなスクリプトを先頭に入れる

use std::sync::Arc;

use axum::extract::{Path, Request, State};
use axum::http::{HeaderValue, header};
use axum::response::{IntoResponse, Response};
use dew_protocol::ScriptKey;

use crate::App;
use crate::files::{self, ApiError};

/// HTML の先頭に入れるスクリプト
const SHIM: &str = r#"<script>(() => {
  const tell = (m) => { try { parent.postMessage(Object.assign({ dew: 'html-js' }, m), '*'); } catch (e) {} };
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) {
    try { void window[name]; } catch (e) {
      try {
        Object.defineProperty(window, name, { configurable: true, get() { tell({ kind: 'storage', name }); throw new DOMException(name + ' is not available in dew', 'SecurityError'); } });
      } catch (e2) {}
    }
  }
  // 使えない保存は、上で知らせたのでエラーとしては知らせない
  const error = (message) => { if (!/ is not available in dew/.test(message)) tell({ kind: 'error', message }); };
  addEventListener('error', (e) => error(String(e.message || e.type)));
  addEventListener('unhandledrejection', (e) => error(String(e.reason)));
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || (e.ctrlKey && e.key === '[')) tell({ kind: 'leave' });
  }, true);
  addEventListener('click', (e) => {
    const a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const url = new URL(a.getAttribute('href'), location.href);
    if (url.origin === location.origin) return;
    e.preventDefault();
    tell({ kind: 'external', href: url.href });
  }, true);
  addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== parent || !m || m.dew !== 'html-js-cmd') return;
    const s = document.scrollingElement || document.documentElement;
    if (typeof m.by === 'number') s.scrollTop += m.by * innerHeight;
    if (typeof m.lines === 'number') s.scrollTop += m.lines;
    if (m.to === 'top') s.scrollTop = 0;
    if (m.to === 'bottom') s.scrollTop = s.scrollHeight;
    if (typeof m.zoom === 'number') document.documentElement.style.zoom = String(m.zoom);
  });
})();</script>"#;

/// HTML の先頭(`<head>` の直後。なければ `<!doctype>` の後ろ、それもなければ先頭)にスクリプトを入れる
fn inject(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let at = lower
        .find("<head")
        .and_then(|i| lower[i..].find('>').map(|j| i + j + 1))
        .or_else(|| {
            lower
                .trim_start()
                .starts_with("<!doctype")
                .then(|| lower.find('>').map(|j| j + 1))
                .flatten()
        })
        .unwrap_or(0);
    format!("{}{SHIM}{}", &html[..at], &html[at..])
}

/// `GET /api/script-key`: スクリプトを動かして HTML を描くための鍵
pub(crate) async fn key(State(app): State<Arc<App>>) -> axum::Json<ScriptKey> {
    axum::Json(ScriptKey {
        key: app.script_key(),
    })
}

/// `GET /js/<鍵>/<パス>`: 鍵が合えば、閲覧範囲の中のファイルを返す(HTML にはスクリプトを入れる)
pub(crate) async fn file(
    State(app): State<Arc<App>>,
    Path((key, path)): Path<(String, String)>,
    req: Request,
) -> Result<Response, ApiError> {
    if !crate::auth::eq(&key, &app.script_key()) {
        return Err(ApiError::Forbidden("鍵が違います".into()));
    }
    let path = format!("/{path}");
    let is_html = std::path::Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
    let mut res = if is_html {
        let file = files::resolve(&app.root, &path)?;
        let bytes = std::fs::read(&file)
            .map_err(|e| ApiError::NotFound(format!("読めません: {path}: {e}")))?;
        let html = inject(&String::from_utf8_lossy(&bytes));
        (
            [(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            )],
            html,
        )
            .into_response()
    } else {
        files::media(&app, &path, req).await?
    };
    let h = res.headers_mut();
    // 直接開かれても dew と別のオリジンにする。鍵の入った URL を外へ送らない。モジュールや fetch で読めるようにする
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("sandbox allow-scripts"),
    );
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    h.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inject_goes_after_head_or_doctype() {
        assert!(
            inject("<!doctype html><html><HEAD><title>a</title>")
                .starts_with("<!doctype html><html><HEAD><script>")
        );
        assert!(inject("<!DOCTYPE html>\n<p>x</p>").starts_with("<!DOCTYPE html><script>"));
        assert!(inject("<p>x</p>").starts_with("<script>"));
        assert!(inject("<p>x</p>").ends_with("</script><p>x</p>"));
    }
}
