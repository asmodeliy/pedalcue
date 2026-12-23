package app.pedalcue;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

@SuppressWarnings("deprecation")
final class DeckUpdater {
    private static final String REPOSITORY = "asmodeliy/pedalcue";
    private static final String API = "https://api.github.com/repos/" + REPOSITORY + "/releases";
    private static final String RELEASE_PAGE = "https://github.com/" + REPOSITORY + "/releases/latest";
    private static final String PUBLIC_DOWNLOAD = "https://github.com/" + REPOSITORY + "/releases/download/";
    private static final String CREDENTIAL = "github-release-reader";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final int MAX_APK = 32 * 1024 * 1024;

    private final Activity activity;
    private final DeviceSecrets secrets;
    private final Consumer<JSONObject> report;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private boolean awaitingPermission;
    private boolean busy;

    DeckUpdater(Activity activity, Consumer<JSONObject> report) {
        this.activity = activity;
        this.secrets = new DeviceSecrets(activity);
        this.report = report;
    }

    boolean hasGitHubToken() {
        return !secrets.get(CREDENTIAL).isEmpty();
    }

    void openReleasePage() {
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(RELEASE_PAGE)));
            } catch (RuntimeException error) {
                status("error", "GitHub 릴리스 페이지를 열 수 없습니다.");
            }
        });
    }

    void saveGitHubToken(String input) {
        String token = input.trim();
        if (!token.matches("github_pat_[A-Za-z0-9_]{20,250}")) {
            status("error", "지정된 저장소에 읽기 권한이 있는 GitHub Fine-grained 토큰을 입력하세요.");
            return;
        }
        worker.execute(() -> {
            try {
                latestRelease(token);
                secrets.put(CREDENTIAL, token);
                status("github_connected", "GitHub 앱 내 업데이트가 연결되었습니다.");
                check(true);
            } catch (Exception error) {
                status("error", "GitHub 토큰의 저장소와 Contents 읽기 권한을 확인하세요.");
            }
        });
    }

    void clearGitHubToken() {
        worker.execute(() -> {
            secrets.remove(CREDENTIAL);
            status("github_disconnected", "GitHub 토큰을 지웠습니다. 공개 릴리스는 계속 받을 수 있습니다.");
        });
    }

    void check(boolean showResult) {
        activity.runOnUiThread(() -> start(false, showResult));
    }

    void install() {
        activity.runOnUiThread(() -> {
            if (busy) return;
            if (!activity.getPackageManager().canRequestPackageInstalls()) {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.fromParts("package", activity.getPackageName(), null));
                awaitingPermission = true;
                status("permission", "Android에서 PedalCue의 앱 설치를 허용하면 업데이트를 계속합니다.");
                activity.startActivity(settings);
                return;
            }
            start(true, true);
        });
    }

    void resumed() {
        if (awaitingPermission) {
            awaitingPermission = false;
            if (activity.getPackageManager().canRequestPackageInstalls()) start(true, true);
        }
    }

    void close() {
        worker.shutdownNow();
    }

    private void start(boolean download, boolean showResult) {
        if (busy || activity.isDestroyed()) return;
        busy = true;
        if (showResult) status("checking", download ? "업데이트 받는 중…" : "업데이트 확인 중…");
        worker.execute(() -> {
            try {
                PackageManager pm = activity.getPackageManager();
                PackageInfo installed = pm.getPackageInfo(activity.getPackageName(), signingFlag());
                String token = null;
                JSONObject current;
                try {
                    current = latestRelease(null);
                } catch (Exception publicError) {
                    token = secrets.get(CREDENTIAL);
                    if (token.isEmpty()) throw publicError;
                    current = latestRelease(token);
                }
                JSONArray assets = current.getJSONArray("assets");
                JSONObject manifest = releaseAsset(assets, "PedalCue.release.json");
                JSONObject apkAsset = releaseAsset(assets, "PedalCue.apk");
                JSONObject release = readJson(asset(manifest, token), 4096);
                long code = release.getLong("versionCode");
                String name = release.getString("versionName");
                if (code <= versionCode(installed)) {
                    if (showResult) status("current", "최신 버전을 사용 중입니다.");
                    return;
                }
                if (!download) {
                    status("available", name);
                    return;
                }
                File apk = downloadVerified(release, installed, apkAsset, token);
                activity.runOnUiThread(() -> openInstaller(apk));
            } catch (Exception ex) {
                if (showResult) status("error", "GitHub에서 업데이트를 확인하지 못했습니다. 저장소 접근 권한을 확인하거나 브라우저로 릴리스를 여세요.");
            } finally {
                activity.runOnUiThread(() -> busy = false);
            }
        });
    }

    private static JSONObject latestRelease(String token) throws Exception {
        return readJson(github(API + "/latest", token, "application/vnd.github+json"), 128 * 1024);
    }

    private static JSONObject releaseAsset(JSONArray assets, String name) throws Exception {
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (name.equals(asset.optString("name")) && asset.optLong("id") > 0) return asset;
        }
        throw new IOException("Missing release asset");
    }

    private static JSONObject readJson(HttpURLConnection connection, int limit) throws Exception {
        try {
            if (connection.getResponseCode() != 200) throw new IOException("GitHub release unavailable");
            try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                copyBounded(in, out, limit);
                return new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
            }
        } finally {
            connection.disconnect();
        }
    }

    private File downloadVerified(JSONObject release, PackageInfo installed, JSONObject apk, String token) throws Exception {
        int length = release.getInt("size");
        String hash = release.getString("sha256");
        if (length <= 0 || length > MAX_APK || !hash.matches("[a-f0-9]{64}")) {
            throw new IOException("Invalid release metadata");
        }
        File pending = File.createTempFile("deck-update-", ".apk", activity.getCacheDir());
        try {
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            HttpURLConnection conn = asset(apk, token);
            try {
                if (conn.getResponseCode() != 200) throw new IOException("GitHub asset unavailable");
                try (InputStream in = conn.getInputStream();
                     DigestOutputStream out = new DigestOutputStream(new FileOutputStream(pending), sha)) {
                    if (copyBounded(in, out, length) != length) throw new IOException("Incomplete APK");
                }
            } finally {
                conn.disconnect();
            }
            StringBuilder downloadedHash = new StringBuilder();
            for (byte value : sha.digest()) downloadedHash.append(String.format("%02x", value & 0xff));
            if (!hash.contentEquals(downloadedHash)) throw new IOException("APK checksum mismatch");
            PackageInfo candidate = activity.getPackageManager().getPackageArchiveInfo(pending.getAbsolutePath(), signingFlag());
            if (candidate == null || !installed.packageName.equals(candidate.packageName)
                    || versionCode(candidate) != release.getLong("versionCode")
                    || !sameSigners(installed, candidate)) throw new IOException("APK identity mismatch");

            File destination = UpdateApkProvider.apk(activity);
            if (!pending.renameTo(destination)) throw new IOException("Could not stage APK");
            return destination;
        } finally {
            pending.delete();
        }
    }

    private void openInstaller(File apk) {
        if (activity.isDestroyed() || !apk.isFile()) return;
        Uri uri = Uri.parse("content://" + activity.getPackageName() + ".updates/deck.apk");
        Intent view = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, APK_MIME)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            activity.startActivity(view);
            status("installer", "Android에서 업데이트를 확인해 주세요.");
        } catch (RuntimeException ex) {
            status("error", "Android 설치 화면을 열 수 없습니다.");
        }
    }

    private static HttpURLConnection asset(JSONObject asset, String token) throws IOException {
        String address = API + "/assets/" + asset.optLong("id");
        if (token == null) {
            address = asset.optString("browser_download_url");
            if (!address.startsWith(PUBLIC_DOWNLOAD) || !address.endsWith("/" + asset.optString("name"))) {
                throw new IOException("Unexpected public GitHub download URL");
            }
        }
        HttpURLConnection source = github(address, token, "application/octet-stream");
        try {
            if (source.getResponseCode() == 200) return source;
            String location = source.getHeaderField("Location");
            if (source.getResponseCode() != 302 || location == null) throw new IOException("GitHub asset unavailable");
            URL url = new URL(location);
            String host = url.getHost();
            if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null
                    || (url.getPort() != -1 && url.getPort() != 443)
                    || (!"release-assets.githubusercontent.com".equals(host) && !"objects.githubusercontent.com".equals(host)
                    && !"github-releases.githubusercontent.com".equals(host))) {
                throw new IOException("Unexpected GitHub asset host");
            }
            source.disconnect();
            return github(location, null, "application/octet-stream");
        } catch (IOException error) {
            source.disconnect();
            throw error;
        }
    }

    private static HttpURLConnection github(String address, String token, String accept) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(7000);
        connection.setReadTimeout(15000);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept", accept);
        connection.setRequestProperty("User-Agent", "PedalCue/2");
        if (token != null) {
            connection.setRequestProperty("Authorization", "Bearer " + token);
            connection.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        }
        return connection;
    }

    private static int copyBounded(InputStream in, OutputStream out, int max) throws IOException {
        byte[] chunk = new byte[8192];
        int total = 0, count;
        while ((count = in.read(chunk)) != -1) {
            total += count;
            if (total > max) throw new IOException("Release download exceeds its size limit");
            out.write(chunk, 0, count);
        }
        return total;
    }

    private static long versionCode(PackageInfo pkg) {
        return Build.VERSION.SDK_INT >= 28 ? pkg.getLongVersionCode() : pkg.versionCode;
    }

    private static int signingFlag() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    private static Set<Signature> signers(PackageInfo pkg) {
        Signature[] signatures = Build.VERSION.SDK_INT >= 28 && pkg.signingInfo != null
                ? pkg.signingInfo.getApkContentsSigners() : pkg.signatures;
        return signatures == null ? new HashSet<>() : new HashSet<>(Arrays.asList(signatures));
    }

    private static boolean sameSigners(PackageInfo installed, PackageInfo candidate) {
        Set<Signature> trusted = signers(installed);
        return !trusted.isEmpty() && trusted.equals(signers(candidate));
    }

    private void status(String state, String message) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("state", state);
            payload.put("message", message);
        } catch (Exception ignored) {}
        report.accept(payload);
    }
}
