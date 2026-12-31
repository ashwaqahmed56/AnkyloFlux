import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = process.cwd();
const androidMain = path.join(root, 'src-tauri', 'gen', 'android', 'app', 'src', 'main');
const jniDir = path.join(androidMain, 'jniLibs', 'arm64-v8a');
const resDir = path.join(androidMain, 'res');
const iconsSrc = path.join(root, 'src-tauri', 'icons', 'android');
const manifestPath = path.join(androidMain, 'AndroidManifest.xml');
const buildGradlePath = path.join(root, 'src-tauri', 'gen', 'android', 'app', 'build.gradle.kts');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const version = pkg.version || '0.1.0';
const versionCode = Number(process.env.ANDROID_VERSION_CODE || process.env.GITHUB_RUN_NUMBER || 1);
const sha = (process.env.GITHUB_SHA || '').slice(0, 7) || 'local';

// 1. Write embedded build_info.json (used for in-app update comparison)
const buildInfo = {
  app: 'Ankylo',
  version,
  versionCode,
  sha,
  arch: 'arm64-v8a',
  builtAt: new Date().toISOString(),
};
fs.writeFileSync(path.join(root, 'src', 'build_info.json'), JSON.stringify(buildInfo, null, 2) + '\n');
console.log(`wrote src/build_info.json (v${version}, code ${versionCode}, ${sha})`);

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return 0;
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
      count++;
    }
  }
  return count;
}

