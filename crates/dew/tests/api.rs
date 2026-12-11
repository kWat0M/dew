//! 受け入れ基準の外にある API の振る舞い

mod common;

use common::{Instance, copy_fixtures, free_port, q};

#[test]
fn tree_lists_dirs_first_with_media_kind() {
    let root = copy_fixtures();
    let a = Instance::new();
    a.dew(&[
        "--port",
        &free_port().to_string(),
        "--root",
        root.path().to_str().unwrap(),
    ]);

    let tree: serde_json::Value = serde_json::from_str(
        &a.get(&format!("/api/tree?path={}", q(root.path())))
            .text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(tree["parent"], serde_json::Value::Null, "起点には親がない");
    let names: Vec<_> = tree["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["name"].as_str().unwrap())
        .collect();
    // ディレクトリが先(p2/ と sub/)、続いてファイルが名前順
    let kinds: Vec<_> = tree["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["kind"].as_str().unwrap())
        .collect();
    let first_file = kinds.iter().position(|k| *k == "file").unwrap();
    assert!(
        kinds[..first_file].iter().all(|k| *k == "dir")
            && kinds[first_file..].iter().all(|k| *k == "file")
    );
    assert!(names[..first_file].contains(&"sub"));
    assert!(
        names.contains(&".hidden.png"),
        "隠しファイルの扱いはブラウザ側で決める"
    );
    let mp4 = tree["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["name"] == "h264_aac.mp4")
        .unwrap();
    assert_eq!(mp4["media"], "video");
    assert_eq!(mp4["kind"], "file");
    assert_eq!(mp4["readable"], true);

    let info: serde_json::Value =
        serde_json::from_str(&a.get("/api/info").text().unwrap()).unwrap();
    assert_eq!(
        info["home"],
        root.path().canonicalize().unwrap().to_str().unwrap(),
        "HOME が範囲外なら起点"
    );
}

#[test]
fn media_supports_range() {
    let root = copy_fixtures();
    let a = Instance::new();
    a.dew(&[
        "--port",
        &free_port().to_string(),
        "--root",
        root.path().to_str().unwrap(),
    ]);
    let (name, value) = a.login();

    let res = common::client()
        .get(format!(
            "{}/api/media?path={}",
            a.base(),
            q(&root.path().join("h264_aac.mp4"))
        ))
        .header("cookie", format!("{name}={value}"))
        .header("range", "bytes=10-19")
        .send()
        .unwrap();
    assert_eq!(res.status(), 206);
    assert_eq!(res.headers()["content-type"], "video/mp4");
    let full = std::fs::read(root.path().join("h264_aac.mp4")).unwrap();
    assert_eq!(res.bytes().unwrap().as_ref(), &full[10..20]);
}

/// HTML を描くための原ファイル(21.6): パスを URL の道筋にし、相対パスの CSS も届く。スクリプトは CSP で止める
#[test]
fn raw_serves_files_by_path_without_scripts() {
    let root = tempfile::tempdir().unwrap();
    std::fs::create_dir(root.path().join("site")).unwrap();
    std::fs::write(
        root.path().join("site/index.html"),
        "<link rel=stylesheet href=s.css><h1>Hi</h1>",
    )
    .unwrap();
    std::fs::write(root.path().join("site/s.css"), "h1{color:red}").unwrap();
    let a = Instance::new();
    a.dew(&[
        "--port",
        &free_port().to_string(),
        "--root",
        root.path().to_str().unwrap(),
    ]);
    let dir = root.path().canonicalize().unwrap();
    let base = format!("/api/raw{}/site", dir.to_str().unwrap());
    let page = a.get(&format!("{base}/index.html"));
    assert_eq!(page.status(), 200);
    assert!(
        page.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("text/html")
    );
    assert_eq!(
        page.headers()["content-security-policy"],
        "sandbox allow-same-origin"
    );
    let css = a.get(&format!("{base}/s.css"));
    assert_eq!(css.text().unwrap(), "h1{color:red}");
    assert_eq!(a.get("/api/raw/etc/passwd").status(), 403);
}

/// スクリプトを動かす HTML(試験版。21.6): Cookie なしで、URL の鍵だけで読め、スクリプトを入れて別のオリジンにする
#[test]
fn script_html_is_served_by_key_in_its_own_origin() {
    let root = tempfile::tempdir().unwrap();
    std::fs::write(
        root.path().join("app.html"),
        "<!doctype html><html><head><title>a</title></head><body>x</body></html>",
    )
    .unwrap();
    std::fs::write(root.path().join("app.js"), "console.log(1)").unwrap();
    let a = Instance::new();
    a.dew(&[
        "--port",
        &free_port().to_string(),
        "--root",
        root.path().to_str().unwrap(),
    ]);
    let key: serde_json::Value =
        serde_json::from_str(&a.get("/api/script-key").text().unwrap()).unwrap();
    let key = key["key"].as_str().unwrap().to_owned();
    let dir = root.path().canonicalize().unwrap();
    let url = |k: &str, name: &str| format!("{}/js/{k}{}/{name}", a.base(), dir.to_str().unwrap());
    // Cookie を付けない
    let page = common::client().get(url(&key, "app.html")).send().unwrap();
    assert_eq!(page.status(), 200);
    assert_eq!(
        page.headers()["content-security-policy"],
        "sandbox allow-scripts"
    );
    assert_eq!(page.headers()["referrer-policy"], "no-referrer");
    let html = page.text().unwrap();
    assert!(
        html.starts_with("<!doctype html><html><head><script>"),
        "{html}"
    );
    assert!(html.ends_with("<title>a</title></head><body>x</body></html>"));
    let js = common::client().get(url(&key, "app.js")).send().unwrap();
    assert_eq!(js.headers()["access-control-allow-origin"], "*");
    assert_eq!(js.text().unwrap(), "console.log(1)");
    let wrong = "0".repeat(64);
    assert_eq!(
        common::client()
            .get(url(&wrong, "app.html"))
            .send()
            .unwrap()
            .status(),
        401
    );
    assert_eq!(
        common::client()
            .get(format!("{}/js/{key}/etc/passwd", a.base()))
            .send()
            .unwrap()
            .status(),
        403
    );
    // 鍵の道筋で、ほかの API には入れない
    assert_eq!(
        common::client()
            .get(format!("{}/js/{key}/../api/info", a.base()))
            .send()
            .unwrap()
            .status()
            .as_u16()
            / 100,
        4
    );
}

#[test]
fn probe_thumb_sprite_and_segment_times() {
    let a = Instance::new();
    a.dew(&["--port", &free_port().to_string()]);
    let fx = common::fixtures();

    let probe: serde_json::Value = serde_json::from_str(
        &a.get(&format!("/api/probe?path={}", q(&fx.join("h264_aac.mp4"))))
            .text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(probe["needsTranscode"], false);
    assert_eq!(probe["frameTimes"].as_array().unwrap().len(), 300);
    assert_eq!(probe["segmentCount"], 2);
    assert_eq!(probe["sprite"]["tileWidth"], 160);
    let probe: serde_json::Value = serde_json::from_str(
        &a.get(&format!("/api/probe?path={}", q(&fx.join("xvid_mp3.avi"))))
            .text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(probe["needsTranscode"], true);

    for (api, name) in [
        ("thumb", "image.png"),
        ("thumb", "h264_aac.mp4"),
        ("sprite", "h264_aac.mp4"),
    ] {
        let res = a.get(&format!("/api/{api}?path={}", q(&fx.join(name))));
        assert_eq!(res.status(), 200, "{api} {name}");
        assert_eq!(res.headers()["content-type"], "image/webp");
        assert_eq!(&res.bytes().unwrap()[8..12], b"WEBP");
    }

    // 2番目のセグメントは元の動画の 6 秒の位置からの 4 秒分。時刻は 0 から並ぶ
    // (ブラウザが timestampOffset で 6 秒の位置に置く)
    let res = a.get(&format!(
        "/api/media?path={}&transcode=1&seg=1",
        q(&fx.join("mp4v.mp4"))
    ));
    assert_eq!(res.status(), 200);
    let work = tempfile::TempDir::new().unwrap();
    let seg = work.path().join("seg1.mp4");
    std::fs::write(&seg, res.bytes().unwrap()).unwrap();
    let out = std::process::Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "packet=pts_time",
            "-of",
            "csv=p=0",
        ])
        .arg(&seg)
        .output()
        .unwrap();
    let mut times: Vec<f64> = String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| l.parse().ok())
        .collect();
    times.sort_by(f64::total_cmp);
    for (i, t) in times.iter().take(5).enumerate() {
        assert!((t - i as f64 / 30.0).abs() < 0.002, "{i} 番目 {t}");
    }
    assert_eq!(times.len(), 120, "6〜10 秒の 120 フレーム");
}

#[test]
fn deep_images_are_converted_for_display_and_raw_values_are_kept() {
    let a = Instance::new();
    a.dew(&["--port", &free_port().to_string()]);
    let p2 = common::fixtures().join("p2");

    let probe: serde_json::Value = serde_json::from_str(
        &a.get(&format!("/api/probe?path={}", q(&p2.join("image16.png"))))
            .text()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(probe["bitDepth"], 16);
    assert_eq!(probe["needsTranscode"], true);
    assert_eq!(probe["width"], 640);
    let probe: serde_json::Value = serde_json::from_str(
        &a.get(&format!(
            "/api/probe?path={}",
            q(&common::fixtures().join("image.png"))
        ))
        .text()
        .unwrap(),
    )
    .unwrap();
    assert_eq!(
        (
            probe["bitDepth"].as_u64(),
            probe["needsTranscode"].as_bool()
        ),
        (Some(8), Some(false))
    );

    for name in ["image16.png", "image.tif"] {
        let res = a.get(&format!("/api/image?path={}", q(&p2.join(name))));
        assert_eq!(res.status(), 200, "{name}");
        assert_eq!(&res.bytes().unwrap()[1..4], b"PNG", "{name}");
    }
    let raw = a
        .get(&format!("/api/pixels?path={}", q(&p2.join("image16.png"))))
        .bytes()
        .unwrap();
    assert_eq!(raw.len(), 640 * 360 * 8);
}
