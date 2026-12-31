use crate::engine::MpvEngine;
use crate::window::VideoWindow;
use serde::Deserialize;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use walkdir::WalkDir;

static SUB_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Deserialize)]
pub struct EqParams {
    brightness: f64,
    contrast: f64,
    saturation: f64,
    gamma: f64,
    hue: f64,
    sharpness: f64,
}

#[derive(Deserialize)]
pub struct SubStyleParams {
    size: f64,
    color: String,
    position: f64,
    outline: bool,
}

#[tauri::command]
pub fn mpv_open(state: State<'_, Arc<MpvEngine>>, path: String) {
    crate::log::line(&format!("open: {path}"));
    state.open(&path);
}

#[tauri::command]
pub fn mpv_close(state: State<'_, Arc<MpvEngine>>) {
    state.close();
}

#[tauri::command]
pub fn mpv_play(state: State<'_, Arc<MpvEngine>>) {
    state.play();
}

#[tauri::command]
pub fn mpv_pause(state: State<'_, Arc<MpvEngine>>) {
    state.set_property("pause", "yes");
}

#[tauri::command]
pub fn mpv_toggle(state: State<'_, Arc<MpvEngine>>) {
    state.toggle_play();
}

#[tauri::command]
pub fn mpv_set_repeat(state: State<'_, Arc<MpvEngine>>, repeat: bool) {
    state.set_repeat(repeat);
}

#[tauri::command]
pub fn mpv_stop(state: State<'_, Arc<MpvEngine>>) {
    state.command("stop");
}

#[tauri::command]
pub fn mpv_seek(state: State<'_, Arc<MpvEngine>>, delta: f64) {
    state.command(&format!("seek {delta} relative+exact"));
}

#[tauri::command]
pub fn mpv_seek_to(state: State<'_, Arc<MpvEngine>>, t: f64) {
    state.command(&format!("seek {t} absolute+exact"));
}

#[tauri::command]
pub fn mpv_frame_step(state: State<'_, Arc<MpvEngine>>, dir: i32) {
    state.command(if dir > 0 { "frame-step" } else { "frame-back-step" });
}

#[tauri::command]
pub fn mpv_set_speed(state: State<'_, Arc<MpvEngine>>, v: f64) {
    state.set_property("speed", &format!("{v:.3}"));
}

#[tauri::command]
pub fn mpv_set_volume(state: State<'_, Arc<MpvEngine>>, v: f64) {
    // `v` arrives as a 0..1 gain, mpv's `volume` is a percentage.
    let pct = v.clamp(0.0, 1.0) * 100.0;
    crate::log::line(&format!("volume: {v:.4} -> mpv {pct:.2}"));
    state.set_property("volume", &format!("{pct:.2}"));
}

#[tauri::command]
pub fn mpv_set_muted(state: State<'_, Arc<MpvEngine>>, m: bool) {
    state.set_property("mute", if m { "yes" } else { "no" });
}

#[tauri::command]
pub fn mpv_set_balance(state: State<'_, Arc<MpvEngine>>, v: f64) {
    // mpv 0.41 removed `audio-pan`; use FFmpeg's labeled `stereotools` filter.
    let bal = v.clamp(-1.0, 1.0);
    let _ = state.command_args(&["af", "remove", "@ankylo-bal"]);
    if bal.abs() >= 0.01 {
        let filter = format!("@ankylo-bal:lavfi=[stereotools=balance_out={bal:.3}]");
        let _ = state.command_args(&["af", "add", &filter]);
    }
}

#[tauri::command]
pub fn mpv_set_audio_delay(state: State<'_, Arc<MpvEngine>>, ms: f64) {
    state.set_property("audio-delay", &format!("{:.3}", ms / 1000.0));
}

#[tauri::command]
pub fn mpv_set_sub_delay(state: State<'_, Arc<MpvEngine>>, ms: f64) {
    state.set_property("sub-delay", &format!("{:.3}", ms / 1000.0));
}

