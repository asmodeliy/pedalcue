package app.pedalcue;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

final class NamToneClient {
    private static final String TONE = "https://www.tone3000.com";
    private static final String API = TONE + "/api/v1";
    private static final String CALLBACK = "pedalcue://tone3000/callback";
    private static final int REQUEST_SAVE = 1421;
    private static final int JSON_LIMIT = 1024 * 1024;
    private static final int MODEL_LIMIT = 16 * 1024 * 1024;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final Activity activity;
    private final SharedPreferences auth;
    private final ChatGptPlan chatGpt;
    private final Consumer<JSONObject> report;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private File exportFile;
    private int exportId;
    private boolean saving;
    private volatile InstallFile installFile;

    private static final class InstallFile {
        final int id;
        final byte[] bytes;

        InstallFile(int id, byte[] bytes) {
            this.id = id;
            this.bytes = bytes;
        }
    }

    NamToneClient(Activity activity, ChatGptPlan chatGpt, Consumer<JSONObject> report) {
        this.activity = activity;
        this.chatGpt = chatGpt;
        this.report = report;
        this.auth = activity.getSharedPreferences("pedalcue_tone3000", Activity.MODE_PRIVATE);
    }

    String account() {
        return object("clientId", auth.getString("client", ""), "connected", auth.contains("refresh")).toString();
    }

    void openCatalog() {
        openBrowser(Uri.parse(TONE));
    }

    void openSettings() {
        openBrowser(Uri.parse(TONE + "/settings"));
    }

    void openTone(String url) {
        Uri uri = Uri.parse(url);
        if (toneOrigin(uri) && uri.getPath() != null && uri.getPath().startsWith("/tones/")) openBrowser(uri);
    }

    void connect(String clientId) {
        String client = clientId.trim();
        if (!client.matches("[A-Za-z0-9_-]{8,180}") || client.startsWith("t3k_cs_")) {
            publish("auth_error", 0, "message", "TONE3000의 Publishable Key를 입력하세요.");
            return;
        }
        worker.execute(() -> {
            try {
                String verifier = randomToken();
                String state = randomToken();
                String challenge = encode(MessageDigest.getInstance("SHA-256")
                        .digest(verifier.getBytes(StandardCharsets.US_ASCII)));
                auth.edit().putString("pending_client", client).putString("verifier", verifier)
                        .putString("state", state).putLong("started", System.currentTimeMillis()).apply();
                openBrowser(Uri.parse(API + "/oauth/authorize?" + form(
                        "client_id", client, "redirect_uri", CALLBACK, "response_type", "code",
                        "code_challenge", challenge, "code_challenge_method", "S256", "state", state,
                        "menubar", "true")));
            } catch (Exception error) {
                publish("auth_error", 0, "message", "TONE3000 로그인 화면을 열 수 없습니다.");
            }
        });
    }

    void callback(Uri uri) {
        if (uri == null || !"pedalcue".equals(uri.getScheme()) || !"tone3000".equals(uri.getHost())
                || !"/callback".equals(uri.getPath())) return;
        worker.execute(() -> {
            String state = auth.getString("state", "");
            if (state.isEmpty() || !state.equals(uri.getQueryParameter("state"))) return;
            String client = auth.getString("pending_client", "");
            String verifier = auth.getString("verifier", "");
            long age = System.currentTimeMillis() - auth.getLong("started", 0);
            auth.edit().remove("state").remove("verifier").remove("pending_client").remove("started").apply();
            String code = uri.getQueryParameter("code");
            if (code == null || code.isEmpty() || age > 600000) {
                publish("auth_error", 0, "message", "TONE3000 연결을 완료하지 못했습니다. 다시 연결하세요.");
                return;
            }
            try {
                saveTokens(client, requestJson(API + "/oauth/token", null, form(
                        "grant_type", "authorization_code", "code", code, "client_id", client,
                        "redirect_uri", CALLBACK, "code_verifier", verifier), true, 12000));
                publish("account", 0, "account", new JSONObject(account()));
            } catch (Exception error) {
                publish("auth_error", 0, "message", "TONE3000 로그인에 실패했습니다. 공개 키와 등록된 콜백을 확인하세요.");
            }
        });
    }

