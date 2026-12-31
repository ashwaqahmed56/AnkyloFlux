import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const root = process.cwd();
const androidMain = path.join(root, 'src-tauri', 'gen', 'android', 'app', 'src', 'main');
const jniDir = path.join(androidMain, 'jniLibs', 'arm64-v8a');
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

// 2. Fetch and extract arm64-v8a libmpv.so (+ native FFmpeg deps) from media-kit/libmpv-android-video-build
if (fs.existsSync(androidMain)) {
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

  // 3. Patch AndroidManifest.xml with required media, network, wake, service, and installer permissions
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
          '<application',
          `    <uses-permission android:name="${perm}" />\n    <application`,
        );
      }
    }
    if (!manifest.includes('android:usesCleartextTraffic=')) {
      manifest = manifest.replace('<application', '<application android:usesCleartextTraffic="true"');
    }
    if (!manifest.includes('android:supportsPictureInPicture=')) {
      manifest = manifest.replace(
        '<activity',
        '<activity android:supportsPictureInPicture="true" android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|locale|layoutDirection|fontScale|screenLayout|density|uiMode"',
      );
    }
    fs.writeFileSync(manifestPath, manifest);
    console.log('patched AndroidManifest.xml');
  }

  // 4. Patch app/build.gradle.kts versionCode / versionName / minSdk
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