#[tauri::command]
pub fn mpv_set_sub_style(state: State<'_, Arc<MpvEngine>>, style: SubStyleParams) {
    // UI size is 20..80 (default 46); map around mpv's sub-scale=1.0.
    let scale = (style.size / 46.0).clamp(0.3, 3.0);
    state.set_property("sub-scale", &format!("{scale:.2}"));
    // UI position is distance from bottom (0..60); mpv sub-pos is 0=top..100=bottom.
    let pos = (100.0 - style.position).clamp(0.0, 100.0);
    state.set_property("sub-pos", &format!("{pos:.0}"));
    if style.color.starts_with('#') && (style.color.len() == 7 || style.color.len() == 9) {
        state.set_property("sub-color", &style.color);
    }
    state.set_property("sub-border-size", if style.outline { "2.5" } else { "0" });
    state.set_property("sub-shadow-offset", if style.outline { "1.0" } else { "0" });
}

#[tauri::command]
pub fn mpv_set_eq(state: State<'_, Arc<MpvEngine>>, eq: EqParams) {
    state.set_property("brightness", &format!("{:.2}", eq.brightness.clamp(-100.0, 100.0)));
    state.set_property("contrast", &format!("{:.2}", eq.contrast.clamp(-100.0, 100.0)));
    state.set_property("saturation", &format!("{:.2}", eq.saturation.clamp(-100.0, 100.0)));
    state.set_property("gamma", &format!("{:.2}", eq.gamma.clamp(-100.0, 100.0)));
    state.set_property("hue", &format!("{:.2}", eq.hue.clamp(-100.0, 100.0)));
    // mpv `sharpen` is typically 0..1.5 (0 disables); UI sends 0..100.
    let sharpen = (eq.sharpness.clamp(0.0, 100.0) / 100.0) * 1.5;
    state.set_property("sharpen", &format!("{sharpen:.3}"));
}

#[tauri::command]
pub fn mpv_set_aspect(state: State<'_, Arc<MpvEngine>>, mode: String) {
    crate::log::line(&format!("mpv_set_aspect: mode={mode}"));
    match mode.as_str() {
        "fit" => {
            state.set_property("panscan", "0.0");
            state.set_property("keepaspect", "no");
            state.set_property("video-aspect-override", "no");
            state.set_property("video-aspect-mode", "container");
        }
        "fill" => {
            state.set_property("panscan", "1.0");
            state.set_property("keepaspect", "yes");
            state.set_property("video-aspect-override", "no");
            state.set_property("video-aspect-mode", "container");
        }
        "auto" => {
            state.set_property("panscan", "0.0");
            state.set_property("keepaspect", "yes");
            state.set_property("video-aspect-override", "no");
            state.set_property("video-aspect-mode", "container");
        }
        "16:9" | "4:3" | "1:1" => {
            state.set_property("panscan", "0.0");
            state.set_property("keepaspect", "yes");
            state.set_property("video-aspect-override", &mode);
        }
        "2.35:1" => {
            state.set_property("panscan", "0.0");
            state.set_property("keepaspect", "yes");
            state.set_property("video-aspect-override", "2.35");
        }
        other => {
            state.set_property("panscan", "0.0");
            state.set_property("keepaspect", "yes");
            state.set_property("video-aspect-override", other);
        }
    }
}

#[tauri::command]
pub fn mpv_set_zoom(state: State<'_, Arc<MpvEngine>>, zoom: f64) {
    let z = zoom.clamp(-1.0, 3.0);
    crate::log::line(&format!("mpv_set_zoom: {z:.4}"));
    state.set_property("video-zoom", &format!("{z:.4}"));
}

