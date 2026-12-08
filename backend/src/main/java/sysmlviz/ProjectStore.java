package sysmlviz;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/** Projects are folders of .sysml/.kerml files under {dataDir}/projects/{name}. */
public final class ProjectStore {
  private static final Pattern NAME = Pattern.compile("[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}");
  public static final String SETTINGS = "project.json";
  /** Names of projects hidden from the project list (files stay on disk). */
  private static final String HIDDEN = ".hidden-projects.json";
  private final Path root;

  public ProjectStore(Path dataDir) throws IOException {
    this.root = dataDir.resolve("projects").toAbsolutePath().normalize();
    Files.createDirectories(root);
  }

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

  /** Model files (relative, '/'-separated), sorted. */
  public List<String> files(String project) throws IOException {
    Path dir = existing(project);
    try (Stream<Path> s = Files.walk(dir)) {
      return s.filter(Files::isRegularFile)
          .filter(p -> isModelFile(p.getFileName().toString()))
          .map(p -> dir.relativize(p).toString().replace('\\', '/'))
          .sorted().toList();
    }
  }

  public static boolean isModelFile(String name) {
    return name.endsWith(".sysml") || name.endsWith(".kerml");
  }

  public Path file(String project, String rel) {
    Path dir = existing(project);
    if (rel == null || rel.isBlank()) throw new HttpError(400, "missing file path");
    Path p = dir.resolve(rel).normalize();
    if (!p.startsWith(dir) || p.equals(dir)) throw new HttpError(400, "invalid file path");
    return p;
  }

  public String read(String project, String rel) throws IOException {
    Path p = file(project, rel);
    if (!Files.isRegularFile(p)) throw new HttpError(404, "no such file: " + rel);
    return Files.readString(p, StandardCharsets.UTF_8);
  }

  public void write(String project, String rel, String content) throws IOException {
    Path p = file(project, rel);
    if (!isModelFile(p.getFileName().toString()) && !p.getFileName().toString().equals(SETTINGS))
      throw new HttpError(400, "only .sysml/.kerml files can be stored");
    Files.createDirectories(p.getParent());
    Path tmp = p.resolveSibling(p.getFileName() + ".tmp");
    Files.writeString(tmp, content, StandardCharsets.UTF_8);
    Files.move(tmp, p, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
  }

  public void delete(String project, String rel) throws IOException {
    Path p = file(project, rel);
    if (!Files.deleteIfExists(p)) throw new HttpError(404, "no such file: " + rel);
  }

  public void rename(String project, String from, String to) throws IOException {
    Path a = file(project, from), b = file(project, to);
    if (!isModelFile(b.getFileName().toString())) throw new HttpError(400, "target must be .sysml/.kerml");
    if (Files.exists(b)) throw new HttpError(409, "target exists");
    Files.createDirectories(b.getParent());
    Files.move(a, b);
  }

  /** Cheap change detector for edits made outside the API (e.g. on the mounted volume). */
  public String fingerprint(String project) throws IOException {
    Path dir = existing(project);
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
