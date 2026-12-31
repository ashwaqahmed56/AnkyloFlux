use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const UPDATE_EVENT: &str = "update-progress";

const REPO: &str = "ashwaqahmed56/AnkyloFlux";
const BUILD_INFO_JSON: &str = include_str!("../../src/build_info.json");

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EmbeddedBuildInfo {
    version: String,
    version_code: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteManifest {
    version: String,
    #[serde(default)]
    version_code: u64,
    #[serde(default)]
    sha256: String,
    #[serde(default)]
    apk_url: String,
    #[serde(default)]
    exe_url: String,
    #[serde(default)]
    notes: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub available: bool,
    pub platform: &'static str,
    pub current_version: String,
    pub current_version_code: u64,
    pub latest_version: String,
    pub latest_version_code: u64,
    pub download_url: String,
    pub asset_name: String,
    pub sha256: String,
    pub notes: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    pub phase: &'static str,
    pub received: u64,
    pub total: u64,
    pub percent: f64,
    pub path: Option<String>,
    pub error: Option<String>,
    pub done: bool,
}

fn current_platform() -> &'static str {
    if cfg!(target_os = "android") {
        "android"
    } else if cfg!(windows) {
        "windows"
    } else {
        "desktop"
    }
}

fn embedded_info() -> (String, u64) {
    serde_json::from_str::<EmbeddedBuildInfo>(BUILD_INFO_JSON)
        .map(|b| (b.version, b.version_code))
        .unwrap_or_else(|_| (env!("CARGO_PKG_VERSION").to_string(), 1))
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches('v').split('-').next().unwrap_or("0.0.0");
    let mut parts = clean.split('.').map(|p| p.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn is_newer(cur_ver: &str, cur_code: u64, rem_ver: &str, rem_code: u64) -> bool {
    if rem_code > 0 && cur_code > 0 && rem_code != cur_code {
        return rem_code > cur_code;
    }
    parse_semver(rem_ver) > parse_semver(cur_ver)
}

fn manifest_url() -> String {
    if cfg!(target_os = "android") {
        format!("https://github.com/{REPO}/releases/download/android-latest/apk-version.json")
    } else {
        format!("https://github.com/{REPO}/releases/download/desktop-latest/desktop-version.json")
    }
}

fn update_dir(app: &AppHandle) -> PathBuf {
    #[cfg(windows)]
    {
        let _ = app;
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(local).join("Ankylo").join("update");
        }
    }
    #[cfg(target_os = "android")]
    {
        if let Ok(cache) = app.path().app_cache_dir() {
            return cache.join("update");
        }
    }
    #[cfg(all(not(windows), not(target_os = "android")))]
    let _ = app;
    std::env::temp_dir().join("Ankylo").join("update")
}

#[tauri::command]
pub async fn check_for_update() -> Result<UpdateInfo, String> {
    let (cur_ver, cur_code) = embedded_info();
    let url = manifest_url();
    let platform = current_platform();

    let manifest = tokio::task::spawn_blocking(move || -> Result<RemoteManifest, String> {
        let resp = ureq::get(&url)
            .set("User-Agent", "Ankylo-Updater/0.1")
            .timeout(Duration::from_secs(12))
            .call()
            .map_err(|e| format!("could not reach update server: {e}"))?;
        let text = resp.into_string().map_err(|e| e.to_string())?;
        serde_json::from_str::<RemoteManifest>(&text)
            .map_err(|e| format!("invalid update manifest: {e}"))
    })
    .await
    .map_err(|e| e.to_string())??;

    let download_url = if cfg!(target_os = "android") {
        if !manifest.apk_url.is_empty() {
            manifest.apk_url
        } else {
            format!("https://github.com/{REPO}/releases/download/android-latest/Ankylo-Android-arm64.apk")
        }
    } else if !manifest.exe_url.is_empty() {
        manifest.exe_url
    } else {
        format!("https://github.com/{REPO}/releases/download/desktop-latest/Ankylo.exe")
    };

    let asset_name = if cfg!(target_os = "android") {
        "Ankylo-Android-arm64.apk".to_string()
    } else {
        "Ankylo.exe".to_string()
    };

    let available = is_newer(&cur_ver, cur_code, &manifest.version, manifest.version_code);

    Ok(UpdateInfo {
        available,
        platform,
        current_version: cur_ver,
        current_version_code: cur_code,
        latest_version: manifest.version,
        latest_version_code: manifest.version_code,
        download_url,
        asset_name,
        sha256: manifest.sha256.trim().to_ascii_lowercase(),
        notes: manifest.notes,
    })
}

#[tauri::command]
pub async fn install_update(
    app: AppHandle,
    url: String,
    asset_name: String,
    sha256: String,
) -> Result<String, String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("invalid update URL".to_string());
    }

    let app2 = app.clone();
    let expected_sha = sha256.trim().to_ascii_lowercase();
    let dest_path = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
        let dir = update_dir(&app2);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let safe_name: String = asset_name
            .chars()
            .filter(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_'))
            .collect();
        let file_name = if safe_name.is_empty() {
            "ankylo-update.bin".to_string()
        } else {
            safe_name
        };
        let out_path = dir.join(file_name);

        let _ = app2.emit(
            UPDATE_EVENT,
            UpdateProgress {
                phase: "downloading",
                received: 0,
                total: 0,
                percent: 0.0,
                path: None,
                error: None,
                done: false,
            },
        );

        let resp = ureq::get(&url)
            .set("User-Agent", "Ankylo-Updater/0.1")
            .timeout(Duration::from_secs(180))
            .call()
            .map_err(|e| format!("download failed: {e}"))?;

        let total = resp
            .header("content-length")
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);

        let mut reader = resp.into_reader();
        let mut file = File::create(&out_path).map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 64 * 1024];
        let mut received: u64 = 0;
        let mut last_emit = Instant::now();

        loop {
            let n = reader.read(&mut buf).map_err(|e| {
                let _ = fs::remove_file(&out_path);
                e.to_string()
            })?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n]).map_err(|e| {
                let _ = fs::remove_file(&out_path);
                e.to_string()
            })?;
            hasher.update(&buf[..n]);
            received += n as u64;

            if last_emit.elapsed() > Duration::from_millis(120) {
                last_emit = Instant::now();
                let pct = if total > 0 {
                    (received as f64 / total as f64 * 100.0).min(100.0)
                } else {
                    0.0
                };
                let _ = app2.emit(
                    UPDATE_EVENT,
                    UpdateProgress {
                        phase: "downloading",
                        received,
                        total,
                        percent: pct,
                        path: None,
                        error: None,
                        done: false,
                    },
                );
            }
        }
        file.flush().map_err(|e| e.to_string())?;
        drop(file);

        let actual_sha = hasher.finalize_hex();
        if !expected_sha.is_empty() && actual_sha != expected_sha {
            let _ = fs::remove_file(&out_path);
            return Err(format!(
                "SHA-256 verification failed (expected {expected_sha}, got {actual_sha})"
            ));
        }

        let _ = app2.emit(
            UPDATE_EVENT,
            UpdateProgress {
                phase: "installing",
                received,
                total: total.max(received),
                percent: 100.0,
                path: Some(out_path.to_string_lossy().to_string()),
                error: None,
                done: true,
            },
        );

        Ok(out_path)
    })
    .await
    .map_err(|e| e.to_string())??;

    let path_str = dest_path.to_string_lossy().to_string();

    #[cfg(windows)]
    {
        apply_windows_update(&dest_path)?;
        let app_exit = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            app_exit.exit(0);
        });
    }

    Ok(path_str)
}