#[tauri::command]
pub fn mpv_set_pan(state: State<'_, Arc<MpvEngine>>, x: f64, y: f64) {
    let px = x.clamp(-1.0, 1.0);
    let py = y.clamp(-1.0, 1.0);
    state.set_property("video-pan-x", &format!("{px:.4}"));
    state.set_property("video-pan-y", &format!("{py:.4}"));
}

#[tauri::command]
pub fn mpv_reset_zoom(state: State<'_, Arc<MpvEngine>>) {
    crate::log::line("mpv_reset_zoom");
    state.set_property("video-zoom", "0.0");
    state.set_property("video-pan-x", "0.0");
    state.set_property("video-pan-y", "0.0");
    state.set_property("panscan", "0.0");
}

#[tauri::command]
pub fn mpv_set_rotation(state: State<'_, Arc<MpvEngine>>, deg: f64) {
    crate::log::line(&format!("mpv_set_rotation: deg={deg}"));
    let normalized = ((deg.round() as i64) % 360 + 360) % 360;
    state.set_property("video-rotate", &normalized.to_string());
}

#[tauri::command]
pub fn mpv_set_mirrored(state: State<'_, Arc<MpvEngine>>, b: bool) {
    // mpv 0.41 has no `video-flip-y` property; toggle labeled horizontal flip filter.
    crate::log::line(&format!("mpv_set_mirrored: b={b}"));
    let _ = state.command_args(&["vf", "remove", "@ankylo-mirror"]);
    if b {
        let _ = state.command_args(&["vf", "add", "@ankylo-mirror:hflip"]);
    }
}

#[tauri::command]
pub fn mpv_set_deinterlace(state: State<'_, Arc<MpvEngine>>, b: bool) {
    state.set_property("deinterlace", if b { "yes" } else { "no" });
}

#[tauri::command]
pub fn mpv_set_hwdec(state: State<'_, Arc<MpvEngine>>, mode: String) {
    state.set_property("hwdec", &mode);
}

#[tauri::command]
pub fn mpv_set_tonemap(state: State<'_, Arc<MpvEngine>>, mode: String) {
    match mode.as_str() {
        "no" => {
            state.set_property("tone-mapping", "clip");
            state.set_property("target-colorspace-hint", "no");
        }
        "auto" => {
            state.set_property("tone-mapping", "auto");
            state.set_property("target-colorspace-hint", "yes");
        }
        "mobile" => {
            // Backward compat for any persisted settings using the old typo.
            state.set_property("tone-mapping", "mobius");
            state.set_property("target-colorspace-hint", "yes");
        }
        other => {
            state.set_property("tone-mapping", other);
            state.set_property("target-colorspace-hint", "yes");
        }
    }
}

#[tauri::command]
pub fn mpv_cycle_track(state: State<'_, Arc<MpvEngine>>, kind: String) {
    let prop = if kind == "audio" { "aid" } else { "sid" };
    let _ = state.command_args(&["cycle", prop]);
}

#[tauri::command]
pub fn mpv_set_track(state: State<'_, Arc<MpvEngine>>, kind: String, id: i64) {
    let prop = if kind == "audio" { "aid" } else { "sid" };
    if id < 0 {
        state.set_property(prop, "no");
    } else {
        state.set_property(prop, &id.to_string());
    }
}

#[tauri::command]
pub fn mpv_add_sub(state: State<'_, Arc<MpvEngine>>, path: String) {
    let _ = state.command_args(&["sub-add", &path, "select"]);
}

#[tauri::command]
pub fn mpv_load_sub_text(
    app: AppHandle,
    state: State<'_, Arc<MpvEngine>>,
    text: String,
    name: String,
) -> Result<String, String> {
    let ext = PathBuf::from(&name)
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "srt".to_string());
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let seq = SUB_COUNTER.fetch_add(1, Ordering::Relaxed);
    let path = dir.join(format!("ankylo-sub-{}-{seq}.{ext}", std::process::id()));
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    let p = path.to_string_lossy().to_string();
    let _ = state.command_args(&["sub-add", &p, "select"]);
    Ok(p)
}

