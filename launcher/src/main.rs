#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use flate2::read::DeflateDecoder;
use std::ffi::c_void;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;

const APP_GZ: &[u8] = include_bytes!("../../src-tauri/payload/ankylo.exe.gz");
const MPV_GZ: &[u8] = include_bytes!("../../src-tauri/payload/libmpv-2.dll.gz");
const YTDLP_GZ: &[u8] = include_bytes!("../../src-tauri/payload/yt-dlp.exe.gz");

fn inflate(compressed: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    DeflateDecoder::new(compressed)
        .read_to_end(&mut out)
        .map_err(|e| format!("decompress failed: {e}"))?;
    Ok(out)
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn stamp_value(compressed: &[u8]) -> String {
    format!("{}:{:016x}", compressed.len(), fnv1a_64(compressed))
}

fn unpack(name: &str, compressed: &[u8], dest: &Path) -> Result<(), String> {
    let stamp_path = dest.with_file_name(format!("{name}.stamp"));
    let expected = stamp_value(compressed);

    // Fast path: skip decompressing ~130 MB into RAM when the installed file
    // already matches the embedded payload stamp.
    if dest.exists() {
        if let Ok(saved) = fs::read_to_string(&stamp_path) {
            if saved.trim() == expected {
                return Ok(());
            }
        }
    }

    let data = inflate(compressed)?;

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = dest.with_extension("tmp");
    fs::write(&tmp, &data).map_err(|e| e.to_string())?;
    if let Err(e) = fs::rename(&tmp, dest) {
        if fs::remove_file(dest).is_err() {
            let _ = fs::remove_file(&tmp);
            return Err(format!(
                "Could not update {name} (is Ankylo already running?). Close Ankylo and try again.\n\n{e}"
            ));
        }
        fs::rename(&tmp, dest).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            e.to_string()
        })?;
    }
    let _ = fs::write(&stamp_path, &expected);
    Ok(())
}

fn app_dir() -> PathBuf {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        return PathBuf::from(local).join("Ankylo");
    }
    std::env::temp_dir().join("Ankylo")
}

#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(hwnd: *mut c_void, text: *const u16, caption: *const u16, flags: u32) -> i32;
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn message(title: &str, body: &str) {
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            wide(body).as_ptr(),
            wide(title).as_ptr(),
            0x10,
        );
    }
}

fn main() {
    let dir = app_dir();

    let exe = dir.join("ankylo.exe");
    let dll = dir.join("binaries").join("libmpv-2.dll");
    let ytdlp = dir.join("binaries").join("yt-dlp.exe");

    if let Err(e) = unpack("ankylo.exe", APP_GZ, &exe) {
        message("Ankylo", &e);
        return;
    }
    if let Err(e) = unpack("libmpv-2.dll", MPV_GZ, &dll) {
        message("Ankylo", &e);
        return;
    }
    if let Err(e) = unpack("yt-dlp.exe", YTDLP_GZ, &ytdlp) {
        message("Ankylo", &e);
        return;
    }

    // Spawn the app directly. Going through `cmd /c start` spawns a console
    // window that flashes on every launch.
    let mut child = Command::new(&exe);
    child.current_dir(exe.parent().unwrap_or_else(|| std::path::Path::new(".")));
    if let Ok(self_exe) = std::env::current_exe() {
        child.env("ANKYLO_LAUNCHER_PATH", self_exe);
    }
    // Carry the launcher's own arguments through, otherwise
    // `Ankylo.exe some.mkv` unpacks the player and opens it empty.
    child.args(std::env::args().skip(1));
    if let Err(e) = child.spawn() {
        message("Ankylo", &format!("could not start the player: {e}"));
    }
}