    void disconnect() {
        worker.execute(() -> {
            auth.edit().clear().apply();
            publish("account", 0, "account", new JSONObject());
        });
    }

    // Keep download addresses and credentials native. The WebView receives display fields only.
    private static JSONObject ampTone(JSONObject hit) {
        String gear = hit.optString("gear");
        if ("full-rig".equals(gear)) gear = "amp-cab";
        if (!"amp".equals(gear) && !"amp-cab".equals(gear)) return null;
        if (!"nam".equals(hit.optString("format", "nam")) || hit.optLong("id") <= 0) return null;
        JSONObject user = hit.optJSONObject("user");
        return object("id", hit.optLong("id"), "title", hit.optString("title"),
                "gear", gear, "url", Uri.parse(hit.optString("url")).buildUpon().clearQuery().fragment(null).build().toString(),
                "license", hit.optString("license"),
                "creator", user == null ? "" : user.optString("username"));
    }

    void browse(int id, String keywords, long toneId, int page, int architecture) {
        if (id <= 0 || !supported(architecture) || page < 1 || keywords == null || keywords.length() > 160
                || (toneId <= 0 && keywords.trim().isEmpty())) return;
        worker.execute(() -> {
            try {
                JSONArray tones = new JSONArray();
                boolean more = false;
                if (toneId > 0) {
                    JSONObject hit = toneRequest("/tones/" + toneId + "?" + form("architecture", architecture));
                    JSONObject tone = ampTone(hit);
                    if (tone == null || tone.optLong("id") != toneId) {
                        publish("find_error", id, "message", "앰프 헤드 또는 앰프 + 캐비닛 NAM 링크를 선택하세요.");
                        return;
                    }
                    tones.put(tone);
                } else {
                    JSONObject result = toneRequest("/tones/search?" + form("query", keywords.trim(),
                            "architecture", architecture, "gears", "amp_amp-cab", "format", "nam",
                            "page_size", 10, "page", page));
                    JSONArray hits = result.getJSONArray("data");
                    for (int i = 0; i < hits.length(); i++) {
                        JSONObject tone = ampTone(hits.getJSONObject(i));
                        if (tone != null) tones.put(tone);
                    }
                    more = page < result.optInt("total_pages");
                }
                publish("catalog", id, "tones", tones, "more", more);
            } catch (Exception error) {
                fail("find_error", id, error, "TONE3000 톤을 찾지 못했습니다. 검색어나 링크 접근 권한을 확인하세요.");
            }
        });
    }

    void find(int id, String payload, int architecture) {
        if (payload.length() > 4096 || !supported(architecture)) return;
        worker.execute(() -> {
            try {
                JSONObject input = new JSONObject(payload);
                JSONObject plan;
                if (chatGpt.isEnabled()) {
                    try {
                        plan = chatGpt.recommend(input);
                    } catch (Exception error) {
                        plan = TonePlan.build(input, null, "").put("aiError", ChatGptPlan.explain(error));
                    }
                } else {
                    plan = TonePlan.build(input, null, "");
                }
                publish("plan", id, "plan", plan);
                if (!auth.contains("refresh")) {
                    publish("catalog", id, "tones", new JSONArray(),
                            "message", "TONE3000 계정을 연결하면 NAM을 검색할 수 있습니다.");
                    return;
                }
                JSONArray queries = plan.getJSONArray("queries");
                Map<Long, JSONObject> tones = new LinkedHashMap<>();
                for (int index = 0; index < Math.min(3, queries.length()); index++) {
                    JSONObject result = toneRequest("/tones/search?" + form("query", queries.getString(index),
                            "architecture", architecture, "gears", "amp_amp-cab", "format", "nam", "page_size", 6));
                    JSONArray hits = result.getJSONArray("data");
                    for (int rank = 0; rank < hits.length(); rank++) {
                        JSONObject hit = hits.getJSONObject(rank);
                        long toneId = hit.optLong("id");
                        if (toneId <= 0 || tones.containsKey(toneId)) continue;
                        JSONObject tone = ampTone(hit);
                        if (tone == null) continue;
                        String gear = tone.optString("gear");
                        String hints = (hit.optString("title") + " " + hit.optString("tags")).toLowerCase(Locale.ROOT);
                        int score = 24 - index * 5 - rank * 2 + ("amp-cab".equals(gear) ? 4 : 0);
                        if ("clean".equals(plan.optString("gain"))) {
                            if (hints.contains("clean")) score += 9;
                            if (hints.contains("high gain") || hints.contains("distortion")) score -= 10;
                        } else if (hints.contains(plan.optString("gain"))) {
                            score += 7;
                        }
                        tones.put(toneId, tone.put("score", score));
                    }
                }
                ArrayList<JSONObject> ranked = new ArrayList<>(tones.values());
                ranked.sort(Comparator.comparingInt((JSONObject tone) -> tone.optInt("score")).reversed());
                publish("catalog", id, "tones", new JSONArray(ranked.subList(0, Math.min(5, ranked.size()))));
            } catch (Exception error) {
                fail("find_error", id, error, "톤 검색을 완료하지 못했습니다. TONE3000 연결을 확인하세요.");
            }
        });
    }

