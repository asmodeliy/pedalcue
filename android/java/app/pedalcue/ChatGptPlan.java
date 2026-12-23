package app.pedalcue;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.PersistableBundle;
import android.os.SystemClock;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.math.BigInteger;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.ProtocolException;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.spec.RSAPublicKeySpec;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLPeerUnverifiedException;

final class ChatGptPlan {
    private static final String ISSUER = "https://auth.openai.com";
    private static final String TOKEN = ISSUER + "/api/accounts/oauth/token";
    private static final String RESOURCE = "https://api.openai.com/v1";
    private static final String SCOPE = "chatgpt.tokens.use.direct";
    private static final String DYNAMIC_CLIENT = "dynamic_agent_client";
    private static final String SECRET = "chatgpt-account";
    private static final String PENDING = "chatgpt-pending-sign-in";
    private static final String RETURN = "pedalcue://chatgpt/return";
    private static final SecureRandom RANDOM = new SecureRandom();

    private final Activity activity;
    private final DeviceSecrets secrets;
    private final OAuthTransport oauthTransport;
    private final SharedPreferences device;
    private final Consumer<JSONObject> emit;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Object sessionLock = new Object();
    private volatile ServerSocket listener;
    private volatile boolean signingIn;
    private volatile boolean cancelled;
    private boolean foreground;
    private volatile String authorizationUrl;
    private volatile String lastDiagnostic = "";

    ChatGptPlan(Activity activity, Consumer<JSONObject> emit) {
        this.activity = activity;
        this.emit = emit;
        secrets = new DeviceSecrets(activity);
        oauthTransport = new OAuthTransport(activity);
        device = activity.getSharedPreferences("pedalcue_chatgpt_host", Activity.MODE_PRIVATE);
    }

    String account() {
        JSONObject profile = profile();
        return accountState(profile).toString();
    }

    synchronized void signIn(boolean newAccount) {
        if (signingIn || worker.isShutdown()) return;
        signingIn = true;
        cancelled = false;
        lastDiagnostic = "";
        worker.execute(() -> {
            try {
                JSONObject pending = newAccount ? null : pendingSignIn();
                if (pending != null) {
                    verifyPending(pending);
                } else {
                    if (newAccount) secrets.remove(PENDING);
                    authorize(newAccount);
                }
            } catch (SocketTimeoutException error) {
                if (!cancelled) fail(new AuthFailure("브라우저의 ChatGPT 승인 시간이 지났습니다. 다시 연결해 주세요.",
                        "browser", "callback_timeout"));
            } catch (Exception error) {
                if (!cancelled) fail(error instanceof AuthFailure ? (AuthFailure) error
                        : new AuthFailure("ChatGPT 로그인 시작에 실패했습니다. 다시 연결해 주세요.", "browser", "start_failed"));
            } finally {
                synchronized (this) {
                    listener = null;
                    authorizationUrl = null;
                    signingIn = false;
                    report("account", cancelled ? "로그인을 취소했습니다. 다른 계정이나 워크스페이스로 연결할 수 있습니다." : "");
                }
            }
        });
    }

    synchronized void cancelSignIn() {
        if (!signingIn) return;
        cancelled = true;
        authorizationUrl = null;
        stopListener();
        notifyAll();
    }

    synchronized void setForeground(boolean active) {
        foreground = active;
        if (active) notifyAll();
    }

    private synchronized boolean awaitForeground() throws AuthFailure, InterruptedException {
        long until = SystemClock.elapsedRealtime() + 60000;
        while (!foreground && !cancelled) {
            long remaining = until - SystemClock.elapsedRealtime();
            if (remaining <= 0) {
                throw new AuthFailure("브라우저에서 PedalCue로 돌아오는 시간이 지나 연결을 마치지 못했습니다.",
                        "token_exchange", "return_to_app_timeout");
            }
            wait(remaining);
        }
        return !cancelled;
    }

    void copySignInLink() {
        activity.runOnUiThread(() -> {
            String url = authorizationUrl;
            if (url != null && copy("PedalCue ChatGPT 연결", url)) {
                report("waiting", "로그인 링크를 복사했습니다. 시크릿 창에 붙여넣고 구독 중인 계정과 워크스페이스를 선택하세요.");
            }
        });
    }

    void copyDiagnostic() {
        activity.runOnUiThread(() -> {
            String diagnostic = lastDiagnostic;
            if (!diagnostic.isEmpty()) copy("PedalCue 연결 진단", diagnostic);
        });
    }

    private boolean copy(String label, String text) {
        ClipboardManager clipboard = activity.getSystemService(ClipboardManager.class);
        if (clipboard == null) return false;
        ClipData clip = ClipData.newPlainText(label, text);
        PersistableBundle extras = new PersistableBundle();
        extras.putBoolean("android.content.extra.IS_SENSITIVE", true);
        clip.getDescription().setExtras(extras);
        clipboard.setPrimaryClip(clip);
        return true;
    }