#[tauri::command]
pub fn mpv_screenshot(app: AppHandle, state: State<'_, Arc<MpvEngine>>) -> Result<String, String> {
    let dir = app
        .path()
        .picture_dir()
        .or_else(|_| app.path().download_dir())
        .unwrap_or_else(|_| PathBuf::from("."));
    let _ = std::fs::create_dir_all(&dir);
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let path = dir.join(format!("ankylo-{stamp}.png"));
    let p = path.to_string_lossy().to_string();
    state.command_args(&["screenshot-to-file", &p, "video"])?;
    Ok(p)
}

#[tauri::command]
pub fn mpv_enter_pip(
    app: AppHandle,
    pip: State<'_, crate::PipWindowState>,
) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Some(window) = app.get_webview_window("main") {
        if let Ok(size) = window.inner_size() {
            if let Ok(mut prev) = pip.prev_size.lock() {
                *prev = Some(size);
            }
        }
        let _ = window.set_always_on_top(true);
        let _ = window.set_min_size(Some(tauri::PhysicalSize::new(320, 200)));
        let _ = window.set_size(tauri::PhysicalSize::new(520, 320));
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = (app, pip);
    Ok(())
}

#[tauri::command]
pub fn mpv_exit_pip(
    app: AppHandle,
    pip: State<'_, crate::PipWindowState>,
) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_always_on_top(false);
        let restore = pip
            .prev_size
            .lock()
            .ok()
            .and_then(|mut g| g.take())
            .unwrap_or(tauri::PhysicalSize::new(1360, 800));
        let _ = window.set_min_size(Some(tauri::PhysicalSize::new(880, 520)));
        let _ = window.set_size(restore);
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = (app, pip);
    Ok(())
}

#[tauri::command]
pub fn diag(msg: String) {
    crate::log::line(&format!("ui: {msg}"));
}

#[tauri::command]
pub fn take_startup_target(state: State<'_, crate::StartupTarget>) -> Option<String> {
    state.path.lock().ok().and_then(|mut g| g.take())
}

#[tauri::command]
pub fn mpv_video_rect(video: State<'_, VideoWindow>, x: f64, y: f64, w: f64, h: f64) {
    let (x, y, w, h) = (
        x.round() as i32,
        y.round() as i32,
        w.round() as i32,
        h.round() as i32,
    );
    crate::log::rect(x, y, w, h);
    video.move_to(x, y, w, h);
}

#[tauri::command]
pub fn mpv_video_hide(video: State<'_, VideoWindow>) {
    video.hide();
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MEDIA_EXTS: &[&str] = &[
    "mp4", "mkv", "avi", "mov", "webm", "flv", "ts", "m2ts", "mts", "m4ts", "mpg", "mpeg", "m2v",
    "vob", "evo", "wmv", "asf", "rm", "rmvb", "3gp", "3g2", "ogv", "ogg", "divx", "xvid", "f4v",
    "mxf", "m4a", "mp3", "flac", "wav", "aac", "opus", "wma", "ape", "wv", "alac", "iso",
];

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn is_media(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| MEDIA_EXTS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

#[tauri::command]
pub async fn mpv_open_dialog(app: AppHandle, mode: String) -> Vec<String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri_plugin_dialog::DialogExt;

        if mode == "folder" {
            let picked = app.dialog().file().blocking_pick_folder().and_then(|p| p.into_path().ok());

            return match picked {
                Some(dir) => WalkDir::new(dir)
                    .max_depth(4)
                    .into_iter()
                    .filter_map(|e| e.ok())
                    .filter(|e| e.file_type().is_file())
                    .filter(|e| is_media(e.path()))
                    .map(|e| e.path().to_string_lossy().to_string())
                    .collect(),
                None => Vec::new(),
            };
        }

        return app
            .dialog()
            .file()
            .add_filter(
                "Media",
                &[
                    "mp4", "mkv", "avi", "mov", "webm", "flv", "ts", "m2ts", "mts", "mpg", "mpeg",
                    "vob", "wmv", "asf", "rm", "rmvb", "3gp", "ogv", "m4a", "mp3", "flac", "opus",
                ],
            )
            .add_filter("All files", &["*"])
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .map(|p| p.to_string_lossy().to_string())
            .collect();
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, mode);
        Vec::new()
    }
}