#[cfg(windows)]
fn apply_windows_update(new_exe: &PathBuf) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let current_inner = std::env::current_exe().map_err(|e| e.to_string())?;
    let inner_dir = current_inner
        .parent()
        .ok_or_else(|| "cannot resolve install directory".to_string())?;
    // When started via the single-file Ankylo.exe launcher, replace that outer
    // launcher and clear payload stamps so it unpacks the updated binaries.
    let target_exe = std::env::var("ANKYLO_LAUNCHER_PATH")
        .ok()
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .unwrap_or_else(|| current_inner.clone());

    let stamp_app = inner_dir.join("ankylo.exe.stamp");
    let stamp_mpv = inner_dir.join("binaries").join("libmpv-2.dll.stamp");
    let stamp_ytdlp = inner_dir.join("binaries").join("yt-dlp.exe.stamp");
    let script = new_exe.with_extension("cmd");
    let pid = std::process::id();

    let bat = format!(
        "@echo off\r\n\
        :wait\r\n\
        tasklist /FI \"PID eq {pid}\" 2>NUL | find /I \"{pid}\" >NUL\r\n\
        if \"%ERRORLEVEL%\"==\"0\" (\r\n\
          timeout /t 1 /nobreak >NUL\r\n\
          goto wait\r\n\
        )\r\n\
        if exist \"{stamp_app}\" del /f /q \"{stamp_app}\" >NUL 2>&1\r\n\
        if exist \"{stamp_mpv}\" del /f /q \"{stamp_mpv}\" >NUL 2>&1\r\n\
        if exist \"{stamp_ytdlp}\" del /f /q \"{stamp_ytdlp}\" >NUL 2>&1\r\n\
        copy /y \"{new_exe}\" \"{target_exe}\" >NUL\r\n\
        start \"\" \"{target_exe}\"\r\n\
        del /f /q \"{new_exe}\" >NUL 2>&1\r\n\
        del /f /q \"%~f0\" >NUL 2>&1\r\n",
        pid = pid,
        stamp_app = stamp_app.to_string_lossy(),
        stamp_mpv = stamp_mpv.to_string_lossy(),
        stamp_ytdlp = stamp_ytdlp.to_string_lossy(),
        new_exe = new_exe.to_string_lossy(),
        target_exe = target_exe.to_string_lossy(),
    );

    fs::write(&script, bat).map_err(|e| e.to_string())?;
    std::process::Command::new("cmd")
        .args(["/C", &script.to_string_lossy()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("could not launch updater script: {e}"))?;
    Ok(())
}

