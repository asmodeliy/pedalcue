package app.pedalcue;

import java.io.IOException;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/** GP-5 image and USB-MIDI update format, matching OpenGP5's MIT-licensed gp5tool. */
final class Gp5Firmware {
    private static final int HEADER = 56;
    private static final int ENTRY = 16;
    private static final int MAX_FILE = 3 * 1024 * 1024;
    private static final int CHUNK = 19;
    private static final int[] TAGS = {0x63, 0x67, 0x66, 0x62, 0x65};
    private static final int[] ADDRESSES = {0x200000, 0x240000, 0x280000, 0, 0x190000};
    private static final int[] LIMITS = {0x10000, 0x100000, 0x43000, 0x168000, 0x2d000};
    private static final String[] NAMES = {"DSP", "DSP 데이터", "모델", "본체 앱", "프리셋"};

    interface Link {
        byte[] exchange(byte[] request, int family, int operation, int timeoutMs) throws IOException, InterruptedException;
    }

    interface Progress {
        void report(String section, int percent);
    }

    interface Delay {
        void waitFor(long milliseconds) throws InterruptedException;
    }

    enum DeviceMode { LOADER, NORMAL, NO_REPLY }

    private static byte[] queryUpdateMode(Link link) throws IOException, InterruptedException {
        return link.exchange(frame(1, 0, bytes(0x12, 0x30)), 0x11, 0x30, 1500);
    }

    static DeviceMode checkConnection(Link link) throws IOException, InterruptedException {
        byte[] mode = queryUpdateMode(link);
        if (mode != null && mode.length >= 4) return u8(mode, 3) == 1 ? DeviceMode.LOADER : DeviceMode.NORMAL;
        byte[] identity = link.exchange(frame(1, 0, bytes(0x7e, 0x25)), 0x7e, 0x25, 1500);
        if (identity != null && identity.length >= 7 && identity[2] == 1
                && identity[3] == 'R' && identity[4] == 'P' && identity[5] == '5') return DeviceMode.NORMAL;
        return DeviceMode.NO_REPLY;
    }

    static final class Section {
        private final int tag;
        private final String name;
        private final byte[] data;

        Section(int tag, String name, byte[] data) {
            this.tag = tag;
            this.name = name;
            this.data = data;
        }
    }

    private final List<Section> sections;
    private final String digest;

    private Gp5Firmware(List<Section> sections, String digest) {
        this.sections = sections;
        this.digest = digest;
    }

