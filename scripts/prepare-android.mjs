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

  // 4. Patch AndroidManifest.xml with permissions, cleartext HTTP (IPTV & local range server), PiP, FileProvider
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
  //    - Orientation toggle bridge (landscape / portrait)
  //    - MediaStore folder/video listing + localhost HTTP Range server (instant seeking!)
  //    - FileProvider APK package installer bridge
  const kotlinDir = path.join(androidMain, 'java', 'dev', 'ankylo', 'player');
  fs.mkdirSync(kotlinDir, { recursive: true });
  const mainActivityPath = path.join(kotlinDir, 'MainActivity.kt');
  const mainActivityKt = `package dev.ankylo.player

import android.Manifest
import android.content.ContentUris
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.FileInputStream
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors

class MainActivity : TauriActivity() {
  private var configuredWebView = false
  private var mediaServer: LocalMediaServer? = null
  private var mediaPort: Int = 0
  private var isForcedLandscape = false

  companion object {
    private const val REQ_MEDIA_PERMS = 4001
  }

  private fun requiredMediaPerms(): Array<String> {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      arrayOf(Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_AUDIO)
    } else {
      arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }
  }

  private fun checkMediaPerm(): Boolean {
    return requiredMediaPerms().any {
      ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
    }
  }

  inner class LocalMediaServer {
    private val server = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
    private val pool = Executors.newCachedThreadPool()
    @Volatile private var running = true
    val port: Int get() = server.localPort

    fun start() {
      pool.execute {
        while (running) {
          try {
            val socket = server.accept()
            pool.execute { handleClient(socket) }
          } catch (_: Exception) {
            if (!running) break
          }
        }
      }
    }

    fun stop() {
      running = false
      try { server.close() } catch (_: Exception) {}
      pool.shutdownNow()
    }

    private fun handleClient(socket: Socket) {
      socket.use { sock ->
        try {
          val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
          val requestLine = reader.readLine() ?: return
          var rangeHeader: String? = null
          while (true) {
            val line = reader.readLine() ?: break
            if (line.isEmpty()) break
            if (line.lowercase().startsWith("range:")) {
              rangeHeader = line.substring(6).trim()
            }
          }

          val parts = requestLine.split(" ")
          if (parts.size < 2) return
          val path = parts[1].substringBefore("?")
          if (!path.startsWith("/video/")) {
            val out = sock.getOutputStream()
            out.write("HTTP/1.1 404 Not Found\\r\\nContent-Length: 0\\r\\n\\r\\n".toByteArray())
            return
          }

          val idStr = path.removePrefix("/video/")
          val mediaId = idStr.toLongOrNull() ?: return
          val contentUri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, mediaId)
          val mime = contentResolver.getType(contentUri) ?: "video/mp4"

          val afd = contentResolver.openAssetFileDescriptor(contentUri, "r") ?: return
          afd.use { descriptor ->
            val fileSize = descriptor.length
            var start = 0L
            var end = if (fileSize > 0) fileSize - 1 else 0L
            var isPartial = false

            if (rangeHeader != null && rangeHeader.startsWith("bytes=") && fileSize > 0) {
              val spec = rangeHeader.removePrefix("bytes=").substringBefore(",")
              val bounds = spec.split("-")
              val s = bounds.getOrNull(0)?.toLongOrNull()
              val e = bounds.getOrNull(1)?.toLongOrNull()
              if (s != null) {
                start = s.coerceIn(0, fileSize - 1)
                end = if (e != null) e.coerceIn(start, fileSize - 1) else fileSize - 1
                isPartial = true
              } else if (e != null) {
                start = (fileSize - e).coerceAtLeast(0)
                end = fileSize - 1
                isPartial = true
              }
            }

            val contentLength = if (fileSize > 0) (end - start + 1) else -1L
            val out = sock.getOutputStream()
            val header = StringBuilder()
            header.append(if (isPartial) "HTTP/1.1 206 Partial Content\\r\\n" else "HTTP/1.1 200 OK\\r\\n")
            header.append("Content-Type: $mime\\r\\n")
            header.append("Accept-Ranges: bytes\\r\\n")
            header.append("Access-Control-Allow-Origin: *\\r\\n")
            header.append("Connection: close\\r\\n")
            if (isPartial && fileSize > 0) {
              header.append("Content-Range: bytes $start-$end/$fileSize\\r\\n")
            }
            if (contentLength >= 0) {
              header.append("Content-Length: $contentLength\\r\\n")
            }
            header.append("\\r\\n")
            out.write(header.toString().toByteArray())
            out.flush()

            FileInputStream(descriptor.fileDescriptor).use { fis ->
              if (start > 0) {
                var remaining = start
                while (remaining > 0) {
                  val skipped = fis.skip(remaining)
                  if (skipped <= 0) break
                  remaining -= skipped
                }
              }
              val buf = ByteArray(64 * 1024)
              var left = if (contentLength >= 0) contentLength else Long.MAX_VALUE
              while (left > 0) {
                val toRead = minOf(buf.size.toLong(), left).toInt()
                val n = fis.read(buf, 0, toRead)
                if (n <= 0) break
                out.write(buf, 0, n)
                if (contentLength >= 0) left -= n.toLong()
              }
              out.flush()
            }
          }
        } catch (_: Exception) {
          // Client disconnected mid-seek — normal for HTML5 video streaming.
        }
      }
    }
  }

  private fun queryVideos(bucketFilter: String?): JSONArray {
    val arr = JSONArray()
    if (!checkMediaPerm()) return arr
    val projection = arrayOf(
      MediaStore.Video.Media._ID,
      MediaStore.Video.Media.DISPLAY_NAME,
      MediaStore.Video.Media.BUCKET_ID,
      MediaStore.Video.Media.BUCKET_DISPLAY_NAME,
      MediaStore.Video.Media.DURATION,
      MediaStore.Video.Media.SIZE,
      MediaStore.Video.Media.WIDTH,
      MediaStore.Video.Media.HEIGHT
    )
    val selection = if (bucketFilter != null) "\${MediaStore.Video.Media.BUCKET_ID} = ?" else null
    val selectionArgs = if (bucketFilter != null) arrayOf(bucketFilter) else null
    val sortOrder = "\${MediaStore.Video.Media.DATE_MODIFIED} DESC"

    contentResolver.query(
      MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
      projection,
      selection,
      selectionArgs,
      sortOrder
    )?.use { cursor ->
      val idCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media._ID)
      val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DISPLAY_NAME)
      val bIdCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.BUCKET_ID)
      val bNameCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.BUCKET_DISPLAY_NAME)
      val durCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.DURATION)
      val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.SIZE)
      val wCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.WIDTH)
      val hCol = cursor.getColumnIndexOrThrow(MediaStore.Video.Media.HEIGHT)

      while (cursor.moveToNext()) {
        val id = cursor.getLong(idCol)
        val obj = JSONObject().apply {
          put("id", id.toString())
          put("title", cursor.getString(nameCol) ?: "Video")
          put("folderId", cursor.getString(bIdCol) ?: "root")
          put("folderName", cursor.getString(bNameCol) ?: "Internal Storage")
          put("durationSec", (cursor.getLong(durCol) / 1000.0))
          put("sizeBytes", cursor.getLong(sizeCol))
          put("width", cursor.getInt(wCol))
          put("height", cursor.getInt(hCol))
          put("url", "http://127.0.0.1:$mediaPort/video/$id")
        }
        arr.put(obj)
      }
    }
    return arr
  }

  inner class AnkyloAndroidBridge {
    @JavascriptInterface
    fun hasMediaPermission(): Boolean = checkMediaPerm()

    @JavascriptInterface
    fun requestMediaPermission() {
      runOnUiThread {
        ActivityCompat.requestPermissions(this@MainActivity, requiredMediaPerms(), REQ_MEDIA_PERMS)
      }
    }

    @JavascriptInterface
    fun listMediaFolders(): String {
      val map = linkedMapOf<String, Pair<String, Int>>()
      val videos = queryVideos(null)
      for (i in 0 until videos.length()) {
        val v = videos.getJSONObject(i)
        val fid = v.optString("folderId", "root")
        val fname = v.optString("folderName", "Internal Storage")
        val cur = map[fid]
        if (cur == null) map[fid] = Pair(fname, 1)
        else map[fid] = Pair(cur.first, cur.second + 1)
      }
      val out = JSONArray()
      map.entries.sortedBy { it.value.first.lowercase() }.forEach { (id, info) ->
        out.put(JSONObject().apply {
          put("id", id)
          put("name", info.first)
          put("count", info.second)
        })
      }
      return out.toString()
    }

    @JavascriptInterface
    fun listFolderVideos(bucketId: String): String {
      return queryVideos(bucketId).toString()
    }

    @JavascriptInterface
    fun listAllVideos(): String {
      return queryVideos(null).toString()
    }

    @JavascriptInterface
    fun toggleOrientation(): String {
      val currentlyLandscape =
        isForcedLandscape || resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
      return if (currentlyLandscape) {
        isForcedLandscape = false
        runOnUiThread {
          requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        }
        "portrait"
      } else {
        isForcedLandscape = true
        runOnUiThread {
          requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
        "landscape"
      }
    }

    @JavascriptInterface
    fun installApk(rawPath: String): String {
      return try {
        val candidate = File(rawPath)
        val apkFile = when {
          candidate.exists() -> candidate
          File(cacheDir, "update/" + candidate.name).exists() -> File(cacheDir, "update/" + candidate.name)
          File(filesDir, "updates/" + candidate.name).exists() -> File(filesDir, "updates/" + candidate.name)
          else -> return "FILE_NOT_FOUND:" + rawPath
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
          val settingsIntent = Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:$packageName")
          ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          runOnUiThread { startActivity(settingsIntent) }
          return "PERMISSION_REQUIRED"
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
        runOnUiThread {
          try {
            startActivity(installIntent)
          } catch (e: Exception) {
            Log.e("Ankylo", "startActivity installIntent failed", e)
          }
        }
        "OK"
      } catch (e: Exception) {
        Log.e("Ankylo", "installApk failed", e)
        "ERROR:" + (e.message ?: e.javaClass.simpleName)
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    mediaServer = LocalMediaServer().also {
      it.start()
      mediaPort = it.port
    }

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

  override fun onRequestPermissionsResult(
    requestCode: Int,
    permissions: Array<out String>,
    grantResults: IntArray
  ) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode == REQ_MEDIA_PERMS) {
      val content = findViewById<ViewGroup>(android.R.id.content)
      findWebView(content)?.evaluateJavascript(
        "window.dispatchEvent(new CustomEvent('ankylo-media-permission'));",
        null
      )
    }
  }

  override fun onDestroy() {
    mediaServer?.stop()
    mediaServer = null
    super.onDestroy()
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
  console.log('wrote custom MainActivity.kt (insets, smart back, orientation, MediaStore, range server, APK installer)');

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
