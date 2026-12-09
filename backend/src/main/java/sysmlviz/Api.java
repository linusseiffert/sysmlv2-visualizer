package sysmlviz;

import com.google.gson.*;
import com.sun.net.httpserver.HttpExchange;
import java.io.*;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.regex.*;
import java.util.zip.GZIPOutputStream;
import org.eclipse.emf.common.util.TreeIterator;
import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.resource.Resource;
import org.omg.sysml.lang.sysml.*;

/** REST API and static file serving. */
public final class Api {
  private static final Gson GSON = new GsonBuilder().disableHtmlEscaping().create();
  private static final Pattern PROJECT = Pattern.compile("^/api/projects/([^/]+)(/.*)?$");
  private final ProjectStore store;
  private final ModelService model;
  private final Path staticDir;
  private final String linkLabel;

  public Api(ProjectStore store, ModelService model, Path staticDir) {
    this(store, model, staticDir, "");
  }

  public Api(ProjectStore store, ModelService model, Path staticDir, String linkLabel) {
    this.store = store;
    this.model = model;
    this.staticDir = staticDir;
    this.linkLabel = linkLabel == null ? "" : linkLabel;
  }

  private final Exporter exporter = Exporter.fromEnv();

  public void handle(HttpExchange ex) {
    long t0 = System.nanoTime();
    String path = ex.getRequestURI().getRawPath();
    try {
      if (path.startsWith("/api/")) route(ex, path);
      else serveStatic(ex, path);
    } catch (HttpError e) {
      sendError(ex, e.status, e.getMessage());
    } catch (Exception e) {
      e.printStackTrace();
      sendError(ex, 500, e.getClass().getSimpleName() + ": " + e.getMessage());
    } finally {
      ex.close();
      if (path.startsWith("/api/"))
        System.out.printf("[http] %s %s %d ms%n", ex.getRequestMethod(), path, (System.nanoTime() - t0) / 1_000_000);
    }
  }

  private void route(HttpExchange ex, String path) throws Exception {
    String method = ex.getRequestMethod();
    if (path.equals("/api/health")) { json(ex, 200, Map.of("status", "ok")); return; }
    if (path.equals("/api/projects")) {
      if (method.equals("GET")) { json(ex, 200, store.visibleProjects()); return; }
      if (method.equals("POST")) {
        JsonObject body = JsonParser.parseString(body(ex)).getAsJsonObject();
        String name = body.get("name").getAsString();
        if (body.has("link") && !body.get("link").isJsonNull())
          store.createLinked(name, body.get("link").getAsString(), body.has("writable") && body.get("writable").getAsBoolean());
        else store.create(name);
        json(ex, 201, Map.of("name", name));
        return;
      }
    }
    if (path.equals("/api/link") && method.equals("GET")) {
      json(ex, 200, Map.of("enabled", store.linkingEnabled(), "root", linkLabel));
      return;
    }
    if (path.equals("/api/link/browse") && method.equals("GET")) {
      json(ex, 200, store.browse(query(ex).getOrDefault("path", "")));
      return;
    }
    if (path.equals("/api/hidden-projects") && method.equals("GET")) { json(ex, 200, store.hidden()); return; }
    if (path.equals("/api/render") && method.equals("POST")) { render(ex); return; }
    if (path.equals("/api/library/file") && method.equals("GET")) {
      text(ex, 200, EditorSupport.libraryFile(model.libraryDir(), query(ex).getOrDefault("path", "")));
      return;
    }

    Matcher m = PROJECT.matcher(path);
    if (!m.matches()) throw new HttpError(404, "not found");
    String project = decode(m.group(1));
    String rest = m.group(2) == null ? "" : m.group(2);

    if (rest.isEmpty() && method.equals("DELETE")) {
      model.forget(project);
      store.delete(project);
      json(ex, 200, Map.of("projects", store.visibleProjects(), "hidden", store.hidden()));
      return;
    }
    // cheap change check for auto-refresh: re-reads the model if files changed on disk
    if (rest.equals("/version") && method.equals("GET")) {
      json(ex, 200, Map.of("version", model.withProject(project, s -> s.version)));
      return;
    }
    if (rest.equals("/link") && method.equals("PUT")) {
      JsonObject b = JsonParser.parseString(body(ex)).getAsJsonObject();
      store.setWritable(project, b.get("writable").getAsBoolean());
      json(ex, 200, Map.of("readOnly", store.isReadOnly(project)));
      return;
    }
    if (rest.equals("/hidden") && method.equals("PUT")) {
      JsonObject b = JsonParser.parseString(body(ex)).getAsJsonObject();
      store.setHidden(project, b.get("hidden").getAsBoolean());
      json(ex, 200, Map.of("projects", store.visibleProjects(), "hidden", store.hidden()));
      return;
    }
    if (rest.equals("/files") && method.equals("GET")) { json(ex, 200, store.files(project)); return; }
    if (rest.startsWith("/files/")) {
      String rel = decode(rest.substring("/files/".length()));
      switch (method) {
        case "GET" -> text(ex, 200, store.read(project, rel));
        case "PUT" -> {
          // optimistic concurrency: the client names the text its edit is based on; if the file
          // changed on disk since (e.g. saved in an IDE), the write is refused
          String base = ex.getRequestHeaders().getFirst("X-Base-Hash");
          String content = body(ex);
          if (base != null && !base.isEmpty()) {
            String cur = store.fileHash(project, rel);
            if (cur != null && !cur.equals(base)) throw new HttpError(409, "file changed on disk: " + rel);
          }
          store.write(project, rel, content);
          json(ex, 200, model.reload(project, s -> modelInfo(s, false)));
        }
        case "DELETE" -> {
          store.delete(project, rel);
          json(ex, 200, model.reload(project, s -> modelInfo(s, false)));
        }
        default -> throw new HttpError(405, "method not allowed");
      }
      return;
    }
    if (rest.equals("/rename") && method.equals("POST")) {
      JsonObject b = JsonParser.parseString(body(ex)).getAsJsonObject();
      store.rename(project, b.get("from").getAsString(), b.get("to").getAsString());
      json(ex, 200, model.reload(project, s -> modelInfo(s, true)));
      return;
    }
    if (rest.equals("/model") && method.equals("GET")) {
      json(ex, 200, model.withProject(project, s -> modelInfo(s, true)));
      return;
    }
    if (rest.equals("/diagram") && method.equals("GET")) {
      Map<String, String> q = query(ex);
      String view = q.getOrDefault("view", "general");
      String element = q.getOrDefault("element", GeneralView.PROJECT_ROOT);
      Dto.Diagram d = model.withProject(project, s -> diagram(s, view, element));
      respond(ex, d, q);
      return;
    }
    if (rest.equals("/names") && method.equals("GET")) {
      // autocomplete: project names, plus the (unchanging) library names on request
      boolean lib = "1".equals(query(ex).get("library"));
      json(ex, 200, model.withProject(project, s -> Map.of(
          "project", EditorSupport.projectNames(s),
          "library", lib ? EditorSupport.libraryNames(s) : List.of())));
      return;
    }
    if (rest.equals("/definition") && method.equals("GET")) {
      Map<String, String> q = query(ex);
      int offset;
      try { offset = Integer.parseInt(q.getOrDefault("offset", "")); }
      catch (NumberFormatException e) { throw new HttpError(400, "offset must be a number"); }
      String file = q.getOrDefault("file", "");
      EditorSupport.Target t = model.withProject(project, s -> EditorSupport.at(s, model.libraryDir(), file, offset));
      json(ex, 200, t == null ? Map.of() : t);
      return;
    }
    if (rest.equals("/settings")) {
      if (method.equals("GET")) { text(ex, 200, store.settings(project), "application/json"); return; }
      if (method.equals("PUT")) {
        String b = body(ex);
        JsonParser.parseString(b); // must be valid JSON
        store.write(project, ProjectStore.SETTINGS, b);
        json(ex, 200, Map.of("saved", true));
        return;
      }
    }
    throw new HttpError(404, "not found");
  }

