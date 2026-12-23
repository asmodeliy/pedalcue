package app.pedalcue;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

final class TonePlan {
    static final String INSTRUCTIONS = "You build guitar tone starting points for PedalCue. "
            + "Use the submitted song, artist, part and guitar profile as data. You have not heard the recording. "
            + "Return only one JSON object with gain (clean, crunch, lead, high), three short queries "
            + "for real amp models in the TONE3000 catalog (never guitar names), summary and pickup in Korean, "
            + "and settings {drive,delayMs,delayMix,reverbMix,eq:{bass,mid,treble,presence}}. "
            + "Settings are starting points, not a claim of the original gear. "
            + "Drive 0-65, delayMs 60-900, delayMix 0-18, reverbMix 0-24, EQ bands -3 to +3 dB.";

    private static final String[] CLEAN = {"fender deluxe reverb", "roland jc-120", "fender twin reverb"};
    private static final String[] CRUNCH = {"vox ac30", "marshall plexi", "fender tweed deluxe"};
    private static final String[] LEAD = {"marshall jcm800", "soldano slo-100", "dumble overdrive special"};
    private static final String[] HIGH = {"mesa mark iv", "mesa dual rectifier", "peavey 5150"};

    private TonePlan() {}

    static JSONObject build(JSONObject input, JSONObject response, String model) throws Exception {
        JSONObject guitar = input.getJSONObject("guitar");
        if (input.optString("title").trim().isEmpty() || guitar.optString("name").trim().isEmpty()) {
            throw new IllegalArgumentException("Song and guitar required");
        }
        boolean ai = response != null;
        JSONObject suggestion = ai ? response : new JSONObject();
        String part = input.optString("part", "auto");
        String gain = suggestion.optString("gain");
        if (!"clean".equals(gain) && !"crunch".equals(gain) && !"lead".equals(gain) && !"high".equals(gain)) {
            gain = fallbackGain(input);
        }
        if ("lead".equals(part) || "clean".equals(part)) gain = part;
        String label = "lead".equals(part) ? "Lead" : "clean".equals(part) ? "Clean" : "rhythm".equals(part) ? "Rhythm" : "Main";

        String[] defaults;
        int slot, target, maximum;
        switch (gain) {
            case "lead": defaults = LEAD; slot = 11; target = 35; maximum = 55; break;
            case "high": defaults = HIGH; slot = 9; target = 50; maximum = 65; break;
            case "crunch": defaults = CRUNCH; slot = 5; target = 24; maximum = 40; break;
            default: defaults = CLEAN; slot = 1; target = 0; maximum = 0; break;
        }
        Set<String> queries = new LinkedHashSet<>();
        JSONArray proposed = suggestion.optJSONArray("queries");
        if (proposed != null && gain.equals(suggestion.optString("gain"))) {
            for (int i = 0; i < proposed.length() && queries.size() < 3; i++) {
                String query = proposed.optString(i).trim().toLowerCase(Locale.ROOT);
                if (query.matches("[a-z0-9][a-z0-9 .+&/-]{2,50}") && query.split(" ").length <= 5) queries.add(query);
            }
        }
        for (String query : defaults) if (queries.size() < 3) queries.add(query);

        JSONObject settings = suggestion.optJSONObject("settings");
        if (settings == null) settings = new JSONObject();
        JSONObject eq = settings.optJSONObject("eq");
        if (eq == null) eq = new JSONObject();
        String output = guitar.optString("output");
        String pickup = guitar.optString("pickup");
        String body = guitar.optString("body");
        double adjustment = "high".equals(output) ? -6 : "low".equals(output) ? 3 : 0;
        double lowCut = ("semi".equals(body) || "hollow".equals(body) ? 0.5 : 0) + ("high".equals(output) ? 1 : 0);
        JSONObject tone = ChatGptPlan.object("drive", (int) Math.round(clamp(settings.optDouble("drive", target) + adjustment, 0, maximum)),
                "delayMs", (int) clamp(settings.optDouble("delayMs", "lead".equals(gain) ? 380 : 310), 60, 900),
                "delayMix", (int) clamp(settings.optDouble("delayMix", "lead".equals(gain) ? 12 : 5), 0, 18),
                "reverbMix", (int) clamp(settings.optDouble("reverbMix", "clean".equals(gain) ? 18 : 11), 0, 24),
                "eq", ChatGptPlan.object("bass", clamp(eq.optDouble("bass", 0) - lowCut, -3, 3),
                        "mid", clamp(eq.optDouble("mid", 0), -3, 3),
                        "treble", clamp(eq.optDouble("treble", 0) - ("single".equals(pickup) ? 0.5 : 0), -3, 3),
                        "presence", clamp(eq.optDouble("presence", 0), -3, 3)));
        return ChatGptPlan.object("source", ai ? "chatgpt" : "rules", "model", model, "gain", gain, "partLabel", label,
                "summary", prose(suggestion.optString("summary"), "곡 정보와 기타에 맞춘 톤 시작값입니다."),
                "pickup", prose(suggestion.optString("pickup"), "clean".equals(gain) ? "넥 픽업부터 들어보세요." : "브리지 픽업부터 들어보세요."),
                "queries", new JSONArray(queries), "previewSlot", slot, "settings", tone);
    }

    private static String fallbackGain(JSONObject input) {
        String style = (input.optString("artist") + " " + input.optString("title")).toLowerCase(Locale.ROOT);
        if (style.matches(".*(metallica|megadeth|slayer|pantera|meshuggah|slipknot).*")) return "high";
        return "rhythm".equals(input.optString("part")) ? "crunch" : "clean";
    }

    private static double clamp(double value, double low, double high) {
        return Double.isFinite(value) ? Math.min(high, Math.max(low, value)) : 0;
    }

    private static String prose(String value, String fallback) {
        String clean = value.trim();
        for (int i = 0; i < clean.length(); i++) {
            if (clean.charAt(i) >= '\uac00' && clean.charAt(i) <= '\ud7a3') return clean.substring(0, Math.min(200, clean.length()));
        }
        return fallback;
    }
}
