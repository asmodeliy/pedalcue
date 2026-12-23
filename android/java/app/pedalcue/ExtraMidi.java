package app.pedalcue;

import android.content.Context;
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
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/** USB MIDI devices other than the pedal link (a footswitch controller), for the web screens. */
final class ExtraMidi implements AutoCloseable {
    interface Listener { void onMidi(JSONObject event); }

    private static final class Open {
        MidiDevice device;
        MidiInputPort input;
        MidiOutputPort output;
    }

    private final MidiManager manager;
    private final Listener listener;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<Integer, Open> open = new HashMap<>();
    private final MidiManager.DeviceCallback callback = new MidiManager.DeviceCallback() {
        @Override
        public void onDeviceRemoved(MidiDeviceInfo info) {
            if (close(info.getId())) emit("removed", info.getId(), null, false);
        }
    };

    @SuppressWarnings("deprecation")
    ExtraMidi(Context context, Listener listener) {
        this.manager = (MidiManager) context.getSystemService(Context.MIDI_SERVICE);
        this.listener = listener;
        if (manager != null) manager.registerDeviceCallback(callback, handler);
    }

    @SuppressWarnings("deprecation")
    String list() {
        JSONArray devices = new JSONArray();
        if (manager == null) return devices.toString();
        for (MidiDeviceInfo info : manager.getDevices()) {
            if (info.getType() != MidiDeviceInfo.TYPE_USB) continue;
            Bundle props = info.getProperties();
            String name = props == null ? "" : props.getString(MidiDeviceInfo.PROPERTY_PRODUCT,
                    props.getString(MidiDeviceInfo.PROPERTY_NAME, ""));
            try {
                devices.put(new JSONObject().put("id", info.getId()).put("name", name)
                        .put("inputs", info.getInputPortCount()).put("outputs", info.getOutputPortCount()));
            } catch (JSONException ignored) { }
        }
        return devices.toString();
    }

    @SuppressWarnings("deprecation")
    synchronized void open(int id) {
        if (open.containsKey(id)) { emit("open", id, null, true); return; }
        MidiDeviceInfo target = null;
        if (manager != null) {
            for (MidiDeviceInfo info : manager.getDevices()) if (info.getId() == id) target = info;
        }
        if (target == null) { emit("open", id, null, false); return; }
        manager.openDevice(target, device -> {
            Open link = new Open();
            link.device = device;
            if (device != null) {
                link.input = device.openInputPort(0);
                link.output = device.openOutputPort(0);
            }
            if (link.input == null || link.output == null) {
                release(link);
                emit("open", id, null, false);
                return;
            }
            link.output.connect(new MidiReceiver() {
                @Override
                public void onSend(byte[] bytes, int offset, int length, long timestamp) {
                    byte[] copy = new byte[length];
                    System.arraycopy(bytes, offset, copy, 0, length);
                    emit("data", id, BleMidiManager.bytesToHex(copy), true);
                }
            });
            synchronized (ExtraMidi.this) { open.put(id, link); }
            emit("open", id, null, true);
        }, handler);
    }

    synchronized void send(int id, String hex) {
        Open link = open.get(id);
        if (link == null) return;
        byte[] bytes = BleMidiManager.hexToBytes(hex);
        try { link.input.send(bytes, 0, bytes.length); } catch (IOException ignored) { }
    }

    private synchronized boolean close(int id) {
        Open link = open.remove(id);
        if (link == null) return false;
        release(link);
        return true;
    }

    private static void release(Open link) {
        try { if (link.input != null) link.input.close(); } catch (IOException ignored) { }
        try { if (link.output != null) link.output.close(); } catch (IOException ignored) { }
        try { if (link.device != null) link.device.close(); } catch (IOException ignored) { }
    }

    private void emit(String kind, int id, String data, boolean ok) {
        try {
            JSONObject event = new JSONObject().put("kind", kind).put("id", id).put("ok", ok);
            if (data != null) event.put("data", data);
            listener.onMidi(event);
        } catch (JSONException ignored) { }
    }

    @Override
    @SuppressWarnings("deprecation")
    public synchronized void close() {
        if (manager != null) manager.unregisterDeviceCallback(callback);
        for (Open link : open.values()) release(link);
        open.clear();
    }
}
