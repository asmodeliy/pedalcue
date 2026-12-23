package app.pedalcue;

import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbManager;
import android.hardware.usb.UsbDevice;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * Android USB MIDI host bridge for wired GP-5 control.
 */
public class UsbMidiManager {
    public interface Listener {
        void onUsbEvent(String type, JSONObject payload);
    }

    private final Context ctx;
    private final Listener listener;
    private final MidiManager midiManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private final List<MidiDeviceInfo> cachedDevices = new ArrayList<>();
    private MidiDevice openDevice;
    private volatile MidiInputPort inputPort;
    private MidiOutputPort outputPort;
    private int connectionAttempt;
    private int opening = -1;
    private final Runnable timeout = () -> {
        if (opening < 0) return;
        disconnect();
        emitError("USB MIDI 연결 시간이 초과됐습니다. 케이블을 다시 연결하세요.");
    };

    private final MidiReceiver rxReceiver = new MidiReceiver() {
        @Override
        public void onSend(byte[] msg, int offset, int count, long timestamp) {
            if (count <= 0) return;
            byte[] slice = new byte[count];
            System.arraycopy(msg, offset, slice, 0, count);
            JSONObject obj = new JSONObject();
            try {
                obj.put("hex", BleMidiManager.bytesToHex(slice));
                obj.put("len", count);
            } catch (Throwable ignored) {}
            emit("usb_rx", obj);
        }
    };

    private final MidiManager.DeviceCallback deviceCallback = new MidiManager.DeviceCallback() {
        @Override
        public void onDeviceAdded(MidiDeviceInfo device) {
            scanDevices();
        }

        @Override
        public void onDeviceRemoved(MidiDeviceInfo device) {
            if (opening == device.getId()) {
                disconnect();
                emitError("선택한 USB MIDI 장치를 찾을 수 없습니다.");
            } else if (connectedDeviceId() == device.getId()) {
                disconnect();
            }
            scanDevices();
        }
    };

    @SuppressWarnings("deprecation")
    public UsbMidiManager(Context ctx, Listener listener) {
        this.ctx = ctx.getApplicationContext();
        this.listener = listener;
        this.midiManager = (MidiManager) this.ctx.getSystemService(Context.MIDI_SERVICE);
        if (this.midiManager != null) {
            this.midiManager.registerDeviceCallback(deviceCallback, mainHandler);
        }
    }