// Compact pure-Rust SHA-256 (FIPS 180-4) — zero extra crate dependencies,
// compiles cleanly offline on both Windows and Android NDK.
struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_len: u64,
}

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

impl Sha256 {
    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_len: 0,
        }
    }

    fn compress(&mut self, block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = self.state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        self.state[0] = self.state[0].wrapping_add(a);
        self.state[1] = self.state[1].wrapping_add(b);
        self.state[2] = self.state[2].wrapping_add(c);
        self.state[3] = self.state[3].wrapping_add(d);
        self.state[4] = self.state[4].wrapping_add(e);
        self.state[5] = self.state[5].wrapping_add(f);
        self.state[6] = self.state[6].wrapping_add(g);
        self.state[7] = self.state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_len = self.total_len.wrapping_add(data.len() as u64);
        while !data.is_empty() {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                self.compress(&block);
                self.buf_len = 0;
            }
        }
    }

    fn finalize_hex(mut self) -> String {
        let bit_len = self.total_len.wrapping_mul(8);
        self.update(&[0x80]);
        if self.buf_len > 56 {
            let pad = [0u8; 64];
            let rem = 64 - self.buf_len;
            self.update(&pad[..rem]);
        }
        let pad = [0u8; 56];
        let rem = 56 - self.buf_len;
        if rem > 0 {
            self.update(&pad[..rem]);
        }
        let block_len = bit_len.to_be_bytes();
        self.buf[56..64].copy_from_slice(&block_len);
        let block = self.buf;
        self.compress(&block);

        let mut out = String::with_capacity(64);
        for word in self.state {
            out.push_str(&format!("{word:08x}"));
        }
        out
    }
}