    void openUsage() {
        browser("https://chatgpt.com/settings/usage");
    }

    synchronized void checkConnection() {
        if (signingIn || worker.isShutdown()) return;
        worker.execute(() -> {
            if (signingIn) return;
            report("account", "OpenAI 연결을 점검하는 중입니다.");
            try {
                tokenJson(form("grant_type", "pedalcue_connectivity_check"));
                report("account", "OpenAI 서버의 인증 응답을 받았습니다. ChatGPT 연결을 다시 시작할 수 있습니다.");
            } catch (RemoteFailure failure) {
                if (failure.status == 400 && !"http_error".equals(failure.code)) {
                    lastDiagnostic = "";
                    report("account", "OpenAI 서버가 인증 요청에 응답했습니다. ChatGPT 연결을 다시 시작할 수 있습니다.");
                } else {
                    fail(new AuthFailure("OpenAI 서버에서 연결 점검을 거부했습니다.", "token_probe",
                            failure.code, failure.status, failure.requestId, oauthTransport.mode()));
                }
            } catch (Exception failure) {
                fail(tokenTransportFailure("token_probe", failure));
            }
        });
    }

    void signOut() {
        cancelSignIn();
        worker.execute(() -> {
            synchronized (sessionLock) {
                secrets.remove(PENDING);
                lastDiagnostic = "";
                JSONObject account = profile();
                try {
                    String refresh = account.optString("refresh_token");
                    if (!refresh.isEmpty()) {
                        HttpURLConnection revoke = open(ISSUER + "/api/accounts/oauth/revoke", null,
                                form("token", refresh, "token_type_hint", "refresh_token", "client_id", account.optString("client_id")),
                                "application/x-www-form-urlencoded", 8000);
                        try { revoke.getResponseCode(); } finally { revoke.disconnect(); }
                    }
                } catch (Exception ignored) {
                    // Signing out locally still stops further use of this token.
                }
                account.remove("access_token");
                account.remove("refresh_token");
                account.remove("id_token");
                account.remove("scope");
                try { secrets.put(SECRET, account.toString()); }
                catch (Exception ignored) { secrets.remove(SECRET); }
            }
            report("account", "");
        });
    }

    void close() {
        cancelSignIn();
        worker.shutdownNow();
    }

    private void stopListener() {
        ServerSocket active = listener;
        if (active != null) {
            try { active.close(); } catch (IOException ignored) {}
        }
    }

    boolean isEnabled() {
        return sharing(profile());
    }

    JSONObject recommend(JSONObject input) throws Exception {
        String token = accessToken(false);
        String model;
        try {
            model = selectModel(token);
        } catch (RemoteFailure error) {
            if (error.status != 401) throw error;
            token = accessToken(true);
            model = selectModel(token);
        }
        JSONArray messages = new JSONArray().put(object("role", "user", "content", input.toString()));
        JSONObject body = object("model", model, "input", messages, "store", false, "stream", true,
                "instructions", TonePlan.INSTRUCTIONS);
        try {
            return TonePlan.build(input, parseAnswer(infer(token, body)), model);
        } catch (RemoteFailure error) {
            if (error.status != 401) throw error;
            return TonePlan.build(input, parseAnswer(infer(accessToken(true), body)), model);
        }
    }

    private static JSONObject parseAnswer(String answer) throws Exception {
        int first = answer.indexOf('{');
        int last = answer.lastIndexOf('}');
        if (first < 0 || last <= first) throw new AuthFailure("ChatGPT 추천을 읽을 수 없습니다. 다시 시도해 주세요.");
        return new JSONObject(answer.substring(first, last + 1));
    }