    void models(int id, long toneId, int architecture) {
        if (toneId <= 0 || !supported(architecture)) return;
        worker.execute(() -> {
            try {
                JSONArray data = toneRequest("/models?" + form("tone_id", toneId, "architecture", architecture,
                        "page_size", 300)).getJSONArray("data");
                JSONArray models = new JSONArray();
                for (int index = 0; index < data.length(); index++) {
                    JSONObject model = data.getJSONObject(index);
                    if (model.optInt("architecture_version") != architecture || model.optLong("id") <= 0) continue;
                    models.put(object("id", model.optLong("id"), "name", model.optString("name"),
                            "size", model.optString("size")));
                }
                publish("models", id, "toneId", toneId, "models", models);
            } catch (Exception error) {
                fail("models_error", id, error, "TONE3000 모델 목록을 읽을 수 없습니다.");
            }
        });
    }

    void download(int id, long modelId, int architecture) {
        if (modelId <= 0 || !supported(architecture)) return;
        worker.execute(() -> {
            if (saving) {
                publish("download_error", id, "message", "이전 NAM 저장을 먼저 마쳐 주세요.");
                return;
            }
            File temp = null;
            try {
                temp = File.createTempFile("pedalcue-nam-", ".part", activity.getCacheDir());
                JSONObject model = downloadModel(modelId, architecture, temp);
                String name = nameForExport(modelId, model);
                File completed = temp;
                saving = true;
                activity.runOnUiThread(() -> {
                    if (activity.isDestroyed()) {
                        completed.delete();
                        return;
                    }
                    exportFile = completed;
                    exportId = id;
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType("application/octet-stream")
                            .putExtra(Intent.EXTRA_TITLE, name + ".nam");
                    try {
                        activity.startActivityForResult(intent, REQUEST_SAVE);
                    } catch (RuntimeException error) {
                        saved(REQUEST_SAVE, Activity.RESULT_CANCELED, null);
                    }
                });
            } catch (Exception error) {
                if (temp != null) temp.delete();
                fail("download_error", id, error, "NAM 파일을 받지 못했습니다.");
            }
        });
    }

    private JSONObject downloadModel(long id, int architecture, File destination) throws Exception {
        JSONObject model = toneRequest("/models/" + id);
        if (model.optInt("architecture_version") != architecture) throw new IOException("Wrong architecture");
        URL download = new URL(model.getString("model_url"));
        if (!toneOrigin(Uri.parse(download.toString()))) throw new IOException("Invalid download origin");
        fetchModel(download, token(), destination);
        return model;
    }

    void downloadForInstall(int id, long modelId) {
        if (id <= 0 || modelId <= 0) return;
        worker.execute(() -> {
            File temp = null;
            try {
                temp = File.createTempFile("pedalcue-install-", ".part", activity.getCacheDir());
                downloadModel(modelId, 2, temp);
                if (activity.isDestroyed()) return;
                byte[] bytes = Files.readAllBytes(temp.toPath());
                installFile = new InstallFile(id, bytes);
                publish("install_downloaded", id, "size", bytes.length);
            } catch (Exception error) {
                fail("install_error", id, error, "GP-5에 넣을 A2 캡처를 받지 못했습니다.");
            } finally {
                if (temp != null) temp.delete();
            }
        });
    }