if (fs.existsSync(androidMain)) {
  // 2. Restore Ankylo's real Android launcher icons (overwrite Tauri defaults)
  if (fs.existsSync(iconsSrc)) {
    const copied = copyDirRecursive(iconsSrc, resDir);
    console.log(`copied ${copied} Ankylo icon asset(s) into res/`);
  }

  // 3. Stage arm64-v8a libmpv.so (+ native FFmpeg deps) from media-kit/libmpv-android-video-build
  fs.mkdirSync(jniDir, { recursive: true });
  const libmpvPath = path.join(jniDir, 'libmpv.so');

  if (!fs.existsSync(libmpvPath)) {
    const tmpDir = path.join(root, '.android-deps');
    fs.mkdirSync(tmpDir, { recursive: true });
    const jarPath = path.join(tmpDir, 'default-arm64-v8a.jar');

    if (!fs.existsSync(jarPath)) {
      console.log('Fetching latest arm64-v8a libmpv release metadata...');
      const apiUrl = 'https://api.github.com/repos/media-kit/libmpv-android-video-build/releases/latest';
      const resp = await fetch(apiUrl, {
        headers: {
          'User-Agent': 'Ankylo-Android-Builder',
          ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
        },
      });
      if (!resp.ok) {
        throw new Error(`Failed to query libmpv-android-video-build releases: HTTP ${resp.status}`);
      }
      const release = await resp.json();
      const asset = (release.assets || []).find((a) => a.name === 'default-arm64-v8a.jar');
      if (!asset) {
        throw new Error('Could not find default-arm64-v8a.jar in latest libmpv-android-video-build release');
      }
      console.log(`Downloading ${asset.name} from ${release.tag_name}...`);
      const dl = await fetch(asset.browser_download_url);
      if (!dl.ok) throw new Error(`Download failed: HTTP ${dl.status}`);
      const buf = Buffer.from(await dl.arrayBuffer());
      fs.writeFileSync(jarPath, buf);
    }

    console.log('Extracting arm64-v8a native libraries into jniLibs...');
    execSync(`unzip -o -j "${jarPath}" "lib/arm64-v8a/*.so" -d "${jniDir}"`, { stdio: 'inherit' });
    const libs = fs.readdirSync(jniDir).filter((f) => f.endsWith('.so'));
    console.log(`Staged ${libs.length} native library(s): ${libs.join(', ')}`);
  } else {
    console.log('libmpv.so already staged in jniLibs/arm64-v8a');
  }

  // 4. Patch AndroidManifest.xml with permissions, cleartext HTTP (IPTV), and PiP support
  if (fs.existsSync(manifestPath)) {
    let manifest = fs.readFileSync(manifestPath, 'utf8');
    const perms = [
      'android.permission.INTERNET',
      'android.permission.ACCESS_NETWORK_STATE',
      'android.permission.WAKE_LOCK',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
      'android.permission.REQUEST_INSTALL_PACKAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
      'android.permission.READ_EXTERNAL_STORAGE',
    ];
    for (const perm of perms) {
      if (!manifest.includes(perm)) {
        manifest = manifest.replace(
          /<application\b/,
          `    <uses-permission android:name="${perm}" />\n    <application`,
        );
      }
    }
    if (!manifest.includes('android:usesCleartextTraffic=')) {
      manifest = manifest.replace(/<application\b/, '<application android:usesCleartextTraffic="true"');
    }
    if (!manifest.includes('android:supportsPictureInPicture=')) {
      manifest = manifest.replace(/<activity\b/, '<activity android:supportsPictureInPicture="true"');
    }
    if (!manifest.includes('androidx.core.content.FileProvider')) {
      const providerXml = `
        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
    </application>`;
      manifest = manifest.replace('</application>', providerXml);
    }
    fs.writeFileSync(manifestPath, manifest);
    console.log('patched AndroidManifest.xml');
  }

  // 4b. Write FileProvider paths XML for in-app APK updates
  const xmlDir = path.join(resDir, 'xml');
  fs.mkdirSync(xmlDir, { recursive: true });
  fs.writeFileSync(
    path.join(xmlDir, 'file_paths.xml'),
    `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <cache-path name="apk_cache" path="." />
    <files-path name="apk_files" path="." />
    <external-files-path name="apk_ext_files" path="." />
</paths>
`,
  );
  console.log('wrote res/xml/file_paths.xml');

  // 5. Write custom MainActivity.kt with:
  //    - System bar safe-area insets (never overlaps status bar, cutout, or gesture bar)
  //    - Dark status/navigation bars
  //    - Smart back button (delegates to JS hierarchy before exiting on double-back)
  //    - WebView mixed-content + media autoplay tuning for IPTV streams
  const kotlinDir = path.join(androidMain, 'java', 'dev', 'ankylo', 'player');
  fs.mkdirSync(kotlinDir, { recursive: true });
  const mainActivityPath = path.join(kotlinDir, 'MainActivity.kt');
  const mainActivityKt = `package dev.ankylo.player

import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File

class MainActivity : TauriActivity() {
  private var configuredWebView = false

  inner class AnkyloAndroidBridge {
    @JavascriptInterface
    fun installApk(rawPath: String): Boolean {
      return try {
        val candidate = File(rawPath)
        val apkFile = when {
          candidate.exists() -> candidate
          File(cacheDir, "update/" + candidate.name).exists() -> File(cacheDir, "update/" + candidate.name)
          File(filesDir, "updates/" + candidate.name).exists() -> File(filesDir, "updates/" + candidate.name)
          else -> return false
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
          val settingsIntent = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:$packageName")
          ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          runOnUiThread { startActivity(settingsIntent) }
          return false
        }

        val apkUri = FileProvider.getUriForFile(
          this@MainActivity,
          "$packageName.fileprovider",
          apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(apkUri, "application/vnd.android.package-archive")
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runOnUiThread { startActivity(installIntent) }
        true
      } catch (e: Exception) {
        android.util.Log.e("Ankylo", "installApk failed", e)
        false
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    // Keep system bars dark and prevent content from overlapping status/navigation bars.
    val darkBar = Color.parseColor("#0a0c10")
    window.statusBarColor = darkBar
    window.navigationBarColor = darkBar
    WindowCompat.setDecorFitsSystemWindows(window, true)
    WindowInsetsControllerCompat(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }

    val content = findViewById<ViewGroup>(android.R.id.content)
    content.setBackgroundColor(darkBar)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }

    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val wv = findWebView(content)
        if (wv == null) {
          finish()
          return
        }
        wv.evaluateJavascript("(function(){try{return window.__ankyloHandleBack ? Boolean(window.__ankyloHandleBack()) : false;}catch(e){return false;}})()") { result ->
          runOnUiThread {
            if (result != "true") {
              finish()
            }
          }
        }
      }
    })
  }

  override fun onResume() {
    super.onResume()
    if (!configuredWebView) {
      val content = findViewById<ViewGroup>(android.R.id.content)
      val wv = findWebView(content)
      if (wv != null) {
        configuredWebView = true
        wv.addJavascriptInterface(AnkyloAndroidBridge(), "AnkyloAndroid")
        wv.settings.apply {
          mediaPlaybackRequiresUserGesture = false
          mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
          domStorageEnabled = true
        }
      }
    }
  }

  private fun findWebView(view: View?): WebView? {
    if (view == null) return null
    if (view is WebView) return view
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        val found = findWebView(view.getChildAt(i))
        if (found != null) return found
      }
    }
    return null
  }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivityKt);
  console.log('wrote custom MainActivity.kt (system-bar insets, dark bars, smart back button, IPTV WebView settings)');

  // 6. Patch app/build.gradle.kts versionCode / versionName / minSdk
  if (fs.existsSync(buildGradlePath)) {
    let gradle = fs.readFileSync(buildGradlePath, 'utf8');
    if (gradle.includes('versionCode =')) {
      gradle = gradle.replace(/versionCode\s*=\s*\d+/, `versionCode = ${versionCode}`);
    }
    if (gradle.includes('versionName =')) {
      gradle = gradle.replace(/versionName\s*=\s*"[^"]*"/, `versionName = "${version}"`);
    }
    if (gradle.includes('minSdk =')) {
      gradle = gradle.replace(/minSdk\s*=\s*\d+/, 'minSdk = 24');
    }
    fs.writeFileSync(buildGradlePath, gradle);
    console.log(`patched build.gradle.kts (versionCode=${versionCode}, versionName=${version}, minSdk=24)`);
  }
} else {
  console.log('src-tauri/gen/android not initialized yet (run `npx tauri android init --ci` first).');
}
