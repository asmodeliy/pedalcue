package app.pedalcue;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.OpenableColumns;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity implements BleMidiManager.Listener, UsbMidiManager.Listener {
    private static final int REQ_BLE_PERMS = 1001;
    private static final int REQ_GP5_FIRMWARE = 1002;
    private static final int REQ_FILE_CHOOSER = 1011;
    private static final int REQ_SAVE_TEXT = 1012;
    private static final int REQ_AUDIO = 1013;
    private android.webkit.PermissionRequest pendingAudio;
    private ExtraMidi extraMidi;
    private ValueCallback<Uri[]> pendingFileChooser;
    private byte[] pendingText;
    private static final int BACKGROUND_COLOR = 0xFF0B0E13;

    private WebView webView;
    private BleMidiManager bleMidi;
    private UsbMidiManager usbMidi;
    private Vibrator vibrator;
    private boolean webReady;
    private boolean keyboardVisible;
    private DeckUpdater updater;
    private NamToneClient nam;
    private ChatGptPlan chatGpt;
    private final ExecutorService firmwareWorker = Executors.newSingleThreadExecutor();
    private volatile boolean firmwareBusy;
    private boolean stageScreenAwake;
    private boolean namInstallAwake;
    private AlertDialog firmwareProgress;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        bleMidi = new BleMidiManager(this, this);
        extraMidi = new ExtraMidi(this, event -> emitToJs("midi_ext", event));
        usbMidi = new UsbMidiManager(this, this);
        updater = new DeckUpdater(this, payload -> emitToJs("app_update", payload));
        chatGpt = new ChatGptPlan(this, payload -> emitToJs("chatgpt", payload));
        nam = new NamToneClient(this, chatGpt, payload -> emitToJs("nam", payload));
        vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);

        webView = new WebView(this);
        webView.setBackgroundColor(BACKGROUND_COLOR);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(false);
        ws.setBlockNetworkLoads(true);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(false);
        ws.setBuiltInZoomControls(true);
        ws.setDisplayZoomControls(false);
        webView.setWebChromeClient(new WebChromeClient() {
            // The looper records the guitar coming in over USB.
            @Override
            public void onPermissionRequest(android.webkit.PermissionRequest request) {
                runOnUiThread(() -> {
                    String audio = android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE;
                    if (!java.util.Arrays.asList(request.getResources()).contains(audio)) {
                        request.deny();
                    } else if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{audio});
                    } else {
                        if (pendingAudio != null) pendingAudio.deny();
                        pendingAudio = request;
                        requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, REQ_AUDIO);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFileChooser != null) pendingFileChooser.onReceiveValue(null);
                pendingFileChooser = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                String[] types = params.getAcceptTypes();
                boolean audio = types.length > 0 && types[0].startsWith("audio/");
                intent.setType(audio ? "audio/*" : "*/*");
                try {
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                } catch (ActivityNotFoundException error) {
                    pendingFileChooser = null;
                    return false;
                }
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient());
        webView.addJavascriptInterface(new Bridge(), "GP5Native");
        FrameLayout content = new FrameLayout(this);
        content.setBackgroundColor(BACKGROUND_COLOR);
        content.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= 35) {
            getWindow().setDecorFitsSystemWindows(false);
            content.setOnApplyWindowInsetsListener((view, insets) -> {
                int types = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout();
                int ime = WindowInsets.Type.ime();
                Insets bars = insets.getInsets(types);
                int keyboardBottom = insets.getInsets(ime).bottom;
                int bottom = Math.max(bars.bottom, keyboardBottom);
                view.setPadding(bars.left, bars.top, bars.right, bottom);
                boolean visible = keyboardBottom > bars.bottom;
                if (keyboardVisible != visible) {
                    keyboardVisible = visible;
                    emitToJs("keyboard", new JSONObject(Collections.singletonMap("visible", visible)));
                }
                return new WindowInsets.Builder(insets).setInsets(types | ime, Insets.NONE).build();
            });
        }
        setContentView(content);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
        webView.loadUrl("file:///android_asset/index.html");
        nam.callback(getIntent().getData());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        nam.callback(intent.getData());
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == REQ_FILE_CHOOSER) {
            if (pendingFileChooser != null) {
                Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
                pendingFileChooser.onReceiveValue(uri == null ? null : new Uri[]{uri});
                pendingFileChooser = null;
            }
            return;
        }
        if (request == REQ_SAVE_TEXT) {
            writePendingText(result == RESULT_OK && data != null ? data.getData() : null);
            return;
        }
        if (request == REQ_GP5_FIRMWARE) {
            if (result == RESULT_OK && data != null && data.getData() != null) readFirmware(data.getData());
            return;
        }
        nam.saved(request, result, data);
    }

    private void writePendingText(Uri uri) {
        byte[] bytes = pendingText;
        pendingText = null;
        if (uri == null || bytes == null) return;
        new Thread(() -> {
            String message = "파일을 저장했습니다.";
            try (java.io.OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                out.write(bytes);
            } catch (Exception error) {
                message = "파일을 저장하지 못했습니다.";
            }
            String shown = message;
            runOnUiThread(() -> android.widget.Toast.makeText(this, I18n.text(this, shown), android.widget.Toast.LENGTH_LONG).show());
        }).start();
    }

    private void readFirmware(Uri uri) {
        if (firmwareBusy) return;
        if (!"content".equals(uri.getScheme())) {
            firmwareStatus("error", "Android 파일 선택기에서 .bin 파일을 열어 주세요.");
            return;
        }
        firmwareBusy = true;
        firmwareStatus("busy", "파일 검사 중…");
        firmwareWorker.execute(() -> {
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IOException("펌웨어 파일을 읽을 수 없습니다.");
                Gp5Firmware image = Gp5Firmware.read(input);
                String name = firmwareFileName(uri);
                runOnUiThread(() -> confirmFirmware(image, name));
            } catch (IOException | RuntimeException error) {
                runOnUiThread(() -> finishFirmware("error", "파일 검사 실패 · " + errorMessage(error)));
            }
        });
    }

    private void checkFirmwareUsb() {
        if (firmwareBusy) return;
        int previousDevice = usbMidi.connectedDeviceId();
        firmwareBusy = true;
        usbMidi.disconnect();
        firmwareStatus("busy", "GP-5 USB 연결 확인 중…");
        firmwareWorker.execute(() -> {
            Gp5Firmware.DeviceMode mode;
            try (FirmwareUsb link = FirmwareUsb.open(getApplicationContext())) {
                mode = Gp5Firmware.checkConnection(link);
            } catch (IOException | RuntimeException error) {
                finishUsbCheck("error", errorMessage(error), previousDevice);
                return;
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                finishUsbCheck("error", "USB 연결 확인이 중단됐습니다.", previousDevice);
                return;
            }
            switch (mode) {
                case LOADER:
                    finishUsbCheck("done", "GP-5 업데이트 모드를 확인했습니다. 펌웨어 .bin 파일을 선택할 수 있습니다.", -1);
                    break;
                case NORMAL:
                    finishUsbCheck("check", "GP-5가 일반 모드로 응답했습니다. 전원을 끈 뒤 풋스위치와 PARA를 누른 채 다시 켜세요.", previousDevice);
                    break;
                default:
                    finishUsbCheck("check", "GP-5 USB MIDI 포트는 보이지만 응답이 없습니다. 본체 화면과 연결 상태를 확인하세요.", previousDevice);
            }
        });
    }

    private void finishUsbCheck(String state, String message, int previousDevice) {
        runOnUiThread(() -> {
            finishFirmware(state, message);
            if (!isDestroyed() && previousDevice >= 0) usbMidi.reconnect(previousDevice);
        });
    }

    private String firmwareFileName(Uri uri) {
        try (Cursor files = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (files != null && files.moveToFirst() && files.getString(0) != null) {
                String name = files.getString(0).replaceAll("\\p{C}", " ");
                return name.substring(0, Math.min(name.length(), 120));
            }
        } catch (RuntimeException ignored) { }
        return "GP-5 펌웨어";
    }

    private void confirmFirmware(Gp5Firmware image, String name) {
        if (isFinishing() || isDestroyed()) return;
        firmwareStatus("busy", "GP-5 파일 검사 통과 · " + name);
        String message = name + "\n" + image.sectionNames() + "\nSHA-256 " + image.digestPrefix()
                + "…\n\nGP-5 한 대를 업데이트 모드로 USB에 연결하세요. 설치 중에는 앱을 열어 두고 USB와 전원을 유지하세요."
                + (image.replacesPresets() ? "\n\n이 파일에는 모델과 공장 프리셋도 들어 있습니다. 현재 프리셋을 먼저 백업하세요." : "");
        new AlertDialog.Builder(this)
                .setTitle(I18n.text(this, "GP-5 펌웨어 설치 · 베타"))
                .setMessage(I18n.text(this, message))
                .setNegativeButton(I18n.text(this, "취소"), (dialog, which) -> finishFirmware("idle", "설치를 취소했습니다."))
                .setOnCancelListener(dialog -> finishFirmware("idle", "설치를 취소했습니다."))
                .setPositiveButton(I18n.text(this, "USB로 설치"), (dialog, which) -> writeFirmware(image))
                .show();
    }

    private void writeFirmware(Gp5Firmware image) {
        usbMidi.disconnect();
        bleMidi.setSuspended(true);
        refreshKeepScreenOn();
        firmwareProgress = new AlertDialog.Builder(this)
                .setTitle(I18n.text(this, "GP-5 펌웨어 설치 중"))
                .setMessage(I18n.text(this, "업데이트 모드를 확인하고 있습니다."))
                .setCancelable(false)
                .show();
        firmwareStatus("busy", "GP-5 업데이트 모드 확인 중…");
        firmwareWorker.execute(() -> {
            try (FirmwareUsb link = FirmwareUsb.open(getApplicationContext())) {
                boolean confirmed = image.write(link, (name, percent) -> firmwareStatus("busy", name + " · " + percent + "%"), Thread::sleep);
                String message = confirmed ? "GP-5가 설치 완료를 확인했습니다. 본체 재부팅을 확인하세요."
                        : "전송을 마쳤습니다. 마지막 응답이 오지 않아 본체 재부팅 확인이 필요합니다.";
                runOnUiThread(() -> finishFirmware(confirmed ? "done" : "check", message));
            } catch (IOException | RuntimeException error) {
                runOnUiThread(() -> finishFirmware("error", errorMessage(error)));
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                runOnUiThread(() -> finishFirmware("error", "설치가 중단됐습니다. GP-5 업데이트 모드에서 다시 설치하세요."));
            }
        });
    }

    private void finishFirmware(String state, String message) {
        firmwareBusy = false;
        if (isDestroyed()) return;
        bleMidi.setSuspended(usbMidi.connectedDeviceId() >= 0);
        if (firmwareProgress != null) {
            firmwareProgress.dismiss();
            firmwareProgress = null;
        }
        refreshKeepScreenOn();
        firmwareStatus(state, message);
        usbMidi.scanDevices();
    }

    private void firmwareStatus(String state, String message) {
        if ("busy".equals(state)) runOnUiThread(() -> {
            if (firmwareProgress != null && !isDestroyed()) {
                firmwareProgress.setMessage(I18n.text(this, message + "\n\nUSB와 전원을 유지하세요."));
            }
        });
        JSONObject payload = new JSONObject();
        try { payload.put("state", state).put("message", message); } catch (Exception ignored) { }
        emitToJs("pedal_firmware", payload);
    }

    private static String errorMessage(Exception error) {
        return error.getMessage() == null ? "USB 연결과 본체 화면을 확인하세요." : error.getMessage();
    }

    private void refreshKeepScreenOn() {
        if (stageScreenAwake || namInstallAwake || firmwareBusy) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    public void onBackPressed() {
        navigateBack();
    }

    private void navigateBack() {
        if (firmwareBusy) return;
        webView.evaluateJavascript("Boolean(window.__gp5Back && window.__gp5Back())", handled -> {
            if (!"true".equals(handled) && !isFinishing() && !moveTaskToBack(false)) finish();
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        chatGpt.setForeground(true);
        updater.resumed();
        if (!firmwareBusy && webReady) {
            usbMidi.scanDevices();
            if (checkBlePermissions()) bleMidi.autoConnect();
        }
    }

    @Override
    protected void onPause() {
        chatGpt.setForeground(false);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (firmwareProgress != null) {
            firmwareProgress.dismiss();
            firmwareProgress = null;
        }
        webReady = false;
        if (bleMidi != null) bleMidi.destroy();
        if (usbMidi != null) usbMidi.destroy();
        updater.close();
        nam.close();
        chatGpt.close();
        firmwareWorker.shutdown();
        super.onDestroy();
    }

    private String[] requiredPermissions() {
        if (Build.VERSION.SDK_INT >= 31) {
            return new String[]{
                    Manifest.permission.BLUETOOTH_SCAN,
                    Manifest.permission.BLUETOOTH_CONNECT
            };
        }
        return new String[]{
                Manifest.permission.ACCESS_FINE_LOCATION
        };
    }

    private boolean checkBlePermissions() {
        for (String p : requiredPermissions()) {
            if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                return false;
            }
        }
        return true;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_AUDIO && pendingAudio != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingAudio.grant(new String[]{android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            } else {
                pendingAudio.deny();
            }
            pendingAudio = null;
        }
        if (requestCode == REQ_BLE_PERMS) {
            boolean ok = checkBlePermissions();
            if (ok) bleMidi.autoConnect();
            JSONObject obj = new JSONObject();
            try { obj.put("granted", ok); } catch (Throwable ignored) {}
            emitToJs("permissions", obj);
        }
    }

    @Override
    public void onBleEvent(String type, JSONObject payload) {
        emitToJs(type, payload);
    }

    @Override
    public void onUsbEvent(String type, JSONObject payload) {
        emitToJs(type, payload);
        if ("usb_ready".equals(type)) bleMidi.setSuspended(true);
        if ("usb_disconnected".equals(type) && webReady && !firmwareBusy && !isDestroyed()) bleMidi.setSuspended(false);
    }

    private void emitToJs(String type, JSONObject payload) {
        final String js = "window.__gp5NativeEvent && window.__gp5NativeEvent("
                + JSONObject.quote(type) + ","
                + (payload != null ? payload.toString() : "{}")
                + ");";
        runOnUiThread(() -> {
            if (webReady && webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    public class Bridge {
        @JavascriptInterface
        public void setLanguage(String code) {
            getSharedPreferences("ui", MODE_PRIVATE).edit().putString("language", code).apply();
        }

        @JavascriptInterface
        public void saveTextFile(String name, String text) {
            saveBytes(name, text.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }

        @JavascriptInterface
        public void saveBase64File(String name, String data) {
            saveBytes(name, android.util.Base64.decode(data, android.util.Base64.DEFAULT));
        }

        @JavascriptInterface
        public String midiList() { return extraMidi.list(); }

        @JavascriptInterface
        public void midiOpen(int id) { extraMidi.open(id); }

        @JavascriptInterface
        public void midiSend(int id, String hex) { extraMidi.send(id, hex); }

        private void saveBytes(String name, byte[] bytes) {
            runOnUiThread(() -> {
                pendingText = bytes;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("application/octet-stream");
                intent.putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(intent, REQ_SAVE_TEXT);
                } catch (ActivityNotFoundException error) {
                    pendingText = null;
                }
            });
        }

        @JavascriptInterface
        public void setNamInstallAwake(boolean enabled) {
            runOnUiThread(() -> {
                namInstallAwake = enabled;
                refreshKeepScreenOn();
            });
        }

        @JavascriptInterface
        public void setStageScreenAwake(boolean enabled) {
            runOnUiThread(() -> {
                stageScreenAwake = enabled;
                refreshKeepScreenOn();
            });
        }

        @JavascriptInterface
        public String chatGptAccount() {
            return chatGpt.account();
        }

        @JavascriptInterface
        public void connectChatGpt(boolean newAccount) {
            chatGpt.signIn(newAccount);
        }

        @JavascriptInterface
        public void cancelChatGptSignIn() {
            chatGpt.cancelSignIn();
        }

        @JavascriptInterface
        public void copyChatGptSignInLink() {
            chatGpt.copySignInLink();
        }

        @JavascriptInterface
        public void copyChatGptDiagnostic() {
            chatGpt.copyDiagnostic();
        }

        @JavascriptInterface
        public void checkChatGptConnection() {
            chatGpt.checkConnection();
        }

        @JavascriptInterface
        public void disconnectChatGpt() {
            chatGpt.signOut();
        }

        @JavascriptInterface
        public void openChatGptUsage() {
            chatGpt.openUsage();
        }

        @JavascriptInterface
        public boolean hasGitHubUpdateToken() {
            return updater.hasGitHubToken();
        }

        @JavascriptInterface
        public void setGitHubUpdateToken(String token) {
            updater.saveGitHubToken(token);
        }

        @JavascriptInterface
        public void clearGitHubUpdateToken() {
            updater.clearGitHubToken();
        }

        @JavascriptInterface
        public void openReleasePage() {
            updater.openReleasePage();
        }

        @JavascriptInterface
        public String namAccount() {
            return nam.account();
        }

        @JavascriptInterface
        public void connectNam(String clientId) {
            nam.connect(clientId);
        }

        @JavascriptInterface
        public void disconnectNam() {
            nam.disconnect();
        }

        @JavascriptInterface
        public void openNamSettings() {
            nam.openSettings();
        }

        @JavascriptInterface
        public void openNamTone(String url) {
            nam.openTone(url);
        }

        @JavascriptInterface
        public void findNam(int id, String payload, int architecture) {
            nam.find(id, payload, architecture);
        }

        @JavascriptInterface
        public void browseTones(int id, String keywords, long toneId, int page, int architecture) {
            nam.browse(id, keywords, toneId, page, architecture);
        }

        @JavascriptInterface
        public void openToneCatalog() {
            nam.openCatalog();
        }

        @JavascriptInterface
        public void listNamModels(int id, long toneId, int architecture) {
            nam.models(id, toneId, architecture);
        }

        @JavascriptInterface
        public void downloadNam(int id, long modelId, int architecture) {
            nam.download(id, modelId, architecture);
        }

        @JavascriptInterface
        public void downloadNamForInstall(int id, long modelId) {
            nam.downloadForInstall(id, modelId);
        }

        @JavascriptInterface
        public String namInstallChunk(int id, int offset) {
            return nam.installChunk(id, offset);
        }

        @JavascriptInterface
        public void releaseNamInstall(int id) {
            nam.releaseInstall(id);
        }

        @JavascriptInterface
        public String namWorkerSource() {
            try (InputStream input = getAssets().open("nam-converter-worker.js")) {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
                return output.toString(StandardCharsets.UTF_8.name());
            } catch (IOException error) {
                return "";
            }
        }

        @JavascriptInterface
        public void onDeckReady() {
            runOnUiThread(() -> {
                webReady = true;
                usbMidi.scanDevices();
                if (checkBlePermissions()) bleMidi.autoConnect();
                updater.check(false);
            });
        }

        @JavascriptInterface
        public void checkForUpdate() {
            updater.check(true);
        }

        @JavascriptInterface
        public void installUpdate() {
            if (!firmwareBusy) updater.install();
        }

        @JavascriptInterface
        public void checkGp5FirmwareUsb() {
            runOnUiThread(MainActivity.this::checkFirmwareUsb);
        }

        @JavascriptInterface
        public void pickGp5Firmware() {
            runOnUiThread(() -> {
                if (firmwareBusy) return;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try {
                    startActivityForResult(picker, REQ_GP5_FIRMWARE);
                } catch (RuntimeException error) {
                    firmwareStatus("error", "Android 파일 선택기를 열 수 없습니다.");
                }
            });
        }

        @JavascriptInterface
        public String readAsset(String filename) {
            try (InputStream is = getAssets().open(filename);
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = is.read(buf)) > 0) {
                    bos.write(buf, 0, n);
                }
                return bos.toString(StandardCharsets.UTF_8.name());
            } catch (Throwable e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean hasBlePermissions() {
            return checkBlePermissions();
        }

        @JavascriptInterface
        public void requestBlePermissions() {
            List<String> missing = new ArrayList<>();
            for (String p : requiredPermissions()) {
                if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                    missing.add(p);
                }
            }
            if (missing.isEmpty()) {
                JSONObject obj = new JSONObject();
                try { obj.put("granted", true); } catch (Throwable ignored) {}
                emitToJs("permissions", obj);
            } else {
                runOnUiThread(() -> requestPermissions(missing.toArray(new String[0]), REQ_BLE_PERMS));
            }
        }

        @JavascriptInterface
        public void startBleScan() {
            if (!checkBlePermissions()) {
                requestBlePermissions();
                return;
            }
            runOnUiThread(bleMidi::startScan);
        }

        @JavascriptInterface
        public void stopBleScan() {
            runOnUiThread(bleMidi::stopScan);
        }

        @JavascriptInterface
        public void connectBle(String mac) {
            if (!checkBlePermissions()) {
                requestBlePermissions();
                return;
            }
            runOnUiThread(() -> bleMidi.connect(mac));
        }

        @JavascriptInterface
        public void disconnectBle() {
            runOnUiThread(bleMidi::disconnect);
        }

        @JavascriptInterface
        public void retryBleMidiProtocol() {
            runOnUiThread(bleMidi::retryMidiProtocol);
        }

        @JavascriptInterface
        public void confirmBleMidiProtocol() {
            runOnUiThread(bleMidi::confirmMidiProtocol);
        }

        @JavascriptInterface
        public String getLastDeviceJson() {
            return bleMidi.getLastDeviceJson();
        }

        @JavascriptInterface
        public void setAutoReconnect(boolean enabled) {
            runOnUiThread(() -> {
                bleMidi.setAutoReconnect(enabled);
                if (enabled && checkBlePermissions()) bleMidi.autoConnect();
            });
        }

        @JavascriptInterface
        public boolean getAutoReconnect() {
            return bleMidi.getAutoReconnect();
        }

        @JavascriptInterface
        public void sendBleHex(String hex) {
            if (!firmwareBusy) bleMidi.sendHex(hex);
        }

        @JavascriptInterface
        public boolean sendBleBatch(String hexPackets) {
            return !firmwareBusy && bleMidi.sendBatch(hexPackets);
        }

        @JavascriptInterface
        public void scanUsbMidi() {
            runOnUiThread(() -> { if (!firmwareBusy) usbMidi.scanDevices(); });
        }

        @JavascriptInterface
        public void connectUsbById(int deviceId) {
            runOnUiThread(() -> { if (!firmwareBusy) usbMidi.reconnect(deviceId); });
        }

        @JavascriptInterface
        public void connectUsbMidi(int index) {
            runOnUiThread(() -> { if (!firmwareBusy) usbMidi.connect(index); });
        }

        @JavascriptInterface
        public void disconnectUsbMidi() {
            runOnUiThread(() -> { if (!firmwareBusy) usbMidi.disconnect(); });
        }

        @JavascriptInterface
        public boolean sendUsbHex(String hex) {
            return !firmwareBusy && usbMidi.sendHex(hex);
        }

        @JavascriptInterface
        public void vibrate(int ms) {
            if (vibrator != null && vibrator.hasVibrator()) {
                vibrator.vibrate(VibrationEffect.createOneShot(Math.max(5, Math.min(ms, 80)), VibrationEffect.DEFAULT_AMPLITUDE));
            }
        }
    }
}
