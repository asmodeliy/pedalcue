package app.pedalcue;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.http.HttpEngine;
import android.net.http.NetworkException;
import android.os.Build;

import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;

final class OAuthTransport {
    // One engine per process, scoped to the application rather than a sign-in Activity.
    private static ConnectionFactory platformEngine;
    private static boolean engineChecked;
    private final Context context;
    private volatile String lastMode = "android-urlconnection";

    OAuthTransport(Context context) {
        this.context = context.getApplicationContext();
    }

    HttpURLConnection open(String address) throws IOException {
        URL url = new URL(address);
        ConnectionFactory preferred = getEngine(context);
        if (preferred != null) {
            try {
                HttpURLConnection connection = preferred.open(url);
                lastMode = "android-httpengine";
                return connection;
            } catch (UnsupportedOperationException | LinkageError unavailable) {
                // No request has been sent. Continue with the platform fallback.
            }
        }
        lastMode = "android-urlconnection";
        return (HttpURLConnection) url.openConnection();
    }

    String mode() {
        return lastMode;
    }

    static String networkCode(Throwable failure) {
        if (Build.VERSION.SDK_INT >= 34) {
            try { return Api34.networkCode(failure); }
            catch (LinkageError unavailable) {}
        }
        return "";
    }

    private static synchronized ConnectionFactory getEngine(Context context) {
        if (!engineChecked) {
            engineChecked = true;
            if (Build.VERSION.SDK_INT >= 34
                    && context.checkSelfPermission(Manifest.permission.ACCESS_NETWORK_STATE) == PackageManager.PERMISSION_GRANTED) {
                try { platformEngine = Api34.create(context); }
                catch (RuntimeException | LinkageError unavailable) {}
            }
        }
        return platformEngine;
    }

    private interface ConnectionFactory {
        HttpURLConnection open(URL url) throws IOException;
    }

    private static class Api34 {
        static ConnectionFactory create(Context context) {
            HttpEngine engine = new HttpEngine.Builder(context).setEnableQuic(false).build();
            return url -> (HttpURLConnection) engine.openConnection(url);
        }

        static String networkCode(Throwable failure) {
            if (!(failure instanceof NetworkException)) return "";
            switch (((NetworkException) failure).getErrorCode()) {
                case NetworkException.ERROR_HOSTNAME_NOT_RESOLVED: return "dns_lookup_failed";
                case NetworkException.ERROR_TIMED_OUT:
                case NetworkException.ERROR_CONNECTION_TIMED_OUT: return "connection_timeout";
                case NetworkException.ERROR_ADDRESS_UNREACHABLE:
                case NetworkException.ERROR_CONNECTION_REFUSED:
                case NetworkException.ERROR_INTERNET_DISCONNECTED: return "connection_failed";
                case NetworkException.ERROR_CONNECTION_CLOSED:
                case NetworkException.ERROR_CONNECTION_RESET:
                case NetworkException.ERROR_NETWORK_CHANGED: return "connection_interrupted";
                default: return "";
            }
        }
    }
}