    private void authorize(boolean newAccount) throws Exception {
        JSONObject previous = profile();
        String client = newAccount ? DYNAMIC_CLIENT
                : previous.optString("client_id", device.getString("pending_client", DYNAMIC_CLIENT));
        if (newAccount) device.edit().remove("pending_client").apply();
        String state = random();
        String nonce = random();
        String verifier = random();
        String challenge = encode(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
        try (ServerSocket server = new ServerSocket()) {
            server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 4);
            listener = server;
            if (cancelled) return;
            String callback = "http://127.0.0.1:" + server.getLocalPort() + "/auth/callback";
            Uri.Builder query = Uri.parse(ISSUER + "/api/accounts/authorize").buildUpon()
                    .appendQueryParameter("client_id", client)
                    .appendQueryParameter("ext_agent_host_id", hostId())
                    .appendQueryParameter("response_type", "code")
                    .appendQueryParameter("redirect_uri", callback)
                    .appendQueryParameter("scope", "openid profile email offline_access resource.invoke " + SCOPE)
                    .appendQueryParameter("resource", RESOURCE)
                    .appendQueryParameter("state", state)
                    .appendQueryParameter("nonce", nonce)
                    .appendQueryParameter("code_challenge", challenge)
                    .appendQueryParameter("code_challenge_method", "S256");
            if (DYNAMIC_CLIENT.equals(client)) query.appendQueryParameter("agent_name_hint", "PedalCue");
            else if (previous.has("access_token") && !sharing(previous)) query.appendQueryParameter("prompt", "consent");
            authorizationUrl = query.build().toString();
            report("waiting", "브라우저에서 구독 중인 ChatGPT 계정과 워크스페이스를 선택하세요.");
            browser(authorizationUrl, true);
            Uri result = awaitCallback(server, state);
            authorizationUrl = null;
            if (cancelled) return;
            String error = result.getQueryParameter("error");
            if (error != null) {
                String description = result.getQueryParameter("error_description");
                if ("3p_login_workspace_scope_denied".equals(error)
                        || (description != null && description.contains("3p_login_workspace_scope_denied"))) {
                    throw new AuthFailure("OpenAI가 이 워크스페이스의 접근을 거부했습니다. 다른 계정·워크스페이스로 연결하세요.",
                            "callback", "3p_login_workspace_scope_denied");
                }
                throw new AuthFailure("ChatGPT 승인이 완료되지 않았습니다. 로그인 화면에서 계정과 구독 사용 권한을 확인하세요.",
                        "callback", safeDiagnosticValue(error, "access_denied"));
            }
            report("verifying", "브라우저로부터 받은 승인 코드를 ChatGPT에 확인하는 중입니다.");
            String issued = result.getQueryParameter("client_id");
            String code = result.getQueryParameter("code");
            if (!DYNAMIC_CLIENT.equals(client) && issued == null) issued = client;
            if (issued == null || DYNAMIC_CLIENT.equals(issued) || !issued.matches("[A-Za-z0-9_-]{1,200}")
                    || code == null || code.isEmpty() || result.getQueryParameters("code").size() != 1
                    || result.getQueryParameters("client_id").size() > 1
                    || (!DYNAMIC_CLIENT.equals(client) && !client.equals(issued))) {
                throw new AuthFailure("ChatGPT가 승인 코드와 앱 등록 정보를 반환하지 않았습니다. 다시 로그인해 주세요.",
                        "callback", "registration_incomplete");
            }
            if (!previous.has("client_id")) device.edit().putString("pending_client", issued).apply();
            if (!awaitForeground()) return;
            JSONObject tokens;
            try {
                tokens = tokenJson(form("grant_type", "authorization_code", "client_id", issued,
                        "code", code, "code_verifier", verifier, "redirect_uri", callback, "resource", RESOURCE));
            } catch (RemoteFailure failure) {
                String message = "invalid_grant".equals(failure.code)
                        ? "ChatGPT가 승인 코드를 거부했습니다. 앱에서 새 로그인을 시작해 주세요."
                        : "ChatGPT가 승인 코드 교환을 거부했습니다. 아래 진단을 확인하세요.";
                throw new AuthFailure(message, "token_exchange", failure.code, failure.status,
                        failure.requestId, oauthTransport.mode());
            } catch (Exception failure) {
                throw tokenTransportFailure("token_exchange", failure);
            }
            if (cancelled) return;
            String expectedSubject = DYNAMIC_CLIENT.equals(client) ? "" : previous.optString("sub");
            JSONObject pending = object("client_id", issued, "nonce", nonce, "expectedSubject", expectedSubject,
                    "receivedAt", System.currentTimeMillis(), "tokens", tokens);
            try {
                secrets.put(PENDING, pending.toString());
            } catch (Exception failure) {
                throw new AuthFailure("갤럭시 보안 저장소에 ChatGPT 승인 응답을 저장할 수 없었습니다.",
                        "storage", "pending_write_failed");
            }
            verifyPending(pending);
        }
    }

    private JSONObject pendingSignIn() {
        try { return new JSONObject(secrets.get(PENDING)); }
        catch (Exception error) { return null; }
    }

