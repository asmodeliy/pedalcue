package app.pedalcue;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothStatusCodes;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Low-latency BLE MIDI manager tailored for Valeton GP-5 (MVSilicon BP10xx).
 * GATT and scan state run on the main looper. The MIDI transmit queue has its own handler.
 */
@SuppressLint("MissingPermission")
public class BleMidiManager {
    public static final UUID BLE_MIDI_SERVICE_UUID = UUID.fromString("03b80e5a-ede8-4b33-a751-6ce34ec4c700");
    public static final UUID BLE_MIDI_CHAR_UUID = UUID.fromString("7772e5db-3868-4112-a1a9-f2669d106bf3");
    public static final UUID CCCD_UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    private static final String PREFS = "pedalcue_ble";
    private static final String KEY_LAST_MAC = "last_mac";
    private static final String KEY_LAST_NAME = "last_name";
    private static final String KEY_AUTO_RECONNECT = "auto_reconnect";
    private static final long TX_PACING_MS = 18L;
    private static final long SCAN_WINDOW_MS = 10000L;
    private static final long AUTO_SCAN_SPACING_MS = 7000L;
    private static final long CONNECTION_TIMEOUT_MS = 10000L;
    private static final int MAX_TX_ATTEMPTS = 12;
    private static final int MAX_QUEUED_PACKETS = 128;
    private static final long SAME_NAME_GRACE_MS = 1250L;
    private static final char[] HEX_DIGITS = "0123456789ABCDEF".toCharArray();
    private static final String TAG = "PedalBle";

    public interface Listener {
        void onBleEvent(String type, JSONObject payload);
    }

    private final Context ctx;
    private final Listener listener;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final HandlerThread txThread;
    private final Handler txHandler;
    private final ArrayDeque<byte[]> txQueue = new ArrayDeque<>();
    private final Runnable transmitNext = this::drainTx;
    private final Runnable scanTimeout = this::finishScan;
    private final Runnable sameNameTimeout = this::finishScan;
    private final Runnable reconnect = this::scanToReconnect;
    private final Map<String, String> scanNames = new HashMap<>();
    private BluetoothLeScanner scanner;
    private ScanCallback activeScan;
    private boolean recoveryScan;
    private ScanResult alternativeGp5;
    private boolean sameNamePending;
    private long lastAutoScan = -AUTO_SCAN_SPACING_MS;
    private boolean retryScheduled;
    private int retryStep;
    private boolean suspended;
    private boolean userDisconnected;

    private volatile BluetoothGatt gatt;
    private final Runnable connectionTimeout = () -> failConnection(gatt, "MIDI 연결 시간 초과");
    private final Runnable mtuTimeout = () -> {
        BluetoothGatt current = gatt;
        if (current != null && !this.discovering && this.midiChar == null) discoverServices(current);
    };
    private volatile BluetoothGattCharacteristic midiChar;
    private volatile boolean ready;
    private volatile boolean autoReconnect;
    private boolean txDraining;
    private int txAttempts;
    private int currentMtu = 23;
    private boolean discovering;
    private String targetMac = "";
    private String targetName = "";

