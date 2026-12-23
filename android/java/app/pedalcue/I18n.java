package app.pedalcue;

import android.content.Context;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// The app's own dialogs and toasts follow the language chosen on screen (web/lang.js).
final class I18n {
    static String text(Context context, String korean) {
        String language = context.getSharedPreferences("ui", Context.MODE_PRIVATE).getString("language", "ko");
        if (language.equals("ko")) return korean;
        try {
            JSONObject table = tables(context).getJSONObject(language);
            String[] lines = korean.split("\n", -1);
            for (int i = 0; i < lines.length; i++) lines[i] = line(table, lines[i]);
            return String.join("\n", lines);
        } catch (Exception ignored) {
            return korean;
        }
    }

    private static JSONObject tables;

    // Read once: dialogs and install progress ask for text repeatedly.
    private static synchronized JSONObject tables(Context context) throws Exception {
        if (tables != null) return tables;
        try (InputStream stream = context.getAssets().open("lang.js")) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int read; (read = stream.read(buffer)) > 0; ) bytes.write(buffer, 0, read);
            String script = new String(bytes.toByteArray(), StandardCharsets.UTF_8);
            tables = new JSONObject(script.substring(script.indexOf('{'), script.lastIndexOf('}') + 1));
        }
        return tables;
    }

    private static String line(JSONObject table, String korean) throws Exception {
        if (table.has(korean)) return table.getString(korean);
        for (Iterator<String> keys = table.keys(); keys.hasNext(); ) {
            String key = keys.next();
            String[] fixed = key.split("\\{\\}", -1);
            if (fixed.length < 2) continue;
            StringBuilder pattern = new StringBuilder(Pattern.quote(fixed[0]));
            for (int i = 1; i < fixed.length; i++) pattern.append("(.*?)").append(Pattern.quote(fixed[i]));
            Matcher match = Pattern.compile(pattern.toString()).matcher(korean);
            if (!match.matches() || key.replace("{}", "").length() < 6) continue;
            String out = table.getString(key);
            for (int i = 1; i <= match.groupCount(); i++) {
                String value = match.group(i);
                out = out.replaceFirst("\\{\\}", Matcher.quoteReplacement(table.optString(value, value)));
            }
            return out;
        }
        return korean;
    }
}