#[tauri::command]
pub async fn mpv_open_sub_dialog(app: AppHandle) -> Vec<String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri_plugin_dialog::DialogExt;

        return app
            .dialog()
            .file()
            .add_filter("Subtitles", &["srt", "ass", "ssa", "vtt", "sub", "idx", "sup"])
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|p| p.into_path().ok())
            .map(|p| p.to_string_lossy().to_string())
            .collect();
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Vec::new()
    }
}

#[tauri::command]
pub fn download_dir(app: AppHandle) -> String {
    let dir = app
        .path()
        .video_dir()
        .or_else(|_| app.path().download_dir())
        .or_else(|_| app.path().home_dir())
        .unwrap_or_else(|_| PathBuf::from("."));
    dir.to_string_lossy().to_string()
}

#[tauri::command]
pub fn mpv_open_stream(
    state: State<'_, Arc<MpvEngine>>,
    video: String,
    audio: Option<String>,
    user_agent: Option<String>,
    referer: Option<String>,
) {
    crate::log::line(&format!(
        "open_stream: audio={} ua={} referer={}",
        audio.is_some(),
        user_agent.is_some(),
        referer.is_some()
    ));
    state.open_stream(
        &video,
        audio.as_deref(),
        user_agent.as_deref(),
        referer.as_deref(),
    );
}

fn tool_path(name: &str) -> Option<std::path::PathBuf> {
    let exe = if cfg!(windows) { format!("{name}.exe") } else { name.to_string() };
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(dir) = exe_path.parent() {
            for sub in ["binaries", "."] {
                candidates.push(dir.join(sub).join(&exe));
            }
        }
    }
    candidates.push(std::path::PathBuf::from(&exe));
    candidates.into_iter().find(|p| p.exists())
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
fn hidden(cmd: &mut std::process::Command) -> &mut std::process::Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(CREATE_NO_WINDOW)
}

#[cfg(not(windows))]
fn hidden(cmd: &mut std::process::Command) -> &mut std::process::Command {
    cmd
}

#[derive(serde::Serialize)]
pub struct ResolvedStream {
    pub video: String,
    pub audio: Option<String>,
    pub title: String,
    pub user_agent: Option<String>,
    pub referer: Option<String>,
}