    @SuppressWarnings("deprecation")
    public void scanDevices() {
        MidiDeviceInfo[] infos = midiManager == null ? null : midiManager.getDevices();
        cachedDevices.clear();
        JSONArray arr = new JSONArray();
        if (infos != null) {
            for (MidiDeviceInfo info : infos) {
                if (info.getType() != MidiDeviceInfo.TYPE_USB) continue;
                int idx = cachedDevices.size();
                cachedDevices.add(info);
                Bundle props = info.getProperties();
                String name = props != null ? props.getString(MidiDeviceInfo.PROPERTY_NAME, "") : "";
                String product = props != null ? props.getString(MidiDeviceInfo.PROPERTY_PRODUCT, "") : "";
                String mfg = props != null ? props.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER, "") : "";
                String label = !product.isEmpty() ? product : (!name.isEmpty() ? name : "USB MIDI #" + info.getId());
                JSONObject row = new JSONObject();
                try {
                    row.put("index", idx);
                    row.put("id", info.getId());
                    row.put("name", label);
                    row.put("manufacturer", mfg);
                    row.put("inputs", info.getInputPortCount());
                    row.put("outputs", info.getOutputPortCount());
                } catch (Throwable ignored) {}
                arr.put(row);
            }
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("devices", arr);
            payload.put("host", ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_USB_HOST));
            payload.put("midi", midiManager != null);
            UsbManager usb = ctx.getSystemService(UsbManager.class);
            if (usb != null) {
                for (UsbDevice item : usb.getDeviceList().values()) {
                    if (item.getVendorId() == 0x1209 && item.getProductId() == 1) {
                        payload.put("candidate", true);
                        break;
                    }
                }
            }
        } catch (Exception ignored) {}
        emit("usb_devices", payload);
    }

    public void connect(int index) {
        if (midiManager == null) return;
        if (index < 0 || index >= cachedDevices.size()) {
            emitError("선택한 USB MIDI 장치를 찾을 수 없습니다.");
            return;
        }
        MidiDeviceInfo target = cachedDevices.get(index);
        if (target.getId() == opening || target.getId() == connectedDeviceId()) return;
        if (target.getInputPortCount() == 0 || target.getOutputPortCount() == 0) {
            emitError("양방향 USB MIDI 포트가 필요합니다.");
            return;
        }
        disconnect();
        int attempt = connectionAttempt;
        opening = target.getId();
        mainHandler.postDelayed(timeout, 4500);
        try {
            midiManager.openDevice(target, device -> {
                if (connectionAttempt != attempt) {
                    if (device != null) {
                        try { device.close(); } catch (IOException ignored) { }
                    }
                    return;
                }
                mainHandler.removeCallbacks(timeout);
                opening = -1;
                if (device == null) {
                    emitError("USB MIDI 장치 열기 실패");
                    return;
                }
                try {
                    openDevice = device;
                    MidiDeviceInfo info = device.getInfo();
                    for (MidiDeviceInfo.PortInfo p : info.getPorts()) {
                        if (p.getType() == MidiDeviceInfo.PortInfo.TYPE_INPUT && inputPort == null) {
                            inputPort = device.openInputPort(p.getPortNumber());
                        } else if (p.getType() == MidiDeviceInfo.PortInfo.TYPE_OUTPUT && outputPort == null) {
                            outputPort = device.openOutputPort(p.getPortNumber());
                            if (outputPort != null) {
                                outputPort.connect(rxReceiver);
                            }
                        }
                    }
                    if (inputPort == null || outputPort == null) {
                        disconnect();
                        emitError("GP-5 MIDI 포트를 열 수 없습니다. 다른 MIDI 앱 사용 여부를 확인하세요.");
                        return;
                    }
                    Bundle props = info.getProperties();
                    String label = props != null ? props.getString(MidiDeviceInfo.PROPERTY_PRODUCT, props.getString(MidiDeviceInfo.PROPERTY_NAME, "GP-5 USB")) : "GP-5 USB";
                    JSONObject obj = new JSONObject();
                    try {
                        obj.put("name", label);
                        obj.put("id", info.getId());
                    } catch (Throwable ignored) {}
                    emit("usb_ready", obj);
                } catch (RuntimeException failure) {
                    disconnect();
                    emitError("USB MIDI 장치 열기 실패");
                }
            }, mainHandler);
        } catch (RuntimeException failure) {
            disconnect();
            emitError("USB MIDI 장치 열기 실패");
        }
    }

    public int connectedDeviceId() {
        return openDevice == null ? -1 : openDevice.getInfo().getId();
    }

    public void reconnect(int deviceId) {
        for (int index = 0; index < cachedDevices.size(); index++) {
            if (cachedDevices.get(index).getId() == deviceId) {
                connect(index);
                return;
            }
        }
        emitError("선택한 USB MIDI 장치를 찾을 수 없습니다.");
    }

    public void disconnect() {
        connectionAttempt++;
        opening = -1;
        mainHandler.removeCallbacks(timeout);
        boolean wasOpen = openDevice != null;
        if (outputPort != null) {
            try { outputPort.disconnect(rxReceiver); } catch (Throwable ignored) {}
            try { outputPort.close(); } catch (Throwable ignored) {}
            outputPort = null;
        }
        if (inputPort != null) {
            try { inputPort.close(); } catch (Throwable ignored) {}
            inputPort = null;
        }
        if (openDevice != null) {
            try { openDevice.close(); } catch (Throwable ignored) {}
            openDevice = null;
        }
        if (wasOpen) emit("usb_disconnected", new JSONObject());
    }

    public boolean sendHex(String hex) {
        MidiInputPort port = inputPort;
        if (port == null) return false;
        byte[] raw = BleMidiManager.hexToBytes(hex);
        if (raw.length == 0) return false;
        // Strip BLE-MIDI timestamp wrapper bytes (80 80) if sending over USB MIDI
        int offset = 0;
        if (raw.length >= 3 && (raw[0] & 0x80) != 0 && (raw[1] & 0x80) != 0 && (raw[2] & 0xFF) == 0xF0) {
            offset = 2;
        }
        try {
            port.send(raw, offset, raw.length - offset);
            return true;
        } catch (IOException | RuntimeException e) {
            mainHandler.post(() -> {
                if (inputPort != port) return;
                disconnect();
                emitError("USB MIDI 전송 실패: " + e.getMessage());
            });
            return false;
        }
    }

    @SuppressWarnings("deprecation")
    public void destroy() {
        disconnect();
        if (midiManager != null) {
            try { midiManager.unregisterDeviceCallback(deviceCallback); } catch (Throwable ignored) {}
        }
    }

    private void emitError(String msg) {
        JSONObject obj = new JSONObject();
        try { obj.put("message", msg); } catch (Throwable ignored) {}
        emit("usb_error", obj);
    }

    private void emit(String type, JSONObject payload) {
        if (listener != null) listener.onUsbEvent(type, payload);
    }
}