    String installChunk(int id, int offset) {
        InstallFile file = installFile;
        if (file == null || file.id != id || offset < 0 || offset >= file.bytes.length) return "";
        int length = Math.min(32768, file.bytes.length - offset);
        return Base64.encodeToString(file.bytes, offset, length, Base64.NO_WRAP);
    }

    void releaseInstall(int id) {
        InstallFile file = installFile;
        if (file != null && file.id == id) installFile = null;
    }

    private static String nameForExport(long id, JSONObject model) {
        String name = model.optString("name", "TONE3000-" + id)
                .replaceAll("[^\\p{L}\\p{N}._ -]", "_").replaceFirst("(?i)\\.nam$", "").trim();
        return name.isEmpty() ? "TONE3000-" + id : name.substring(0, Math.min(100, name.length()));
    }

    boolean saved(int request, int result, Intent data) {
        if (request != REQUEST_SAVE) return false;
        File file = exportFile;
        int id = exportId;
        exportFile = null;
        Uri destination = result == Activity.RESULT_OK && data != null ? data.getData() : null;
        if (file == null) return true;
        worker.execute(() -> {
            try {
                if (destination == null) {
                    publish("download_cancelled", id);
                    return;
                }
                try (OutputStream out = activity.getContentResolver().openOutputStream(destination, "wt")) {
                    if (out == null) throw new IOException("No output");
                    Files.copy(file.toPath(), out);
                }
                publish("downloaded", id);
            } catch (IOException | RuntimeException error) {
                publish("download_error", id, "message", "선택한 위치에 NAM 파일을 저장하지 못했습니다.");
            } finally {
                file.delete();
                saving = false;
            }
        });
        return true;
    }

    void close() {
        worker.shutdownNow();
        if (exportFile != null) exportFile.delete();
        installFile = null;
    }

    private void saveTokens(String client, JSONObject session) throws JSONException {
        auth.edit().putString("client", client).putString("access", session.getString("access_token"))
                .putString("refresh", session.getString("refresh_token"))
                .putLong("expires", System.currentTimeMillis() + session.getLong("expires_in") * 1000)
                .apply();
    }

    private String token() throws Exception {
        String refresh = auth.getString("refresh", "");
        if (refresh.isEmpty()) throw new HttpError(401, "");
        if (auth.getLong("expires", 0) < System.currentTimeMillis() + 30000) {
            String client = auth.getString("client", "");
            try {
                saveTokens(client, requestJson(API + "/oauth/token", null, form(
                        "grant_type", "refresh_token", "refresh_token", refresh, "client_id", client), true, 12000));
            } catch (HttpError error) {
                if (error.status != 400 && error.status != 401) throw error;
                auth.edit().remove("access").remove("refresh").remove("expires").apply();
                publish("account", 0, "account", new JSONObject(account()));
                throw new HttpError(401, "");
            }
        }
        return auth.getString("access", "");
    }

    private JSONObject toneRequest(String path) throws Exception {
        try {
            return requestJson(API + path, token(), null, false, 12000);
        } catch (HttpError error) {
            if (error.status != 401 || !auth.contains("refresh")) throw error;
            auth.edit().remove("expires").apply();
            return requestJson(API + path, token(), null, false, 12000);
        }
    }