    private void verifyPending(JSONObject pending) throws Exception {
        report("verifying", "ChatGPT 계정의 서명과 구독 권한을 확인하는 중입니다.");
        String client = pending.getString("client_id");
        JSONObject tokens = pending.getJSONObject("tokens");
        String jwt = tokens.optString("id_token");
        if (jwt.isEmpty() || !validCredentials(tokens, false, "")) {
            secrets.remove(PENDING);
            throw new AuthFailure("ChatGPT의 승인 응답에 계정 또는 구독 권한 정보가 빠져 있습니다.",
                    "token_payload", "invalid_token_response");
        }

        JSONObject identity;
        try {
            JSONArray keys = identityKeys();
            if (cancelled) return;
            identity = verifyIdentity(jwt, client, pending.getString("nonce"), pending.getLong("receivedAt"), keys);
        } catch (AuthFailure failure) {
            if (!"jwks_unavailable".equals(failure.code)) secrets.remove(PENDING);
            throw failure;
        } catch (Exception failure) {
            secrets.remove(PENDING);
            throw new AuthFailure("ChatGPT 계정 서명을 확인하지 못했습니다. 다시 로그인해 주세요.",
                    "identity", "invalid_id_token");
        }
        String expected = pending.optString("expectedSubject");
        if (!expected.isEmpty() && !expected.equals(identity.getString("sub"))) {
            secrets.remove(PENDING);
            throw new AuthFailure("기존에 연결한 계정과 다릅니다. 다른 계정·워크스페이스로 연결하세요.",
                    "identity", "account_mismatch");
        }
        try {
            synchronized (sessionLock) {
                if (cancelled) return;
                JSONObject fresh = object("client_id", client, "sub", identity.getString("sub"),
                        "email", identity.optString("email"));
                saveTokens(fresh, tokens, pending.getLong("receivedAt"));
                secrets.remove(PENDING);
                device.edit().remove("pending_client").apply();
            }
        } catch (Exception failure) {
            throw new AuthFailure("갤럭시 보안 저장소에 ChatGPT 연결을 저장할 수 없었습니다.",
                    "storage", "account_write_failed");
        }
        if (!isEnabled()) report("account", "계정은 연결됐습니다. ChatGPT 구독 사용 허용을 선택해 주세요.");
    }