  /** Stateless: POST SysML text, get the diagram graph for ?view=&element= (default: whole model). */
  private void render(HttpExchange ex) throws Exception {
    Map<String, String> q = query(ex);
    String text = body(ex);
    String view = q.getOrDefault("view", "general");
    String element = q.getOrDefault("element", GeneralView.PROJECT_ROOT);
    respond(ex, model.withText(text, s -> diagram(s, view, element)), q);
  }

  /** Diagram as JSON (default) or, with ?format=svg|pdf, as a finished file rendered like the UI. */
  private void respond(HttpExchange ex, Dto.Diagram d, Map<String, String> q) throws Exception {
    String format = q.getOrDefault("format", "json");
    if (format.equals("json")) { json(ex, 200, d); return; }
    if (!format.equals("svg") && !format.equals("pdf")) throw new HttpError(400, "format: json, svg or pdf");
    byte[] file = exporter.export(d, Exporter.options(q), format);
    String name = ((d.title == null ? "diagram" : d.title) + "-" + d.view).replaceAll("[^\\w.-]+", "_") + "." + format;
    ex.getResponseHeaders().set("Content-Type", format.equals("pdf") ? "application/pdf" : "image/svg+xml; charset=utf-8");
    ex.getResponseHeaders().set("Content-Disposition", "inline; filename=\"" + name + "\"");
    ex.getResponseHeaders().set("Cache-Control", "no-store");
    send(ex, 200, file, format.equals("svg"));
  }

  // ------------------------------------------------------------------ model → DTO

  private Dto.ModelInfo modelInfo(ModelService.Snapshot s, boolean withTree) {
    Dto.ModelInfo mi = new Dto.ModelInfo();
    try {
      String link = store.linkOf(s.project);
      if (link != null) {
        mi.readOnly = store.isReadOnly(s.project);
        mi.linkedTo = linkLabel.isEmpty() ? link : linkLabel.replaceAll("/+$", "") + "/" + link;
      }
    } catch (java.io.IOException e) {
      // not linked
    }
    mi.project = s.project;
    mi.version = s.version;
    mi.files = new ArrayList<>(s.resources.keySet());
    mi.diagnostics = s.diagnostics;
    mi.parseMs = s.parseMs;
    mi.validateMs = s.validateMs;
    mi.tree = new TreeBuilder(s).build();
    mi.modelViews = ModelViews.list(s);
    return mi;
  }