    static Gp5Firmware read(InputStream input) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        for (int n; (n = input.read(chunk)) != -1;) {
            require(buffer.size() + n <= MAX_FILE, "펌웨어 파일이 너무 큽니다.");
            buffer.write(chunk, 0, n);
        }
        return parse(buffer.toByteArray());
    }

    static Gp5Firmware parse(byte[] image) throws IOException {
        require(image.length >= HEADER && image.length <= MAX_FILE, "펌웨어 파일 크기가 올바르지 않습니다.");
        require("HTFW".equals(new String(image, 0, 4, StandardCharsets.US_ASCII))
                && u8(image, 6) == 1 && u8(image, 7) == 0
                && "GP-5\0".equals(new String(image, 12, 5, StandardCharsets.US_ASCII))
                && image[33] == 0 && le32(image, 8) == image.length,
                "압축되지 않은 Valeton GP-5 펌웨어 .bin 파일을 선택하세요.");
        int size = u8(image, 34);
        int payload = HEADER + ENTRY * size;
        require((size == 3 || size == 5) && payload < image.length && le32(image, 36) == image.length - payload,
                "본체 앱, DSP, DSP 데이터가 함께 들어 있는 전체 GP-5 펌웨어를 선택하세요.");
        int headerCrc = u8(image, 4) << 8 | u8(image, 5);
        require(headerCrc == 0 || headerCrc == crc16(image, 6, image.length), "펌웨어 파일 체크섬이 맞지 않습니다.");

        List<Section> sections = new ArrayList<>(size);
        int[] order = size == 3 ? new int[]{0, 1, 3} : new int[]{0, 1, 2, 3, 4};
        int cursor = payload;
        for (int i = 0; i < size; i++) {
            int section = order[i], table = HEADER + i * ENTRY;
            int length = le32(image, table + 12);
            String name = NAMES[section];
            require(u8(image, table + 3) == TAGS[section] && le32(image, table + 4) == ADDRESSES[section]
                    && le32(image, table + 8) == cursor - payload
                    && length > 0 && length <= LIMITS[section] && length <= image.length - cursor,
                    name + " 위치 또는 길이가 올바르지 않습니다.");
            require((u8(image, table) << 8 | u8(image, table + 1)) == crc16(image, cursor, cursor + length),
                    name + " 체크섬이 맞지 않습니다.");
            byte[] data = Arrays.copyOfRange(image, cursor, cursor + length);
            if (TAGS[section] == 0x62) checkApp(data);
            if (TAGS[section] == 0x63) checkDsp(data);
            sections.add(new Section(TAGS[section], name, data));
            cursor += length;
        }
        require(cursor == image.length, "펌웨어 끝에 알 수 없는 데이터가 있습니다.");
        return new Gp5Firmware(sections, sha256(image));
    }

    String sectionNames() {
        List<String> names = new ArrayList<>();
        for (Section section : sections) names.add(section.name);
        return String.join(", ", names);
    }

    String digestPrefix() { return digest.substring(0, 12); }
    boolean replacesPresets() { return sections.size() == 5; }

    /** Returns whether the loader explicitly acknowledged the final commit. */
    boolean write(Link link, Progress progress, Delay delay) throws IOException, InterruptedException {
        byte[] mode = queryUpdateMode(link);
        require(mode != null && mode.length >= 4 && u8(mode, 3) == 1,
                "GP-5를 업데이트 모드로 연결하세요. 아직 아무것도 쓰지 않았습니다.");
        ack(link, delay, frame(1, 0, bytes(0x11, 0x60)), 5000, "업데이트 시작");
        delay.waitFor(1500);
        for (Section section : sections) {
            progress.report(section.name, 0);
            byte[] contents = new byte[section.data.length + 2];
            contents[0] = 0x11;
            contents[1] = (byte) section.tag;
            System.arraycopy(section.data, 0, contents, 2, section.data.length);
            int count = (contents.length + CHUNK - 1) / CHUNK;
            byte[] begin = bytes(0x11, 0x61, section.tag, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
            put32(begin, 6, count);
            put32(begin, 10, contents.length);
            ack(link, delay, frame(1, 0, begin), 30000, section.name + " 준비");
            delay.waitFor(10000);
            int percent = 0;
            for (int index = 0; index < count; index++) {
                byte[] part = Arrays.copyOfRange(contents, index * CHUNK, Math.min((index + 1) * CHUNK, contents.length));
                ack(link, delay, frame(0xff, index & 0xff, part), 5000, section.name + " 전송");
                int next = 99 * (index + 1) / count;
                if (next != percent) progress.report(section.name, percent = next);
            }
            ack(link, delay, frame(1, 0, bytes(0x11, 0x6e, section.tag, 0)), 5000, section.name + " 마무리");
            progress.report(section.name, 100);
            delay.waitFor(1500);
        }
        byte[] end = link.exchange(frame(1, 0, bytes(0x11, 0x6e, 0x6e, 0)), 0x14, 0x08, 8000);
        require(end == null || (end.length >= 3 && end[2] == 0), "GP-5가 업데이트 완료를 거부했습니다.");
        return end != null;
    }

    private static void ack(Link link, Delay delay, byte[] request, int timeout, String phase) throws IOException, InterruptedException {
        for (int attempt = 0; attempt < 7; attempt++) {
            if (attempt > 0) delay.waitFor(50);
            byte[] response = link.exchange(request, 0x14, 0x08, timeout);
            if (response != null && response.length >= 3 && response[2] == 0) return;
        }
        throw new IOException(phase + " 단계에서 GP-5 확인 응답을 받지 못했습니다.");
    }

    static byte[] frame(int kind, int index, byte[] data) {
        byte[] raw = new byte[data.length + 4];
        raw[1] = (byte) kind;
        raw[2] = (byte) index;
        raw[3] = (byte) data.length;
        System.arraycopy(data, 0, raw, 4, data.length);
        raw[0] = (byte) crc8(raw);
        byte[] encoded = new byte[raw.length * 2 + 2];
        encoded[0] = (byte) 0xf0;
        for (int i = 0; i < raw.length; i++) {
            encoded[2 * i + 1] = (byte) (u8(raw, i) >>> 4);
            encoded[2 * i + 2] = (byte) (u8(raw, i) & 15);
        }
        encoded[encoded.length - 1] = (byte) 0xf7;
        return encoded;
    }

    static byte[] payload(byte[] frame) {
        if (frame.length < 10 || frame.length % 2 != 0 || u8(frame, 0) != 0xf0 || u8(frame, frame.length - 1) != 0xf7) return null;
        byte[] raw = new byte[(frame.length - 2) / 2];
        for (int i = 0; i < raw.length; i++) {
            int high = u8(frame, 2 * i + 1), low = u8(frame, 2 * i + 2);
            if (high > 15 || low > 15) return null;
            raw[i] = (byte) (high << 4 | low);
        }
        int check = u8(raw, 0);
        raw[0] = 0;
        if (u8(raw, 3) != raw.length - 4 || check != crc8(raw)) return null;
        return Arrays.copyOfRange(raw, 4, raw.length);
    }

    private static void checkApp(byte[] app) throws IOException {
        require(app.length >= 0x108 && le32(app, 0xc0) == 0xb0bebdc9, "본체 앱 시작 헤더가 올바르지 않습니다.");
        for (int off = 0; off < 0xa4; off += 4) {
            int target = off + ((u8(app, off + 1) << 16 | u8(app, off + 2) << 8 | u8(app, off + 3)) << 1);
            require(u8(app, off) == 0x48 && target >= 0x100 && target < app.length, "본체 앱 시작 벡터가 올바르지 않습니다.");
        }
    }

    private static void checkDsp(byte[] dsp) throws IOException {
        require(dsp.length >= 0x408, "DSP 시작 헤더가 너무 짧습니다.");
        int vector = le32(dsp, 12) - 0x4000;
        require(vector >= 0 && vector < dsp.length - 8, "DSP 시작 벡터가 올바르지 않습니다.");
        int stack = le32(dsp, vector), reset = le32(dsp, vector + 4);
        require(((stack > 0x20000000 && stack <= 0x20008000) || (stack > 0x10000000 && stack <= 0x10020000))
                && (reset & 1) != 0 && (reset & ~1) >= 0x4000 && (reset & ~1) < 0x4000 + dsp.length,
                "DSP 실행 주소가 올바르지 않습니다.");
    }

    private static void require(boolean test, String message) throws IOException {
        if (!test) throw new IOException(message);
    }

    private static byte[] bytes(int... values) {
        byte[] result = new byte[values.length];
        for (int i = 0; i < values.length; i++) result[i] = (byte) values[i];
        return result;
    }

    private static int crc8(byte[] data) {
        int crc = 0;
        for (byte value : data) {
            crc ^= value & 0xff;
            for (int j = 0; j < 8; j++) crc = ((crc << 1) ^ ((crc & 0x80) == 0 ? 0 : 7)) & 0xff;
        }
        return crc;
    }

    private static int crc16(byte[] bytes, int start, int end) {
        int crc = 0xffff;
        for (int i = start; i < end; i++) {
            crc ^= u8(bytes, i);
            for (int j = 0; j < 8; j++) crc = (crc >>> 1) ^ ((crc & 1) == 0 ? 0 : 0xa001);
        }
        return crc;
    }

    private static String sha256(byte[] bytes) throws IOException {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder text = new StringBuilder();
            for (byte value : hash) text.append(String.format(Locale.ROOT, "%02x", value & 0xff));
            return text.toString();
        } catch (NoSuchAlgorithmException error) {
            throw new IOException("SHA-256 검사 기능을 열 수 없습니다.", error);
        }
    }

    private static int u8(byte[] bytes, int offset) { return bytes[offset] & 0xff; }

    private static int le32(byte[] bytes, int at) {
        return u8(bytes, at) | u8(bytes, at + 1) << 8 | u8(bytes, at + 2) << 16 | u8(bytes, at + 3) << 24;
    }

    private static void put32(byte[] bytes, int at, int value) {
        for (int i = 0; i < 4; i++) bytes[at + i] = (byte) (value >>> (8 * i));
    }
}