#[tauri::command]
pub async fn resolve_stream(url: String) -> Result<ResolvedStream, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("not a network url".to_string());
    }
    let ytdlp = tool_path("yt-dlp").ok_or_else(|| "yt-dlp is not available".to_string())?;

    let out = tokio::task::spawn_blocking(move || {
        let mut cmd = std::process::Command::new(&ytdlp);
        cmd.args([
            "-J",
            "--no-warnings",
            "--no-playlist",
            "--no-check-certificate",
            "-f",
            "bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b",
            &url,
        ]);
        hidden(&mut cmd).output()
    })
    .await
    .map_err(|e| format!("resolver task failed: {e}"))?
    .map_err(|e| format!("could not run yt-dlp: {e}"))?;

    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let first = err
            .lines()
            .find(|l| l.contains("ERROR"))
            .or_else(|| err.lines().find(|l| !l.trim().is_empty()))
            .unwrap_or("resolve failed");
        return Err(first.trim_start_matches("ERROR: ").to_string());
    }

    let data: serde_json::Value =
        serde_json::from_slice(&out.stdout).map_err(|e| format!("bad resolver output: {e}"))?;

    let title = data["title"].as_str().unwrap_or("Stream").to_string();

    let mut video: Option<String> = None;
    let mut audio: Option<String> = None;
    let mut user_agent: Option<String> = None;
    let mut referer: Option<String> = None;

    let read_headers = |val: &serde_json::Value, ua: &mut Option<String>, rf: &mut Option<String>| {
        if let Some(hdrs) = val["http_headers"].as_object() {
            if ua.is_none() {
                *ua = hdrs.get("User-Agent").and_then(|v| v.as_str()).map(|s| s.to_string());
            }
            if rf.is_none() {
                *rf = hdrs.get("Referer").and_then(|v| v.as_str()).map(|s| s.to_string());
            }
        }
    };

    if let Some(list) = data["requested_formats"].as_array() {
        for f in list {
            let u = f["url"].as_str().unwrap_or("").to_string();
            if u.is_empty() {
                continue;
            }
            let has_v = f["vcodec"].as_str().unwrap_or("none") != "none";
            let has_a = f["acodec"].as_str().unwrap_or("none") != "none";
            if has_v && video.is_none() {
                video = Some(u);
                read_headers(f, &mut user_agent, &mut referer);
            } else if has_a && audio.is_none() {
                audio = Some(u);
                read_headers(f, &mut user_agent, &mut referer);
            }
        }
    }

    if video.is_none() {
        let u = data["url"].as_str().unwrap_or("").to_string();
        if !u.is_empty() {
            video = Some(u);
            read_headers(&data, &mut user_agent, &mut referer);
        }
    }

    let video = video.ok_or_else(|| "no playable stream found".to_string())?;
    Ok(ResolvedStream {
        video,
        audio,
        title,
        user_agent,
        referer,
    })
}

#[tauri::command]
pub fn tool_available(name: String) -> bool {
    tool_path(&name).is_some()
}

fn looks_like_direct_media(url: &str) -> bool {
    let base = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    let exts = [
        ".mp4", ".mkv", ".webm", ".avi", ".mov", ".flv", ".ts", ".m3u8", ".m3u", ".mpd", ".mp3",
        ".m4a", ".aac", ".flac", ".opus", ".ogg", ".wav",
    ];
    exts.iter().any(|ext| base.ends_with(ext))
}