    private static JSONObject requestJson(String address, String bearer, String payload, boolean encoded, int timeout)
            throws IOException, JSONException {
        HttpURLConnection connection = connection(new URL(address), bearer, timeout);
        try {
            if (payload != null) {
                byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", encoded ? "application/x-www-form-urlencoded" : "application/json");
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream stream = connection.getOutputStream()) {
                    stream.write(bytes);
                }
            }
            int status = connection.getResponseCode();
            if (status != 200) throw new HttpError(status, "TONE3000");
            try (InputStream in = connection.getInputStream(); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                copy(in, bytes, JSON_LIMIT);
                return new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
            }
        } finally {
            connection.disconnect();
        }
    }

    private static void fetchModel(URL url, String bearer, File file) throws IOException {
        for (int redirects = 0; redirects < 4; redirects++) {
            Uri uri = Uri.parse(url.toString());
            boolean original = toneOrigin(uri);
            if (!original && !modelStorage(uri)) throw new IOException("Invalid model storage");
            HttpURLConnection connection = connection(url, original ? bearer : null, 15000);
            try {
                int status = connection.getResponseCode();
                if (status >= 300 && status < 400 && connection.getHeaderField("Location") != null) {
                    url = new URL(url, connection.getHeaderField("Location"));
                    continue;
                }
                if (status != 200) throw new HttpError(status, "");
                try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                    copy(in, out, MODEL_LIMIT);
                }
                try (InputStream in = new FileInputStream(file)) {
                    int first;
                    do { first = in.read(); } while (first == ' ' || first == '\r' || first == '\n' || first == '\t');
                    if (first != '{') throw new IOException("Not a NAM file");
                }
                return;
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("Too many redirects");
    }

    private static HttpURLConnection connection(URL url, String bearer, int timeout) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(7000);
        connection.setReadTimeout(timeout);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        if (bearer != null) connection.setRequestProperty("Authorization", "Bearer " + bearer);
        return connection;
    }

    private static void copy(InputStream in, OutputStream out, int limit) throws IOException {
        byte[] buffer = new byte[8192];
        int count, total = 0;
        while ((count = in.read(buffer)) != -1) {
            total += count;
            if (total > limit) throw new IOException("File too large");
            out.write(buffer, 0, count);
        }
    }

    private void openBrowser(Uri uri) {
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (RuntimeException error) {
                publish("auth_error", 0, "message", "브라우저를 열 수 없습니다.");
            }
        });
    }

    private static boolean supported(int architecture) {
        return architecture == 1 || architecture == 2;
    }

    private static boolean toneOrigin(Uri uri) {
        String host = uri.getHost();
        return "https".equals(uri.getScheme()) && uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443)
                && ("www.tone3000.com".equals(host) || "tone3000.com".equals(host));
    }

    private static boolean modelStorage(Uri uri) {
        String host = uri.getHost();
        return "https".equals(uri.getScheme()) && uri.getUserInfo() == null && host != null
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && (host.endsWith(".tone3000.com") || host.endsWith(".supabase.co")
                || host.endsWith(".r2.cloudflarestorage.com") || host.endsWith(".r2.dev"));
    }

    private static String form(Object... pairs) {
        Uri.Builder query = new Uri.Builder();
        for (int i = 0; i < pairs.length; i += 2) query.appendQueryParameter((String) pairs[i], String.valueOf(pairs[i + 1]));
        return query.build().getEncodedQuery();
    }

    private static String randomToken() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return encode(bytes);
    }

    private static String encode(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    private static JSONObject object(Object... fields) {
        JSONObject result = new JSONObject();
        try {
            for (int index = 0; index < fields.length; index += 2) result.put((String) fields[index], fields[index + 1]);
        } catch (JSONException error) {
            throw new IllegalArgumentException(error);
        }
        return result;
    }

    private void publish(String state, int id, Object... fields) {
        JSONObject payload = object(fields);
        try {
            payload.put("state", state).put("id", id);
        } catch (JSONException error) {
            throw new IllegalArgumentException(error);
        }
        report.accept(payload);
    }

    private void fail(String state, int id, Exception error, String fallback) {
        if (error instanceof HttpError && ((HttpError) error).status == 401) {
            publish(state, id, "message", "TONE3000 계정을 다시 연결해 주세요.");
        } else if (error instanceof HttpError && ((HttpError) error).status == 429) {
            publish(state, id, "message", "요청이 많습니다. 잠시 후 다시 시도하세요.");
        } else {
            publish(state, id, "message", fallback);
        }
    }

    private static final class HttpError extends IOException {
        final int status;

        HttpError(int status, String service) {
            super(service + " " + status);
            this.status = status;
        }
    }
}