    private static JSONArray identityKeys() throws AuthFailure, InterruptedException {
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                JSONArray keys = json(ISSUER + "/.well-known/jwks.json", null, null, false).getJSONArray("keys");
                if (keys.length() > 0) return keys;
            } catch (Exception ignored) {
                // Retry key retrieval without redeeming the one-time approval code again.
            }
            if (attempt == 0) Thread.sleep(350);
        }
        throw new AuthFailure("OpenAI 인증 키에 연결하지 못했습니다. 승인 확인을 다시 시도할 수 있습니다.",
                "identity_keys", "jwks_unavailable");
    }

    private String hostId() {
        String id = device.getString("host", "");
        if (!id.isEmpty()) return id;
        id = "urn:uuid:" + UUID.randomUUID();
        if (!device.edit().putString("host", id).commit()) throw new IllegalStateException("Host ID write failed");
        return id;
    }

    private static Uri awaitCallback(ServerSocket server, String state) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 240000;
        String host = "127.0.0.1:" + server.getLocalPort();
        while (SystemClock.elapsedRealtime() < deadline) {
            server.setSoTimeout((int) Math.max(1L, deadline - SystemClock.elapsedRealtime()));
            Uri accepted = null;
            try (Socket socket = server.accept()) {
                socket.setSoTimeout(3500);
                InputStream in = socket.getInputStream();
                String[] request = boundedLine(in).split(" ", 3);
                String incomingHost = readHost(in);
                Uri callback = request.length == 3 && "GET".equals(request[0]) && request[1].startsWith("/")
                        ? Uri.parse("http://" + host + request[1]) : Uri.EMPTY;
                String received = callback.getQueryParameter("state");
                if (host.equals(incomingHost) && "/auth/callback".equals(callback.getPath())
                        && received != null && callback.getQueryParameters("state").size() == 1
                        && MessageDigest.isEqual(state.getBytes(StandardCharsets.UTF_8), received.getBytes(StandardCharsets.UTF_8))) {
                    accepted = callback;
                }
                writeCallbackPage(socket, accepted != null);
            } catch (SocketTimeoutException error) {
                if (accepted == null && SystemClock.elapsedRealtime() >= deadline) throw error;
            } catch (IOException error) {
                if (accepted == null && server.isClosed()) throw error;
            }
            if (accepted != null) return accepted;
        }
        throw new SocketTimeoutException();
    }

    private static void writeCallbackPage(Socket socket, boolean accepted) throws Exception {
        String scrub = "history.replaceState(null,'','/auth/complete')";
        String hash = Base64.encodeToString(MessageDigest.getInstance("SHA-256")
                .digest(scrub.getBytes(StandardCharsets.US_ASCII)), Base64.NO_WRAP);
        byte[] html = (accepted ? "<!doctype html><html lang=ko><meta charset=utf-8><meta name=viewport content='width=device-width'>"
                + "<title>PedalCue</title><script>" + scrub + "</script><p>브라우저 승인 응답을 받았습니다. PedalCue로 돌아가 연결을 마치세요.</p>"
                + "<p><a href='" + RETURN + "'>PedalCue로 돌아가기</a></p>"
                : "Not found").getBytes(StandardCharsets.UTF_8);
        OutputStream out = socket.getOutputStream();
        out.write(("HTTP/1.1 " + (accepted ? "200 OK" : "404 Not Found") + "\r\nContent-Type: text/html; charset=utf-8\r\n"
                + "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n"
                + "Content-Security-Policy: default-src 'none'; script-src 'sha256-" + hash + "'; frame-ancestors 'none'; base-uri 'none'\r\n"
                + "Content-Length: " + html.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
        out.write(html);
        out.flush();
    }

    private static String readHost(InputStream in) throws IOException {
        String host = null;
        int total = 0;
        for (int i = 0; i < 64; i++) {
            String header = boundedLine(in);
            if (header.isEmpty()) return host;
            total += header.length();
            if (total > 16384) break;
            if (header.regionMatches(true, 0, "Host:", 0, 5)) {
                if (host != null) break;
                host = header.substring(5).trim();
            }
        }
        throw new IOException("Invalid callback headers");
    }

    private static String boundedLine(InputStream in) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        for (int value; bytes.size() < 8192 && (value = in.read()) != -1;) {
            if (value == '\n') return bytes.toString(StandardCharsets.US_ASCII.name()).trim();
            bytes.write(value);
        }
        return "";
    }

    private static JSONObject verifyIdentity(String jwt, String client, String nonce, long receivedAt, JSONArray keys) throws Exception {
        String[] parts = jwt.split("\\.", -1);
        if (parts.length != 3) throw new IOException("Invalid ID token");
        JSONObject header = new JSONObject(new String(decode(parts[0]), StandardCharsets.UTF_8));
        if (!"RS256".equals(header.optString("alg"))) throw new IOException("Unsupported ID token algorithm");
        JSONObject jwk = null;
        for (int i = 0; i < keys.length(); i++) {
            JSONObject candidate = keys.getJSONObject(i);
            if (header.getString("kid").equals(candidate.optString("kid")) && "RSA".equals(candidate.optString("kty"))) {
                jwk = candidate;
                break;
            }
        }
        if (jwk == null) throw new AuthFailure("일치하는 OpenAI 서명 키를 찾을 수 없습니다. 승인 확인을 다시 시도하세요.",
                "identity_keys", "jwks_unavailable");
        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(KeyFactory.getInstance("RSA").generatePublic(new RSAPublicKeySpec(
                new BigInteger(1, decode(jwk.getString("n"))), new BigInteger(1, decode(jwk.getString("e"))))));
        verifier.update((parts[0] + "." + parts[1]).getBytes(StandardCharsets.US_ASCII));
        if (!verifier.verify(decode(parts[2]))) throw new IOException("Invalid ID token signature");
        JSONObject claims = new JSONObject(new String(decode(parts[1]), StandardCharsets.UTF_8));
        Object audience = claims.opt("aud");
        boolean matches = client.equals(audience);
        if (audience instanceof JSONArray) {
            JSONArray list = (JSONArray) audience;
            for (int i = 0; i < list.length(); i++) matches |= client.equals(list.optString(i));
            if (list.length() > 1) matches &= client.equals(claims.optString("azp"));
        }
        if (!matches || !ISSUER.equals(claims.optString("iss")) || (claims.has("azp") && !client.equals(claims.optString("azp")))) {
            throw new AuthFailure("ChatGPT 계정 응답이 현재 앱 등록과 일치하지 않습니다.", "identity", "issuer_or_audience_mismatch");
        }
        if (!nonce.equals(claims.optString("nonce")) || !(claims.opt("sub") instanceof String) || claims.optString("sub").isEmpty()) {
            throw new AuthFailure("ChatGPT 계정 응답이 이번 로그인 요청과 일치하지 않습니다.", "identity", "identity_claim_mismatch");
        }
        long now = receivedAt / 1000L;
        if (claims.optLong("exp") <= now - 5 || claims.optLong("iat") <= 0
                || claims.optLong("iat") > now + 5 || claims.optLong("nbf") > now + 5) {
            throw new AuthFailure("ChatGPT 계정 응답의 시간이 유효하지 않습니다. 갤럭시의 날짜와 시간을 확인해 주세요.",
                    "identity", "identity_time_invalid");
        }
        return claims;
    }

    private String accessToken(boolean refreshNow) throws Exception {
        synchronized (sessionLock) {
            JSONObject profile = profile();
            if (!sharing(profile)) throw new AuthFailure("ChatGPT 구독 연결을 확인해 주세요.");
            if (refreshNow || profile.optLong("expires") < System.currentTimeMillis() + 45000) {
                try {
                    JSONObject tokens = tokenJson(form("grant_type", "refresh_token",
                            "client_id", profile.getString("client_id"), "refresh_token", profile.getString("refresh_token"),
                            "resource", RESOURCE));
                    if (!validCredentials(tokens, true, profile.optString("scope"))) {
                        throw new AuthFailure("ChatGPT가 갱신에 필요한 정보를 반환하지 않았습니다.");
                    }
                    saveTokens(profile, tokens, System.currentTimeMillis());
                    if (!sharing(profile)) throw new AuthFailure("ChatGPT 구독 사용 권한을 다시 허용해 주세요.");
                } catch (RemoteFailure error) {
                    if (Arrays.asList("invalid_grant", "invalid_refresh_token", "token_expired", "refresh_token_expired",
                            "refresh_token_invalidated", "refresh_token_reused").contains(error.code)) {
                        profile.remove("access_token");
                        profile.remove("refresh_token");
                        secrets.put(SECRET, profile.toString());
                        report("account", "");
                        throw new AuthFailure("ChatGPT 연결이 만료됐습니다. 다시 로그인해 주세요.");
                    }
                    throw error;
                }
            }
            return profile.getString("access_token");
        }
    }

    private static boolean validCredentials(JSONObject tokens, boolean refreshing, String previousScope) {
        Object scope = tokens.opt("scope");
        if (!(scope instanceof String) && !(refreshing && !tokens.has("scope"))) return false;
        Object lifetime = tokens.opt("expires_in");
        if (!(tokens.opt("access_token") instanceof String) || tokens.optString("access_token").isEmpty()
                || !"bearer".equalsIgnoreCase(tokens.optString("token_type"))
                || !(lifetime instanceof Number) || tokens.optLong("expires_in") <= 0
                || tokens.optLong("expires_in") > Long.MAX_VALUE / 1000L / 2) return false;
        String granted = scope instanceof String ? (String) scope : previousScope;
        if (refreshing || Arrays.asList(granted.split("\\s+")).contains("offline_access")) {
            return tokens.opt("refresh_token") instanceof String && !tokens.optString("refresh_token").isEmpty();
        }
        return true;
    }

    private void saveTokens(JSONObject profile, JSONObject tokens, long receivedAt) throws Exception {
        profile.put("access_token", tokens.getString("access_token"))
                .put("refresh_token", tokens.optString("refresh_token", profile.optString("refresh_token")))
                .put("expires", receivedAt + tokens.getLong("expires_in") * 1000L)
                .put("scope", tokens.optString("scope", profile.optString("scope")));
        secrets.put(SECRET, profile.toString());
    }

    private JSONObject profile() {
        try { return new JSONObject(secrets.get(SECRET)); }
        catch (Exception error) { return new JSONObject(); }
    }

    private static boolean sharing(JSONObject profile) {
        return !profile.optString("access_token").isEmpty() && !profile.optString("refresh_token").isEmpty()
                && Arrays.asList(profile.optString("scope").split("\\s+")).contains(SCOPE);
    }

    private static String selectModel(String token) throws Exception {
        JSONArray models = json(RESOURCE + "/models", token, null, false).getJSONArray("models");
        String first = "";
        for (int i = 0; i < models.length(); i++) {
            JSONObject model = models.getJSONObject(i);
            if (!"list".equals(model.optString("visibility")) || model.optString("slug").isEmpty()) continue;
            String slug = model.getString("slug");
            if (first.isEmpty()) first = slug;
            if ("gpt-6.2-sol".equals(slug)) return slug;
        }
        if (first.isEmpty()) throw new AuthFailure("연결된 ChatGPT 계정에서 사용할 수 있는 모델이 없습니다.");
        return first;
    }

    private static String infer(String token, JSONObject body) throws Exception {
        HttpURLConnection connection = open(RESOURCE + "/responses", token, body.toString(), "application/json", 55000);
        try {
            int status = connection.getResponseCode();
            if (status != 200) throw new RemoteFailure(status);
            try (BufferedReader lines = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                StringBuilder answer = new StringBuilder();
                StringBuilder data = new StringBuilder();
                long deadline = System.currentTimeMillis() + 75000;
                for (String line; (line = lines.readLine()) != null && System.currentTimeMillis() < deadline;) {
                    if (line.startsWith("data:")) {
                        data.append(line.substring(5).trim());
                        if (data.length() > 1024 * 1024) throw new IOException("Response event exceeds limit");
                    }
                    if (!line.isEmpty() || data.length() == 0) continue;
                    JSONObject event = new JSONObject(data.toString());
                    data.setLength(0);
                    String type = event.optString("type");
                    if ("response.output_text.delta".equals(type)) {
                        answer.append(event.optString("delta"));
                        if (answer.length() > 16000) throw new IOException("Response exceeds limit");
                    } else if ("response.completed".equals(type)) {
                        if (answer.length() == 0) throw new AuthFailure("ChatGPT에서 빈 추천을 반환했습니다.");
                        return answer.toString();
                    } else if ("response.failed".equals(type) || "response.incomplete".equals(type) || "error".equals(type)) {
                        if (event.toString().contains("subscription_sharing_usage_")) throw new RemoteFailure(429);
                        throw new AuthFailure("ChatGPT 추천이 완료되지 않았습니다. 다시 시도해 주세요.");
                    }
                }
                throw new AuthFailure("ChatGPT 응답이 중단됐습니다. 다시 시도해 주세요.");
            }
        } finally {
            connection.disconnect();
        }
    }

    private static JSONObject json(String url, String token, String data, boolean isForm) throws Exception {
        HttpURLConnection request = open(url, token, data,
                isForm ? "application/x-www-form-urlencoded" : "application/json", 12000);
        try {
            int code = request.getResponseCode();
            if (code != 200) throw remoteError(request, code);
            return readJson(request.getInputStream(), 1024 * 1024);
        } finally {
            request.disconnect();
        }
    }

    private JSONObject tokenJson(String formData) throws Exception {
        HttpURLConnection connection = oauthTransport.open(TOKEN);
        try {
            connection.setRequestProperty("Accept-Encoding", "identity");
            prepare(connection, TOKEN, null, formData, "application/x-www-form-urlencoded", 22000);
            int status = connection.getResponseCode();
            if (status < 100) throw new ProtocolException("Missing HTTP status");
            if (status != 200) throw remoteError(connection, status);
            String requestId = safeDiagnosticValue(connection.getHeaderField("x-request-id"), "");
            try {
                return readJson(connection.getInputStream(), 1024 * 1024);
            } catch (JSONException failure) {
                throw new TokenReplyFailure(status, "invalid_token_json", requestId);
            } catch (IOException failure) {
                throw new TokenReplyFailure(status, "response_body_" + networkCode(failure), requestId);
            }
        } finally {
            connection.disconnect();
        }
    }

    private AuthFailure tokenTransportFailure(String stage, Exception failure) {
        String transport = oauthTransport.mode();
        if (failure instanceof TokenReplyFailure) {
            TokenReplyFailure response = (TokenReplyFailure) failure;
            return new AuthFailure("OpenAI가 응답했지만 승인 응답 본문을 읽지 못했습니다.",
                    stage, response.code, response.status, response.requestId, transport);
        }
        String code = networkCode(failure);
        String message;
        switch (code) {
            case "dns_lookup_failed": message = "휴대폰에서 OpenAI 인증 서버 주소를 찾지 못했습니다."; break;
            case "tls_failed": message = "휴대폰에서 OpenAI와 보안 연결을 맺지 못했습니다."; break;
            case "connection_timeout": message = "OpenAI 인증 서버의 응답 시간이 초과됐습니다."; break;
            case "connection_failed": message = "휴대폰에서 OpenAI 인증 서버에 연결하지 못했습니다."; break;
            case "connection_interrupted": message = "OpenAI 인증 응답을 받는 중 연결이 끊겼습니다."; break;
            default: message = "OpenAI 인증 서버의 HTTP 응답을 받지 못했습니다."; break;
        }
        return new AuthFailure(message, stage, code, 0, "", transport);
    }

    private static String networkCode(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            String android = OAuthTransport.networkCode(cause);
            if (!android.isEmpty()) return android;
            if (cause instanceof UnknownHostException) return "dns_lookup_failed";
            if (cause instanceof SSLException || cause instanceof SSLPeerUnverifiedException) return "tls_failed";
            if (cause instanceof SocketTimeoutException) return "connection_timeout";
            if (cause instanceof ConnectException || cause instanceof NoRouteToHostException) return "connection_failed";
            if (cause instanceof EOFException || cause instanceof java.net.SocketException) return "connection_interrupted";
            if (cause instanceof ProtocolException) return "http_protocol_error";
        }
        return "io_error";
    }

    private static JSONObject readJson(InputStream stream, int limit) throws Exception {
        if (stream == null) throw new IOException("Empty response");
        try (InputStream source = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int size; (size = source.read(buffer)) != -1;) {
                if (output.size() + size > limit) throw new IOException("Response exceeds limit");
                output.write(buffer, 0, size);
            }
            String text = output.toString(StandardCharsets.UTF_8.name());
            return new JSONObject(text.startsWith("\ufeff") ? text.substring(1) : text);
        }
    }

    private static RemoteFailure remoteError(HttpURLConnection response, int status) {
        String code = "http_error";
        try {
            JSONObject payload = readJson(response.getErrorStream(), 16 * 1024);
            JSONObject error = payload.optJSONObject("error");
            code = safeDiagnosticValue(error == null ? payload.optString("error") : error.optString("code"), code);
        } catch (Exception ignored) {}
        String requestId = safeDiagnosticValue(response.getHeaderField("x-request-id"), "");
        return new RemoteFailure(status, code, requestId);
    }

    private static String safeDiagnosticValue(String text, String fallback) {
        return text != null && text.matches("[A-Za-z0-9_.-]{1,96}") ? text : fallback;
    }

    private static HttpURLConnection open(String address, String token, String body, String type, int timeout) throws IOException {
        HttpURLConnection request = (HttpURLConnection) new URL(address).openConnection();
        prepare(request, address, token, body, type, timeout);
        return request;
    }

    private static void prepare(HttpURLConnection request, String address, String token, String body, String type,
                                int timeout) throws IOException {
        request.setConnectTimeout(8000);
        request.setReadTimeout(timeout);
        request.setInstanceFollowRedirects(false);
        request.setUseCaches(false);
        request.setRequestProperty("Accept", address.endsWith("/responses") ? "text/event-stream" : "application/json");
        if (token != null) request.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            request.setRequestMethod("POST");
            request.setRequestProperty("Content-Type", type);
            request.setDoOutput(true);
            request.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = request.getOutputStream()) { out.write(bytes); }
            catch (IOException error) { request.disconnect(); throw error; }
        }
    }

    private void browser(String url) {
        browser(url, false);
    }

    private void browser(String url, boolean authorization) {
        activity.runOnUiThread(() -> {
            if (authorization && (cancelled || !url.equals(authorizationUrl))) return;
            try { activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
            catch (ActivityNotFoundException error) {
                stopListener();
                report("error", "로그인 페이지를 열 브라우저가 없습니다.");
            }
        });
    }

    private void report(String state, String message) {
        JSONObject account = accountState(profile());
        try {
            emit.accept(account.put("state", state).put("message", message));
        } catch (Exception error) {
            throw new IllegalStateException(error);
        }
    }

    private JSONObject accountState(JSONObject account) {
        return object("email", account.optString("email"), "connected", account.has("access_token"),
                "sharing", sharing(account), "signingIn", signingIn, "canCopyLink", authorizationUrl != null,
                "canResume", pendingSignIn() != null, "canCopyDiagnostic", !lastDiagnostic.isEmpty());
    }

    private void fail(AuthFailure error) {
        lastDiagnostic = "PedalCue · " + error.stage + " · " + error.code
                + (error.httpStatus > 0 ? " · HTTP " + error.httpStatus : "")
                + (error.transport.isEmpty() ? "" : " · " + error.transport)
                + (error.requestId.isEmpty() ? "" : " · request " + error.requestId);
        report("error", error.getMessage());
    }

    static String explain(Exception error) {
        if (error instanceof RemoteFailure && ((RemoteFailure) error).status == 429) {
            return "ChatGPT에서 사용할 수 있는 구독 사용량을 확인해 주세요.";
        }
        if (error instanceof RemoteFailure && (((RemoteFailure) error).status == 401
                || ((RemoteFailure) error).status == 403)) return "ChatGPT에서 구독 사용 권한을 확인해 주세요.";
        return error instanceof AuthFailure ? error.getMessage() : "ChatGPT에 연결하지 못했습니다.";
    }

    private static String form(String... pairs) {
        StringBuilder form = new StringBuilder();
        for (int i = 0; i < pairs.length; i += 2) {
            if (i > 0) form.append('&');
            try {
                form.append(URLEncoder.encode(pairs[i], "UTF-8")).append('=')
                        .append(URLEncoder.encode(pairs[i + 1], "UTF-8"));
            } catch (java.io.UnsupportedEncodingException error) {
                throw new AssertionError(error);
            }
        }
        return form.toString();
    }

    private static String random() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return encode(bytes);
    }

    private static String encode(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    private static byte[] decode(String text) {
        return Base64.decode(text, Base64.URL_SAFE | Base64.NO_WRAP);
    }

    static JSONObject object(Object... values) {
        JSONObject object = new JSONObject();
        try {
            for (int i = 0; i < values.length; i += 2) object.put((String) values[i], values[i + 1]);
            return object;
        } catch (Exception error) {
            throw new IllegalArgumentException(error);
        }
    }

    private static final class AuthFailure extends IOException {
        final String stage;
        final String code;
        final int httpStatus;
        final String requestId;
        final String transport;

        AuthFailure(String message) { this(message, "inference", "request_failed"); }

        AuthFailure(String message, String stage, String code) {
            this(message, stage, code, 0, "", "");
        }

        AuthFailure(String message, String stage, String code, int httpStatus, String requestId, String transport) {
            super(message);
            this.stage = stage;
            this.code = code;
            this.httpStatus = httpStatus;
            this.requestId = requestId;
            this.transport = transport;
        }
    }

    private static final class TokenReplyFailure extends IOException {
        final int status;
        final String code;
        final String requestId;

        TokenReplyFailure(int status, String code, String requestId) {
            this.status = status;
            this.code = code;
            this.requestId = requestId;
        }
    }

    private static final class RemoteFailure extends IOException {
        final int status;
        final String code;
        final String requestId;

        RemoteFailure(int status) { this(status, "http_error", ""); }

        RemoteFailure(int status, String code, String requestId) {
            super("HTTP " + status);
            this.status = status;
            this.code = code;
            this.requestId = requestId;
        }
    }
}