    private final BluetoothGattCallback gattCallback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (g != gatt) return;
            if (status != BluetoothGatt.GATT_SUCCESS || newState == BluetoothProfile.STATE_DISCONNECTED) {
                failConnection(g, "GATT " + status);
            } else if (newState == BluetoothProfile.STATE_CONNECTED) {
                emit("ble_status", json("state", "connected", "mac", targetMac, "name", targetName));
                try {
                    g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH);
                    // The open firmware ("ron-p5") processes BLE-MIDI in 20-byte values at the default ATT MTU.
                    if (!targetName.toLowerCase(Locale.ROOT).startsWith("ron-p5") && g.requestMtu(517)) {
                        // Some phones omit the MTU callback. The default 20-byte payload still works.
                        mainHandler.postDelayed(mtuTimeout, 1500L);
                        return;
                    }
                    discoverServices(g);
                } catch (RuntimeException failure) {
                    failConnection(g, "MIDI 서비스 탐색 요청 실패");
                }
            }
        }

        @Override
        public void onMtuChanged(BluetoothGatt g, int mtu, int status) {
            if (g != gatt || midiChar != null) return;
            if (status == BluetoothGatt.GATT_SUCCESS) currentMtu = mtu;
            discoverServices(g);
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (g != gatt || midiChar != null) return;
            if (status != BluetoothGatt.GATT_SUCCESS) {
                failConnection(g, "MIDI 서비스 탐색 실패 (" + status + ")");
                return;
            }
            BluetoothGattService service = g.getService(BLE_MIDI_SERVICE_UUID);
            BluetoothGattCharacteristic characteristic = service == null ? null : service.getCharacteristic(BLE_MIDI_CHAR_UUID);
            BluetoothGattDescriptor descriptor = characteristic == null ? null : characteristic.getDescriptor(CCCD_UUID);
            try {
                if (descriptor == null || !g.setCharacteristicNotification(characteristic, true)) {
                    failConnection(g, "MIDI 알림 특성을 읽지 못했습니다.");
                    return;
                }
                midiChar = characteristic;
                boolean started;
                if (Build.VERSION.SDK_INT >= 33) {
                    started = g.writeDescriptor(descriptor, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) == BluetoothStatusCodes.SUCCESS;
                } else {
                    descriptor.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                    started = g.writeDescriptor(descriptor);
                }
                if (!started) failConnection(g, "MIDI 알림 설정을 시작하지 못했습니다.");
            } catch (RuntimeException failure) {
                failConnection(g, "MIDI 알림 설정 실패");
            }
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor descriptor, int status) {
            if (g != gatt || ready || !CCCD_UUID.equals(descriptor.getUuid())) return;
            if (status != BluetoothGatt.GATT_SUCCESS) {
                failConnection(g, "MIDI 알림 설정 실패 (" + status + ")");
                return;
            }
            mainHandler.removeCallbacks(connectionTimeout);
            saveLastDevice(targetMac, targetName);
            ready = true;
            Log.i(TAG, "MIDI ready");
            emit("ble_ready", json("mac", targetMac, "name", targetName, "mtu", currentMtu));
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic ch, byte[] value) {
            deliverMidi(g, ch, value);
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic ch) {
            if (Build.VERSION.SDK_INT < 33) deliverMidi(g, ch, ch.getValue());
        }
    };

    public BleMidiManager(Context ctx, Listener listener) {
        this.ctx = ctx.getApplicationContext();
        this.listener = listener;
        this.autoReconnect = preferences().getBoolean(KEY_AUTO_RECONNECT, true);
        this.txThread = new HandlerThread("gp5-ble-tx");
        this.txThread.start();
        this.txHandler = new Handler(txThread.getLooper());
    }

    private BluetoothAdapter adapter() {
        BluetoothManager bm = (BluetoothManager) ctx.getSystemService(Context.BLUETOOTH_SERVICE);
        return bm != null ? bm.getAdapter() : null;
    }

    private SharedPreferences preferences() {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private boolean shouldReconnect() {
        return autoReconnect && !userDisconnected && !suspended;
    }

    public void autoConnect() {
        if (!shouldReconnect() || gatt != null || activeScan != null || retryScheduled) return;
        targetMac = preferences().getString(KEY_LAST_MAC, "");
        targetName = preferences().getString(KEY_LAST_NAME, "");
        scheduleReconnect("GP-5 검색");
    }

    public void startScan() {
        if (suspended || activeScan != null) return;
        startScan(false);
    }

    private void scanToReconnect() {
        retryScheduled = false;
        if (!shouldReconnect() || gatt != null || activeScan != null) return;
        startScan(true);
    }

    private void startScan(boolean automatic) {
        BluetoothAdapter ad = adapter();
        try {
            if (ad == null || !ad.isEnabled()) {
                scanFailed(automatic, "휴대폰 블루투스를 켜면 GP-5를 다시 찾습니다.");
                return;
            }
            scanner = ad.getBluetoothLeScanner();
            if (scanner == null) {
                scanFailed(automatic, "BLE 스캐너를 사용할 수 없습니다.");
                return;
            }
            recoveryScan = automatic;
            alternativeGp5 = null;
            scanNames.clear();
            activeScan = new ScanCallback() {
                @Override
                public void onScanResult(int callbackType, ScanResult result) {
                    mainHandler.post(() -> { if (this == activeScan) reportDevice(result); });
                }

                @Override
                public void onScanFailed(int code) {
                    mainHandler.post(() -> {
                        if (this == activeScan) scanFailed(automatic, "BLE 검색 실패 (" + code + ")");
                    });
                }
            };
            ScanSettings settings = new ScanSettings.Builder()
                    .setScanMode(automatic && retryStep > 3 ? ScanSettings.SCAN_MODE_BALANCED : ScanSettings.SCAN_MODE_LOW_LATENCY)
                    .build();
            List<ScanFilter> filters = new ArrayList<>();
            filters.add(new ScanFilter.Builder().setServiceUuid(new ParcelUuid(BLE_MIDI_SERVICE_UUID)).build());
            for (String name : new String[]{"ron-p5 GP-5", "GP-5", "GP5", "Valeton GP-5"}) {
                filters.add(new ScanFilter.Builder().setDeviceName(name).build());
            }
            if (BluetoothAdapter.checkBluetoothAddress(targetMac)) {
                filters.add(new ScanFilter.Builder().setDeviceAddress(targetMac).build());
            }
            if (automatic) lastAutoScan = SystemClock.elapsedRealtime();
            // Filtered recovery scans can continue with the Galaxy screen off.
            scanner.startScan(automatic ? filters : null, settings, activeScan);
            emit("ble_scan_state", json("scanning", true));
            mainHandler.postDelayed(scanTimeout, SCAN_WINDOW_MS);
        } catch (RuntimeException failure) {
            scanFailed(automatic, "BLE 검색을 시작하지 못했습니다.");
        }
    }

    private void scanFailed(boolean automatic, String reason) {
        endScan();
        if (automatic) scheduleReconnect(reason);
        else {
            emit("ble_error", json("message", reason));
            autoConnect();
        }
    }

    private void finishScan() {
        ScanResult alternative = recoveryScan ? alternativeGp5 : null;
        boolean automatic = recoveryScan;
        endScan();
        if (automatic && !shouldReconnect()) return;
        if (alternative != null) openGatt(alternative.getDevice(), scanNames.getOrDefault(alternative.getDevice().getAddress(), ""));
        else if (automatic) scheduleReconnect("GP-5 검색 대기");
        else autoConnect();
    }

    public void stopScan() {
        if (activeScan == null || recoveryScan) return;
        endScan();
        autoConnect();
    }

    private void endScan() {
        mainHandler.removeCallbacks(scanTimeout);
        mainHandler.removeCallbacks(sameNameTimeout);
        ScanCallback callback = activeScan;
        BluetoothLeScanner current = scanner;
        activeScan = null;
        scanner = null;
        alternativeGp5 = null;
        sameNamePending = false;
        if (callback != null && current != null) {
            try { current.stopScan(callback); } catch (RuntimeException ignored) {}
            emit("ble_scan_state", json("scanning", false));
        }
    }

    private static String scanName(ScanResult result) {
        String advertised = result.getScanRecord() == null ? null : result.getScanRecord().getDeviceName();
        if (advertised != null && !advertised.isEmpty()) return advertised;
        String cached = result.getDevice().getName();
        return cached == null ? "" : cached;
    }

    private void reportDevice(ScanResult result) {
        if (result == null || result.getDevice() == null) return;
        try {
            String address = result.getDevice().getAddress();
            String name = scanName(result);
            String lower = name.toLowerCase(Locale.ROOT);
            boolean known = address.equals(targetMac);
            List<ParcelUuid> services = result.getScanRecord() == null ? null : result.getScanRecord().getServiceUuids();
            boolean midi = services != null && services.contains(new ParcelUuid(BLE_MIDI_SERVICE_UUID));
            boolean namedGp5 = lower.equals("ron-p5") || lower.matches(".*\\bgp-?5\\b.*");
            if (!known && !namedGp5 && !midi) return;
            if (!name.equals(scanNames.put(address, name))) {
                emit("ble_device", json("mac", address, "name", name.isEmpty() ? "BLE MIDI" : name,
                        "rssi", result.getRssi(), "hasMidiUuid", midi));
            }
            if (!recoveryScan || !shouldReconnect()) return;
            if (known || targetMac.isEmpty() && namedGp5) {
                endScan();
                openGatt(result.getDevice(), name);
            } else if (namedGp5 && !name.isEmpty() && name.equalsIgnoreCase(targetName)) {
                alternativeGp5 = result;
                if (!sameNamePending) {
                    sameNamePending = true;
                    mainHandler.postDelayed(sameNameTimeout, SAME_NAME_GRACE_MS);
                }
            }
        } catch (RuntimeException failure) {
            scanFailed(recoveryScan, "GP-5 검색 결과를 읽지 못했습니다.");
        }
    }

    public void connect(String mac) {
        if (!BluetoothAdapter.checkBluetoothAddress(mac) || suspended) return;
        endScan();
        cancelReconnect();
        closeGatt();
        userDisconnected = false;
        retryStep = 0;
        targetMac = mac;
        String savedName = mac.equals(preferences().getString(KEY_LAST_MAC, "")) ? preferences().getString(KEY_LAST_NAME, "") : "";
        targetName = scanNames.getOrDefault(mac, savedName);
        try {
            BluetoothAdapter current = adapter();
            if (current == null || !current.isEnabled()) {
                failConnection(null, "휴대폰 블루투스가 꺼져 있습니다.");
                return;
            }
            openGatt(current.getRemoteDevice(mac), targetName);
        } catch (RuntimeException failure) {
            failConnection(null, "GP-5에 연결할 수 없습니다.");
        }
    }

    private void openGatt(BluetoothDevice device, String name) {
        targetMac = device.getAddress();
        try {
            String knownName = name.isEmpty() ? device.getName() : name;
            targetName = knownName == null || knownName.isEmpty() ? "GP-5" : knownName;
            currentMtu = 23;
            emit("ble_status", json("state", "connecting", "mac", targetMac, "name", targetName));
            gatt = device.connectGatt(ctx, false, gattCallback, BluetoothDevice.TRANSPORT_LE,
                    BluetoothDevice.PHY_LE_1M_MASK, mainHandler);
            if (gatt == null) failConnection(null, "GATT 연결을 시작하지 못했습니다.");
            else mainHandler.postDelayed(connectionTimeout, CONNECTION_TIMEOUT_MS);
        } catch (RuntimeException failure) {
            failConnection(gatt, "GATT 연결 요청 실패");
        }
    }

    private void discoverServices(BluetoothGatt g) {
        mainHandler.removeCallbacks(mtuTimeout);
        if (discovering) return;
        discovering = true;
        try {
            if (!g.discoverServices()) failConnection(g, "MIDI 서비스 탐색을 시작하지 못했습니다.");
        } catch (RuntimeException failure) {
            failConnection(g, "MIDI 서비스 탐색 실패");
        }
    }

    private void deliverMidi(BluetoothGatt g, BluetoothGattCharacteristic ch, byte[] value) {
        if (g == gatt && ready && ch.getUuid().equals(BLE_MIDI_CHAR_UUID) && value != null && value.length > 0) {
            emit("ble_rx", json("hex", bytesToHex(value), "len", value.length));
        }
    }

    private void failConnection(BluetoothGatt expected, String reason) {
        if (expected != gatt) return;
        Log.i(TAG, reason);
        closeGatt();
        if (shouldReconnect()) scheduleReconnect(reason);
        else emit("ble_disconnected", json("user", false, "reason", reason));
    }

    public void retryMidiProtocol() {
        if (ready && shouldReconnect()) failConnection(gatt, "펌웨어 확인 응답 시간 초과");
    }

    public void confirmMidiProtocol() {
        if (ready) retryStep = 0;
    }

    private void scheduleReconnect(String reason) {
        if (!shouldReconnect() || retryScheduled) return;
        long delay = retryStep == 0 ? 0L : retryStep < 3 ? 1000L : retryStep < 6 ? 3500L : 7500L;
        delay = Math.max(delay, AUTO_SCAN_SPACING_MS - (SystemClock.elapsedRealtime() - lastAutoScan));
        retryStep = Math.min(retryStep + 1, 6);
        retryScheduled = true;
        Log.i(TAG, "Searching after " + delay + " ms");
        emit("ble_reconnecting", json("delayMs", delay, "reason", reason));
        mainHandler.postDelayed(reconnect, delay);
    }

    private void cancelReconnect() {
        retryScheduled = false;
        mainHandler.removeCallbacks(reconnect);
    }

    private void closeGatt() {
        mainHandler.removeCallbacks(mtuTimeout);
        mainHandler.removeCallbacks(connectionTimeout);
        BluetoothGatt previous = gatt;
        gatt = null;
        ready = false;
        midiChar = null;
        discovering = false;
        resetTx();
        if (previous != null) {
            try { previous.disconnect(); } catch (RuntimeException ignored) {}
            try { previous.close(); } catch (RuntimeException ignored) {}
        }
    }

    public void disconnect() {
        userDisconnected = true;
        cancelReconnect();
        endScan();
        closeGatt();
        emit("ble_disconnected", json("user", true));
    }

    public void setSuspended(boolean value) {
        if (suspended == value) return;
        suspended = value;
        if (value) {
            cancelReconnect();
            endScan();
            closeGatt();
            emit("ble_disconnected", json("user", false));
        } else autoConnect();
    }

    public void setAutoReconnect(boolean enabled) {
        autoReconnect = enabled;
        preferences().edit().putBoolean(KEY_AUTO_RECONNECT, enabled).apply();
        if (enabled) {
            userDisconnected = false;
            retryStep = 0;
        } else {
            cancelReconnect();
            if (recoveryScan) endScan();
        }
    }

    public boolean getAutoReconnect() {
        return autoReconnect;
    }

    public void sendHex(String hex) {
        byte[] bytes = hexToBytes(hex);
        if (bytes.length != 0) enqueuePackets(Collections.singletonList(bytes));
    }

    public boolean sendBatch(String hexPackets) {
        if (hexPackets == null || hexPackets.isEmpty() || hexPackets.length() > 1312) return false;
        List<byte[]> packets = new ArrayList<>();
        for (String hex : hexPackets.split(" ", -1)) {
            if (hex.length() < 4 || hex.length() > 40 || (hex.length() & 1) != 0) return false;
            byte[] packet = hexToBytes(hex);
            if (packet.length * 2 != hex.length()) return false;
            packets.add(packet);
        }
        return enqueuePackets(packets);
    }

    private boolean enqueuePackets(List<byte[]> packets) {
        synchronized (txQueue) {
            if (!ready || gatt == null || midiChar == null) return false;
            // Only replace a consecutive unsent master-volume CC. Never overtake
            // a preset change, CTL gesture, other channel or SysEx fragment.
            if (packets.size() == 1 && BleControl.isVolumePair(txQueue.peekLast(), packets.get(0))) {
                txQueue.removeLast();
            } else if (txQueue.size() + packets.size() > MAX_QUEUED_PACKETS) return false;
            txQueue.addAll(packets);
            if (!txDraining) {
                txDraining = true;
                txHandler.post(transmitNext);
            }
            return true;
        }
    }

    private void resetTx() {
        synchronized (txQueue) {
            txHandler.removeCallbacks(transmitNext);
            txQueue.clear();
            txDraining = false;
            txAttempts = 0;
        }
    }

    private void drainTx() {
        synchronized (txQueue) {
            BluetoothGatt connection = gatt;
            BluetoothGattCharacteristic characteristic = midiChar;
            byte[] packet = txQueue.peekFirst();
            if (packet == null || !ready || connection == null || characteristic == null) {
                txDraining = false;
                return;
            }
            boolean queued = false;
            try {
                if (Build.VERSION.SDK_INT >= 33) {
                    queued = connection.writeCharacteristic(characteristic, packet,
                            BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE) == BluetoothStatusCodes.SUCCESS;
                } else {
                    characteristic.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
                    characteristic.setValue(packet);
                    queued = connection.writeCharacteristic(characteristic);
                }
            } catch (RuntimeException ignored) {}
            if (queued) {
                txQueue.removeFirst();
                txAttempts = 0;
            } else if (++txAttempts >= MAX_TX_ATTEMPTS) {
                txQueue.clear();
                txDraining = false;
                mainHandler.post(() -> failConnection(connection, "MIDI 전송 응답 실패"));
                return;
            }
            txHandler.postDelayed(transmitNext, TX_PACING_MS + Math.min(96L, 12L * txAttempts));
        }
    }

    public String getLastDeviceJson() {
        SharedPreferences sp = preferences();
        JSONObject obj = new JSONObject();
        try {
            obj.put("mac", sp.getString(KEY_LAST_MAC, ""));
            obj.put("name", sp.getString(KEY_LAST_NAME, ""));
        } catch (Throwable ignored) {}
        return obj.toString();
    }

    private void saveLastDevice(String mac, String name) {
        preferences().edit()
                .putString(KEY_LAST_MAC, mac)
                .putString(KEY_LAST_NAME, name)
                .apply();
    }

    public void destroy() {
        disconnect();
        txThread.quitSafely();
    }

    private void emit(String type, JSONObject payload) {
        if (listener != null) listener.onBleEvent(type, payload);
    }

    private static JSONObject json(Object... kv) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i + 1 < kv.length; i += 2) {
                o.put(String.valueOf(kv[i]), kv[i + 1]);
            }
        } catch (Throwable ignored) {}
        return o;
    }

    public static byte[] hexToBytes(String s) {
        String clean = s == null ? "" : s.replaceAll("[^0-9A-Fa-f]", "");
        int n = clean.length() / 2;
        byte[] out = new byte[n];
        for (int i = 0; i < n; i++) {
            out[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    public static String bytesToHex(byte[] bytes) {
        char[] hex = new char[bytes.length * 2];
        for (int i = 0; i < bytes.length; i++) {
            int value = bytes[i] & 0xff;
            hex[i * 2] = HEX_DIGITS[value >> 4];
            hex[i * 2 + 1] = HEX_DIGITS[value & 0x0f];
        }
        return new String(hex);
    }
}
