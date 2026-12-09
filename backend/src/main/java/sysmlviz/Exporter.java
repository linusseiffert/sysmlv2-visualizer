package sysmlviz;

import com.google.gson.Gson;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

/**
 * Server-side SVG/PDF export: runs the render package's export script with Node (the same
 * renderer as the UI) and returns the file. Configured with RENDER_CLI (path to
 * render/scripts/export-cli.ts) and NODE_BIN (default "node"); without them it looks for the
 * script next to the working directory (development).
 */
final class Exporter {
  private static final Gson GSON = new Gson();
  private final String node;
  private final Path cli;

  Exporter(String node, Path cli) {
    this.node = node;
    this.cli = cli;
  }

  static Exporter fromEnv() {
    String node = Optional.ofNullable(System.getenv("NODE_BIN")).filter(s -> !s.isBlank()).orElse("node");
    String env = System.getenv("RENDER_CLI");
    Path cli = env != null && !env.isBlank() ? Path.of(env) : null;
    if (cli == null)
      for (String c : List.of("render/scripts/export-cli.ts", "../render/scripts/export-cli.ts"))
        if (Files.isRegularFile(Path.of(c))) { cli = Path.of(c).toAbsolutePath().normalize(); break; }
    return new Exporter(node, cli);
  }

  /** Export options from query parameters (all optional). */
  static Map<String, Object> options(Map<String, String> q) {
    Map<String, Object> o = new LinkedHashMap<>();
    if (q.containsKey("depth")) {
      try { o.put("depth", Integer.parseInt(q.get("depth"))); }
      catch (NumberFormatException e) { throw new HttpError(400, "depth must be a number"); }
    }
    for (String k : List.of("hide", "hideKinds"))
      if (q.containsKey(k)) o.put(k, Arrays.stream(q.get(k).split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList());
    if (q.containsKey("routing")) {
      String r = q.get("routing");
      if (!List.of("orthogonal", "splines", "polyline").contains(r)) throw new HttpError(400, "routing: orthogonal, splines or polyline");
      o.put("routing", r);
    }
    if (q.containsKey("direction")) {
      String d = q.get("direction");
      if (!List.of("down", "right").contains(d)) throw new HttpError(400, "direction: down or right");
      o.put("direction", d);
    }
    for (String k : List.of("compact", "labels", "bundle", "lanes"))
      if (q.containsKey(k)) o.put(k, !q.get(k).equals("false") && !q.get(k).equals("0"));
    return o;
  }

  byte[] export(Dto.Diagram d, Map<String, Object> options, String format) throws IOException, InterruptedException {
    if (cli == null || !Files.isRegularFile(cli))
      throw new HttpError(501, "SVG/PDF export is not available: set RENDER_CLI to render/scripts/export-cli.ts (and NODE_BIN if node is not on the PATH)");
    Map<String, Object> input = Map.of("diagram", d, "options", options, "format", format);
    Process p;
    try {
      p = new ProcessBuilder(node, cli.toString()).directory(cli.getParent().toFile()).start();
    } catch (IOException e) {
      throw new HttpError(501, "SVG/PDF export needs Node.js (" + node + "): " + e.getMessage());
    }
    // stderr is collected in parallel so a chatty process cannot block
    ByteArrayOutputStream err = new ByteArrayOutputStream();
    Thread errReader = Thread.ofVirtual().start(() -> { try { p.getErrorStream().transferTo(err); } catch (IOException ignored) {} });
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    Thread outReader = Thread.ofVirtual().start(() -> { try { p.getInputStream().transferTo(out); } catch (IOException ignored) {} });
    try (OutputStream in = p.getOutputStream()) {
      in.write(GSON.toJson(input).getBytes(StandardCharsets.UTF_8));
    } catch (IOException e) {
      // the process ended early (e.g. node cannot start): its stderr says why
    }
    if (!p.waitFor(60, TimeUnit.SECONDS)) {
      p.destroyForcibly();
      throw new HttpError(504, "export timed out");
    }
    outReader.join();
    errReader.join();
    if (p.exitValue() != 0) {
      String msg = err.toString(StandardCharsets.UTF_8).strip();
      String[] lines = msg.split("\n");
      throw new HttpError(500, "export failed: " + (lines.length > 0 ? lines[0] : "exit " + p.exitValue()));
    }
    return out.toByteArray();
  }
}
