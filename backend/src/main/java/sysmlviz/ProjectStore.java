package sysmlviz;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Projects are folders of .sysml/.kerml files under {dataDir}/projects/{name}. A linked project
 * keeps only its settings there; its model files are read in place from a folder below the link
 * root (a host folder mounted into the container), never written.
 */
public final class ProjectStore {
  private static final Pattern NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}");
  public static final String SETTINGS = "project.json";
  /** Names of projects hidden from the project list (files stay on disk). */
  private static final String HIDDEN = ".hidden-projects.json";
  /** In a linked project's folder: {"path": "<folder relative to the link root>"}. */
  private static final String LINK = "link.json";
  private final Path root;
  /** Folder below which folders can be linked (null: linking disabled). */
  private final Path linkRoot;

  public ProjectStore(Path dataDir) throws IOException {
    this(dataDir, null);
  }

  public ProjectStore(Path dataDir, Path linkRoot) throws IOException {
    this.root = dataDir.resolve("projects").toAbsolutePath().normalize();
    Files.createDirectories(root);
    this.linkRoot = linkRoot != null && Files.isDirectory(linkRoot) ? linkRoot.toRealPath() : null;
  }

  public boolean linkingEnabled() { return linkRoot != null; }

  // ------------------------------------------------------------------ linked folders

  /** A folder below the link root (relative, '/'-separated); symlinks must not lead outside. */
  public Path linkTarget(String rel) throws IOException {
    if (linkRoot == null) throw new HttpError(400, "linking folders is not enabled on this server");
    String r = rel == null ? "" : rel.replace('\\', '/').replaceAll("^/+", "");
    Path p = linkRoot.resolve(r).normalize();
    if (!p.startsWith(linkRoot)) throw new HttpError(400, "folder outside the link root");
    if (!Files.isDirectory(p)) throw new HttpError(404, "no such folder: " + r);
    Path real = p.toRealPath();
    if (!real.startsWith(linkRoot)) throw new HttpError(400, "folder outside the link root");
    return real;
  }

  public String relativeToLinkRoot(Path p) {
    return linkRoot.relativize(p).toString().replace('\\', '/');
  }

  /** Sub-folders (not hidden) and model files of a folder below the link root. */
  public Map<String, Object> browse(String rel) throws IOException {
    Path dir = linkTarget(rel);
    List<String> dirs = new ArrayList<>(), files = new ArrayList<>();
    try (Stream<Path> s = Files.list(dir)) {
      for (Path p : s.sorted().toList()) {
        String n = p.getFileName().toString();
        if (n.startsWith(".")) continue;
        if (Files.isDirectory(p)) { if (!SKIP_DIRS.contains(n)) dirs.add(n); }
        else if (isModelFile(n)) files.add(n);
      }
    }
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("path", relativeToLinkRoot(dir));
    out.put("dirs", dirs);
    out.put("files", files);
    return out;
  }

  public void createLinked(String project, String rel) throws IOException {
    Path target = linkTarget(rel);
    create(project);
    com.google.gson.JsonObject o = new com.google.gson.JsonObject();
    o.addProperty("path", relativeToLinkRoot(target));
    Files.writeString(dir(project).resolve(LINK), o.toString(), StandardCharsets.UTF_8);
  }

  /** Folder of a linked project relative to the link root, or null for a normal project. */
  public String linkOf(String project) throws IOException {
    Path f = existing(project).resolve(LINK);
    if (!Files.isRegularFile(f)) return null;
    return com.google.gson.JsonParser.parseString(Files.readString(f)).getAsJsonObject().get("path").getAsString();
  }

  public boolean isLinked(String project) throws IOException { return linkOf(project) != null; }

  /** Removes a linked project (its settings); the linked folder is not touched. */
  public void removeLinked(String project) throws IOException {
    if (!isLinked(project)) throw new HttpError(400, "only linked projects can be removed here");
    setHidden(project, false);
    Path d = existing(project);
    try (Stream<Path> s = Files.list(d)) {
      for (Path p : s.toList()) Files.delete(p); // link.json, project.json
    }
    Files.delete(d);
  }

  /** Where the model files of a project are: its own folder or the linked one. */
  public Path modelDir(String project) throws IOException {
    String link = linkOf(project);
    if (link == null) return existing(project);
    if (linkRoot == null) throw new HttpError(409, "linked folder not available: linking is not enabled on this server");
    try {
      return linkTarget(link);
    } catch (HttpError e) {
      throw new HttpError(404, "linked folder not found: " + link);
    }
  }

  private void writable(String project) throws IOException {
    if (isLinked(project)) throw new HttpError(403, "linked projects are read-only: edit the files in your IDE");
  }

  /** Folders never searched for model files. */
  private static final Set<String> SKIP_DIRS = Set.of("node_modules", "build", "dist", "target", "out");

  public Path root() { return root; }

  public List<String> projects() throws IOException {
    try (Stream<Path> s = Files.list(root)) {
      return s.filter(Files::isDirectory).map(p -> p.getFileName().toString()).sorted().toList();
    }
  }

  /** Projects shown in the UI: all except the hidden ones. */
  public List<String> visibleProjects() throws IOException {
    Set<String> h = new HashSet<>(hidden());
    return projects().stream().filter(p -> !h.contains(p)).toList();
  }

  /** Hidden projects that still exist, sorted. */
  public synchronized List<String> hidden() throws IOException {
    Path f = root.resolve(HIDDEN);
    if (!Files.isRegularFile(f)) return List.of();
    Set<String> all = new HashSet<>(projects());
    List<String> out = new ArrayList<>();
    for (var e : com.google.gson.JsonParser.parseString(Files.readString(f)).getAsJsonArray()) {
      String n = e.getAsString();
      if (all.contains(n) && !out.contains(n)) out.add(n);
    }
    Collections.sort(out);
    return out;
  }

  public synchronized void setHidden(String project, boolean hide) throws IOException {
    existing(project);
    TreeSet<String> h = new TreeSet<>(hidden());
    if (hide) h.add(project); else h.remove(project);
    com.google.gson.JsonArray a = new com.google.gson.JsonArray();
    h.forEach(a::add);
    Path f = root.resolve(HIDDEN), tmp = root.resolve(HIDDEN + ".tmp");
    Files.writeString(tmp, a.toString(), StandardCharsets.UTF_8);
    Files.move(tmp, f, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
  }

  public Path dir(String project) {
    if (project == null || !NAME.matcher(project).matches()) throw new HttpError(400, "invalid project name");
    Path p = root.resolve(project).normalize();
    if (!p.startsWith(root)) throw new HttpError(400, "invalid project name");
    return p;
  }

  public Path existing(String project) {
    Path p = dir(project);
    if (!Files.isDirectory(p)) throw new HttpError(404, "no such project: " + project);
    return p;
  }

  public void create(String project) throws IOException {
    Path p = dir(project);
    if (Files.exists(p))
      throw new HttpError(409, (hidden().contains(project) ? "a hidden project has this name: " : "project exists: ") + project);
    Files.createDirectories(p);
  }

  /** Model files (relative, '/'-separated), sorted; hidden and build folders are skipped. */
  public List<String> files(String project) throws IOException {
    Path dir = modelDir(project);
    try (Stream<Path> s = Files.walk(dir)) {
      return s.filter(Files::isRegularFile)
          .filter(p -> {
            for (Path seg : dir.relativize(p).getParent() == null ? List.<Path>of() : dir.relativize(p).getParent())
              if (seg.toString().startsWith(".") || SKIP_DIRS.contains(seg.toString())) return false;
            return true;
          })
          .filter(p -> isModelFile(p.getFileName().toString()))
          .map(p -> dir.relativize(p).toString().replace('\\', '/'))
          .sorted().toList();
    }
  }

  public static boolean isModelFile(String name) {
    return name.endsWith(".sysml") || name.endsWith(".kerml");
  }

  public Path file(String project, String rel) throws IOException {
    Path dir = modelDir(project);
    if (rel == null || rel.isBlank()) throw new HttpError(400, "missing file path");
    Path p = dir.resolve(rel).normalize();
    if (!p.startsWith(dir) || p.equals(dir)) throw new HttpError(400, "invalid file path");
    return p;
  }

  public String read(String project, String rel) throws IOException {
    Path p = file(project, rel);
    // only model files are served (a linked folder may contain anything)
    if (!isModelFile(p.getFileName().toString()) || !Files.isRegularFile(p)) throw new HttpError(404, "no such file: " + rel);
    return Files.readString(p, StandardCharsets.UTF_8);
  }

  public void write(String project, String rel, String content) throws IOException {
    Path p;
    if (SETTINGS.equals(rel)) p = existing(project).resolve(SETTINGS); // settings stay in the data dir
    else {
      writable(project);
      p = file(project, rel);
      if (!isModelFile(p.getFileName().toString())) throw new HttpError(400, "only .sysml/.kerml files can be stored");
    }
    Files.createDirectories(p.getParent());
    Path tmp = p.resolveSibling(p.getFileName() + ".tmp");
    Files.writeString(tmp, content, StandardCharsets.UTF_8);
    Files.move(tmp, p, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
  }

  public void delete(String project, String rel) throws IOException {
    writable(project);
    Path p = file(project, rel);
    if (!Files.deleteIfExists(p)) throw new HttpError(404, "no such file: " + rel);
  }

  public void rename(String project, String from, String to) throws IOException {
    writable(project);
    Path a = file(project, from), b = file(project, to);
    if (!isModelFile(b.getFileName().toString())) throw new HttpError(400, "target must be .sysml/.kerml");
    if (Files.exists(b)) throw new HttpError(409, "target exists");
    Files.createDirectories(b.getParent());
    Files.move(a, b);
  }

  /** Cheap change detector for edits made outside the API (e.g. on the mounted volume). */
  public String fingerprint(String project) throws IOException {
    Path dir = modelDir(project);
    StringBuilder sb = new StringBuilder();
    for (String f : files(project)) {
      Path p = dir.resolve(f);
      sb.append(f).append(':').append(Files.getLastModifiedTime(p).toMillis()).append(':').append(Files.size(p)).append(';');
    }
    return sb.toString();
  }

  public String settings(String project) throws IOException {
    Path p = existing(project).resolve(SETTINGS);
    return Files.isRegularFile(p) ? Files.readString(p) : "{}";
  }

  /** Copies the examples into a data dir without projects; hidden projects count, so they never come back. */
  public void seedIfEmpty(Path examplesDir) throws IOException {
    if (examplesDir == null || !Files.isDirectory(examplesDir) || !projects().isEmpty()) return;
    try (Stream<Path> s = Files.list(examplesDir)) {
      for (Path ex : s.filter(Files::isDirectory).toList()) {
        Path target = root.resolve(ex.getFileName().toString());
        try (Stream<Path> w = Files.walk(ex)) {
          for (Path src : w.toList()) {
            Path dst = target.resolve(ex.relativize(src).toString());
            if (Files.isDirectory(src)) Files.createDirectories(dst);
            else Files.copy(src, dst, StandardCopyOption.REPLACE_EXISTING);
          }
        }
      }
    }
  }
}
