package sysmlviz;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.file.*;
import java.util.concurrent.Executors;

/**
 * Entry point. Configuration via environment variables:
 * PORT (8080), DATA_DIR (./data), SYSML_LIBRARY (./vendor/sysml.library),
 * STATIC_DIR (optional, built frontend), EXAMPLES_DIR (optional, seeds an empty data dir).
 */
public final class Main {
  public static void main(String[] args) throws Exception {
    int port = Integer.parseInt(env("PORT", "8080"));
    Path data = Path.of(env("DATA_DIR", "data")).toAbsolutePath().normalize();
    Path lib = Path.of(env("SYSML_LIBRARY", "vendor/sysml.library")).toAbsolutePath().normalize();
    String staticEnv = System.getenv("STATIC_DIR");
    Path staticDir = staticEnv == null ? null : Path.of(staticEnv).toAbsolutePath().normalize();
    String examples = System.getenv("EXAMPLES_DIR");

    ProjectStore store = new ProjectStore(data);
    if (examples != null) store.seedIfEmpty(Path.of(examples));
    ModelService model = new ModelService(store);
    model.init(lib);

    HttpServer server = HttpServer.create(new InetSocketAddress(port), 64);
    Api api = new Api(store, model, staticDir);
    server.createContext("/", api::handle);
    server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
    server.start();
    System.out.println("[http] listening on :" + port + " (data " + data + ")");
  }

  private static String env(String k, String def) {
    String v = System.getenv(k);
    return v == null || v.isBlank() ? def : v;
  }
}