#[tauri::command]
pub async fn download_media(
    app: AppHandle,
    state: State<'_, crate::DownloadState>,
    url: String,
) -> Result<String, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("only network streams can be downloaded".to_string());
    }

    let dir = PathBuf::from(download_dir(app.clone()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let cancel = state.cancel.clone();
    cancel.store(false, Ordering::Relaxed);

    if let Some(ytdlp) = tool_path("yt-dlp") {
        let app2 = app.clone();
        let url2 = url.clone();
        let dir2 = dir.clone();
        let cancel2 = cancel.clone();
        let result = tokio::task::spawn_blocking(move || {
            download_with_tool(&app2, &ytdlp, &url2, &dir2, cancel2)
        })
        .await
        .map_err(|e| format!("download task failed: {e}"))?;

        if result.is_ok() || cancel.load(Ordering::Relaxed) || !looks_like_direct_media(&url) {
            return result;
        }
    }

    tokio::task::spawn_blocking(move || crate::download::download(&app, &url, dir, cancel))
        .await
        .map_err(|e| format!("download task failed: {e}"))?
}

fn parse_ytdlp_percent(line: &str) -> Option<f64> {
    let rest = line.strip_prefix("[download]")?.trim_start();
    let pct_str = rest.split('%').next()?.trim();
    pct_str.parse::<f64>().ok().filter(|v| (0.0..=100.0).contains(v))
}

fn download_with_tool(
    app: &AppHandle,
    tool: &std::path::Path,
    url: &str,
    dir: &Path,
    cancel: Arc<AtomicBool>,
) -> Result<String, String> {
    let template = dir.join("%(title).80s [%(id)s].%(ext)s");
    let display_name = file_name_of(url);

    let mut cmd = std::process::Command::new(tool);
    cmd.args([
        "--newline",
        "--no-playlist",
        "--no-warnings",
        "--progress",
        "--print",
        "after_move:filepath",
        "-f",
        "bv*+ba/b",
        "--merge-output-format",
        "mp4",
        "-o",
        &template.to_string_lossy(),
        url,
    ])
    .stdout(std::process::Stdio::piped())
    .stderr(std::process::Stdio::piped());

    let mut child = hidden(&mut cmd).spawn().map_err(|e| e.to_string())?;
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let saved_path = Arc::new(std::sync::Mutex::new(Option::<String>::None));
    let last_err = Arc::new(std::sync::Mutex::new(String::new()));

    // Always drain stdout/stderr concurrently so yt-dlp never deadlocks on full OS pipes.
    let stdout_handle = stdout.map(|out| {
        let app = app.clone();
        let name = display_name.clone();
        let saved_path = saved_path.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(out);
            let mut last_emit = std::time::Instant::now() - std::time::Duration::from_millis(500);
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if let Some(pct) = parse_ytdlp_percent(trimmed) {
                    if last_emit.elapsed() > std::time::Duration::from_millis(200) || pct >= 100.0 {
                        last_emit = std::time::Instant::now();
                        let _ = app.emit(
                            crate::download::DOWNLOAD_EVENT,
                            crate::download::Progress {
                                kind: "download",
                                name: name.clone(),
                                received: 0,
                                total: 0,
                                percent: pct,
                                speed_bps: 0.0,
                                done: false,
                                error: None,
                                path: None,
                            },
                        );
                    }
                } else if !trimmed.is_empty() && !trimmed.starts_with('[') && Path::new(trimmed).exists() {
                    if let Ok(mut g) = saved_path.lock() {
                        *g = Some(trimmed.to_string());
                    }
                }
            }
        })
    });

    let stderr_handle = stderr.map(|err| {
        let last_err = last_err.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(err);
            for line in reader.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    crate::log::line(&format!("yt-dlp: {trimmed}"));
                    if let Ok(mut g) = last_err.lock() {
                        *g = trimmed.to_string();
                    }
                }
            }
        })
    });

    let status = loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            if let Some(h) = stdout_handle {
                let _ = h.join();
            }
            if let Some(h) = stderr_handle {
                let _ = h.join();
            }
            return Err("cancelled".to_string());
        }
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(120)),
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e.to_string());
            }
        }
    };

    if let Some(h) = stdout_handle {
        let _ = h.join();
    }
    if let Some(h) = stderr_handle {
        let _ = h.join();
    }

    if !status.success() {
        let msg = last_err
            .lock()
            .ok()
            .map(|g| g.trim_start_matches("ERROR: ").to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "downloader failed".to_string());
        return Err(msg);
    }

    let path = saved_path
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .ok_or_else(|| "no output file produced".to_string())?;

    let _ = app.emit(
        crate::download::DOWNLOAD_EVENT,
        crate::download::Progress {
            kind: "download",
            name: display_name,
            received: 0,
            total: 0,
            percent: 100.0,
            speed_bps: 0.0,
            done: true,
            error: None,
            path: Some(path.clone()),
        },
    );
    Ok(path)
}

fn file_name_of(url: &str) -> String {
    url.split('?')
        .next()
        .unwrap_or(url)
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or("download")
        .to_string()
}

#[tauri::command]
pub fn download_cancel(state: State<'_, crate::DownloadState>) {
    state.cancel.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("only http/https URLs can be opened".to_string());
    }
    #[cfg(windows)]
    {
        hidden(&mut std::process::Command::new("cmd"))
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(target_os = "android")]
    {
        let _ = url;
        Err("use Android browser intent via webview".to_string())
    }
    #[cfg(all(not(windows), not(target_os = "android")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}
