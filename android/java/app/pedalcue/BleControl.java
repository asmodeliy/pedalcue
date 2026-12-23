package app.pedalcue;

final class BleControl {
    private BleControl() {}

    static boolean isVolumePair(byte[] previous, byte[] next) {
        return volume(previous) && volume(next);
    }

    private static boolean volume(byte[] p) {
        return p != null && p.length == 5 && p[0] == (byte)0x80 && p[1] == (byte)0x80
                && p[2] == (byte)0xb0 && p[3] == 7 && p[4] >= 0;
    }
}