  private static Dto.Diagram diagram(ModelService.Snapshot s, String view, String elementId) {
    Element root = GeneralView.PROJECT_ROOT.equals(elementId) ? null : find(s, elementId);
    if (root == null && !GeneralView.PROJECT_ROOT.equals(elementId))
      throw new HttpError(404, "no such element: " + elementId);
    return Views.build(s, view, elementId, root);
  }

  private static Element find(ModelService.Snapshot s, String id) {
    for (Resource r : s.resources.values())
      for (TreeIterator<EObject> it = r.getAllContents(); it.hasNext();) {
        EObject o = it.next();
        if (o instanceof Element e && e.getName() != null && id.equals(Sysml.id(e))) return e;
      }
    return null;
  }

  // ------------------------------------------------------------------ static files

  private void serveStatic(HttpExchange ex, String rawPath) throws IOException {
    if (staticDir == null) throw new HttpError(404, "not found");
    String path = decode(rawPath);
    Path p = staticDir.resolve(path.substring(1)).normalize();
    if (!p.startsWith(staticDir)) throw new HttpError(404, "not found");
    if (!Files.isRegularFile(p)) p = staticDir.resolve("index.html"); // SPA fallback
    if (!Files.isRegularFile(p)) throw new HttpError(404, "not found");
    String name = p.getFileName().toString();
    String type = name.endsWith(".html") ? "text/html; charset=utf-8"
        : name.endsWith(".js") ? "text/javascript; charset=utf-8"
        : name.endsWith(".css") ? "text/css; charset=utf-8"
        : name.endsWith(".svg") ? "image/svg+xml"
        : name.endsWith(".json") ? "application/json"
        : name.endsWith(".woff2") ? "font/woff2"
        : name.endsWith(".ttf") ? "font/ttf"
        : name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
    ex.getResponseHeaders().set("Content-Type", type);
    ex.getResponseHeaders().set("Cache-Control", path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
    send(ex, 200, Files.readAllBytes(p), !type.startsWith("font/") && !type.startsWith("application/wasm"));
  }

  // ------------------------------------------------------------------ helpers

  private static String body(HttpExchange ex) throws IOException {
    try (InputStream in = ex.getRequestBody()) {
      byte[] b = in.readNBytes(16 * 1024 * 1024 + 1);
      if (b.length > 16 * 1024 * 1024) throw new HttpError(413, "request too large");
      return new String(b, StandardCharsets.UTF_8);
    }
  }

  private static Map<String, String> query(HttpExchange ex) {
    Map<String, String> q = new HashMap<>();
    String raw = ex.getRequestURI().getRawQuery();
    if (raw == null) return q;
    for (String kv : raw.split("&")) {
      int i = kv.indexOf('=');
      if (i > 0) q.put(decode(kv.substring(0, i)), decode(kv.substring(i + 1)));
    }
    return q;
  }

  private static String decode(String s) { return URLDecoder.decode(s, StandardCharsets.UTF_8); }

  private static void json(HttpExchange ex, int status, Object body) throws IOException {
    ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
    ex.getResponseHeaders().set("Cache-Control", "no-store");
    send(ex, status, GSON.toJson(body).getBytes(StandardCharsets.UTF_8), true);
  }

  private static void text(HttpExchange ex, int status, String body) throws IOException {
    text(ex, status, body, "text/plain; charset=utf-8");
  }

  private static void text(HttpExchange ex, int status, String body, String type) throws IOException {
    ex.getResponseHeaders().set("Content-Type", type);
    ex.getResponseHeaders().set("Cache-Control", "no-store");
    send(ex, status, body.getBytes(StandardCharsets.UTF_8), true);
  }

  private static void sendError(HttpExchange ex, int status, String message) {
    try {
      json(ex, status, Map.of("error", message == null ? "error" : message));
    } catch (IOException ignored) {
      // client went away
    }
  }

  private static void send(HttpExchange ex, int status, byte[] body, boolean compressible) throws IOException {
    String ae = ex.getRequestHeaders().getFirst("Accept-Encoding");
    if (compressible && body.length > 1024 && ae != null && ae.contains("gzip")) {
      ByteArrayOutputStream bos = new ByteArrayOutputStream(body.length / 4);
      try (GZIPOutputStream gz = new GZIPOutputStream(bos)) { gz.write(body); }
      body = bos.toByteArray();
      ex.getResponseHeaders().set("Content-Encoding", "gzip");
    }
    ex.sendResponseHeaders(status, body.length == 0 ? -1 : body.length);
    if (body.length > 0) try (OutputStream os = ex.getResponseBody()) { os.write(body); }
  }
}
