package app.pedalcue;

import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.usb.UsbManager;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

/** Owns the GP-5 USB ports during an update, independently of the live controls. */
final class FirmwareUsb implements Gp5Firmware.Link, AutoCloseable {
    private static final Pattern PEDAL = Pattern.compile("(?i)(?:^|[^a-z0-9])(?:GP-5|OpenGP5)(?![a-z0-9])");
    private final MidiDevice device;
    private final MidiInputPort input;
    private final MidiOutputPort output;
    private final ArrayBlockingQueue<byte[]> inbox = new ArrayBlockingQueue<>(24);
    private final ByteArrayOutputStream fragment = new ByteArrayOutputStream(64);

    private final MidiReceiver receiver = new MidiReceiver() {
        private boolean receiving;

        @Override
        public synchronized void onSend(byte[] bytes, int offset, int length, long timestamp) {
            for (int i = offset; i < offset + length; i++) {
                int value = bytes[i] & 0xff;
                if (value == 0xf0) {
                    fragment.reset();
                    fragment.write(value);
                    receiving = true;
                } else if (receiving && value == 0xf7) {
                    fragment.write(value);
                    byte[] payload = Gp5Firmware.payload(fragment.toByteArray());
                    if (payload != null) inbox.offer(payload);
                    receiving = false;
                } else if (receiving && value < 0x80 && fragment.size() < 128) {
                    fragment.write(value);
                } else if (value < 0xf8) {
                    receiving = false;
                }
            }
        }
    };

    private FirmwareUsb(MidiDevice device) throws IOException {
        this.device = device;
        input = device.openInputPort(0);
        output = device.openOutputPort(0);
        if (input == null || output == null) {
            close();
            throw new IOException("GP-5 USB MIDI 포트를 열 수 없습니다. 다른 MIDI 앱을 닫아 주세요.");
        }
        try {
            output.connect(receiver);
        } catch (RuntimeException error) {
            close();
            throw error;
        }
    }

    @SuppressWarnings("deprecation")
    static FirmwareUsb open(Context context) throws IOException, InterruptedException {
        if (!context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_USB_HOST)) {
            throw new IOException("이 폰에서 Android USB 호스트가 지원되지 않습니다.");
        }
        MidiManager manager = context.getSystemService(MidiManager.class);
        if (manager == null) throw new IOException("이 폰에서 USB MIDI 서비스를 열 수 없습니다.");
        MidiDeviceInfo target = null;
        for (MidiDeviceInfo candidate : manager.getDevices()) {
            if (!looksLikePedal(candidate)) continue;
            if (target != null) throw new IOException("펌웨어를 설치할 GP-5 한 대만 USB로 연결하세요.");
            target = candidate;
        }
        if (target == null) {
            UsbManager usb = context.getSystemService(UsbManager.class);
            if (usb != null && usb.getDeviceList().isEmpty()) {
                throw new IOException("폰에서 USB 장치를 감지하지 못했습니다. OTG 어댑터와 GP-5의 전원을 확인하세요.");
            }
            throw new IOException("USB 장치는 감지됐지만 GP-5 MIDI 포트가 보이지 않습니다. 데이터 케이블과 본체 모드를 확인하세요.");
        }
        CompletableFuture<MidiDevice> opened = new CompletableFuture<>();
        manager.openDevice(target, result -> {
            if (!opened.complete(result)) closeQuietly(result);
        }, new Handler(Looper.getMainLooper()));
        try {
            MidiDevice device = opened.get(6, TimeUnit.SECONDS);
            if (device == null) throw new IOException("Android에서 GP-5를 열 수 없습니다.");
            return new FirmwareUsb(device);
        } catch (TimeoutException | InterruptedException error) {
            if (!opened.cancel(false)) closeQuietly(opened.getNow(null));
            if (error instanceof InterruptedException) throw (InterruptedException) error;
            throw new IOException("GP-5 USB MIDI 연결 시간이 초과됐습니다.", error);
        } catch (ExecutionException error) {
            throw new IOException("GP-5 USB MIDI 연결에 실패했습니다.", error);
        }
    }

    private static boolean looksLikePedal(MidiDeviceInfo device) {
        if (device.getType() != MidiDeviceInfo.TYPE_USB || device.getInputPortCount() == 0 || device.getOutputPortCount() == 0) return false;
        Bundle properties = device.getProperties();
        return properties != null && (matches(properties.getString(MidiDeviceInfo.PROPERTY_PRODUCT))
                || matches(properties.getString(MidiDeviceInfo.PROPERTY_NAME)));
    }

    private static boolean matches(String name) {
        return name != null && PEDAL.matcher(name).find();
    }

    @Override
    public byte[] exchange(byte[] message, int family, int operation, int timeoutMs) throws IOException, InterruptedException {
        inbox.clear();
        input.send(message, 0, message.length);
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
        for (long remaining; (remaining = deadline - System.nanoTime()) > 0;) {
            byte[] reply = inbox.poll(remaining, TimeUnit.NANOSECONDS);
            if (reply == null) return null;
            if (reply.length >= 2 && (reply[0] & 0xff) == family && (reply[1] & 0xff) == operation) return reply;
        }
        return null;
    }

    @Override
    public void close() {
        if (output != null) {
            try { output.disconnect(receiver); } catch (RuntimeException ignored) { }
        }
        closeQuietly(output);
        closeQuietly(input);
        closeQuietly(device);
    }

    private static void closeQuietly(AutoCloseable item) {
        if (item == null) return;
        try { item.close(); } catch (Exception ignored) { }
    }
}
