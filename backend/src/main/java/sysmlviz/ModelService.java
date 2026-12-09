package sysmlviz;

import com.google.inject.Injector;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Function;
import org.eclipse.emf.common.util.URI;
import org.eclipse.emf.ecore.EValidator;
import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.emf.ecore.util.EObjectValidator;
import org.eclipse.xtext.EcoreUtil2;
import org.eclipse.xtext.resource.impl.ResourceDescriptionsData;
import org.eclipse.xtext.util.CancelIndicator;
import org.eclipse.xtext.validation.*;
import org.omg.sysml.lang.sysml.Namespace;

/**
 * Owns the pilot-implementation ResourceSet (standard library + the active project).
 * EMF is not thread-safe, so every model access runs on one dedicated thread.
 */
public final class ModelService extends org.omg.sysml.io.SysMLUtil {
  private final ExecutorService thread = Executors.newSingleThreadExecutor(r -> {
    Thread t = new Thread(r, "model");
    t.setDaemon(true);
    return t;
  });
  private final ProjectStore store;
  private Path libraryDir;

  /** Folder of the standard library (absolute, normalized). */
  public Path libraryDir() { return libraryDir; }
  private IResourceValidator validator;

  /** The loaded project. Only touched on the model thread. */
  public static final class Snapshot {
    public String project, fingerprint;
    public long version;
    public Path dir;
    public final Map<String, Resource> resources = new LinkedHashMap<>();
    public final Set<Resource> resourceSet = new HashSet<>();
    public List<Dto.Diagnostic> diagnostics = List.of();
    public long parseMs, validateMs;
    /** The shared resource set (standard library + this project). */
    org.eclipse.emf.ecore.resource.ResourceSet all;

    /** Resources of the standard library (everything loaded that is not this project). */
    public List<Resource> libraryResources() {
      List<Resource> out = new ArrayList<>();
      if (all != null) for (Resource r : all.getResources()) if (!resourceSet.contains(r) && Sysml.isLibrary(r.getContents().isEmpty() ? null : r.getContents().get(0))) out.add(r);
      return out;
    }

    public List<Namespace> roots() {
      List<Namespace> out = new ArrayList<>();
      for (Resource r : resources.values())
        if (!r.getContents().isEmpty() && r.getContents().get(0) instanceof Namespace ns) out.add(ns);
      return out;
    }
  }

  private Snapshot current;
  private long versionCounter;

  public ModelService(ProjectStore store) {
    super(new org.omg.sysml.interactive.StrictShadowingResourceDescriptionData());
    this.store = store;
  }

  /** Loads the standard library; call once at startup. */
  public void init(Path libraryDir) throws Exception {
    call(() -> {
      long t0 = System.currentTimeMillis();
      org.omg.kerml.xtext.KerMLStandaloneSetup.doSetup();
      Injector injector = new org.omg.sysml.xtext.SysMLStandaloneSetup().createInjectorAndDoEMFRegistration();
      // EMF's generic EObjectValidator evaluates every derived property of every element and
      // dominated validation time (~12 s vs ~0.5 s on a 770-line model). The SysML rules are
      // implemented as Xtext checks and are unaffected.
      for (Object v : EValidator.Registry.INSTANCE.values())
        if (v instanceof CompositeEValidator c) {
          c.setUseEObjectValidator(false);
          c.getContents().removeIf(e -> e.getDelegate().getClass() == EObjectValidator.class);
        }
      validator = injector.getInstance(IResourceValidator.class);
      setVerbose(false);
      String lib = libraryDir.toAbsolutePath().normalize().toString();
      this.libraryDir = libraryDir.toAbsolutePath().normalize();
      org.omg.sysml.util.SysMLLibraryUtil.setModelLibraryDirectory(lib);
      readAll(lib + "/Kernel Libraries", false, ".kerml");
      readAll(lib + "/Systems Library", false, ".sysml");
      readAll(lib + "/Domain Libraries", false, ".sysml");
      System.out.println("[model] standard library loaded in " + (System.currentTimeMillis() - t0) + " ms");
      return null;
    });
  }

  /** Runs fn against an up-to-date snapshot of the project (reloading if files changed). */
  public <T> T withProject(String project, Function<Snapshot, T> fn) throws Exception {
    return call(() -> fn.apply(ensureLoaded(project, false)));
  }

  /** Forces a reload (after a write through the API) and returns fn's result. */
  public <T> T reload(String project, Function<Snapshot, T> fn) throws Exception {
    return call(() -> fn.apply(ensureLoaded(project, true)));
  }

  /** Drops the loaded model of a project that is about to be deleted. */
  public void forget(String project) throws Exception {
    call(() -> {
      if (current != null && current.project.equals(project)) unloadCurrent();
      return null;
    });
  }

  private <T> T call(Callable<T> c) throws Exception {
    try {
      return thread.submit(c).get(120, TimeUnit.SECONDS);
    } catch (ExecutionException e) {
      if (e.getCause() instanceof Exception ex) throw ex;
      throw e;
    }
  }

  private Snapshot ensureLoaded(String project, boolean force) throws Exception {
    String fp = store.fingerprint(project);
    if (!force && current != null && current.project.equals(project) && current.fingerprint.equals(fp)) return current;
    unloadCurrent();
    Snapshot s = new Snapshot();
    s.project = project;
    s.fingerprint = fp;
    s.dir = store.modelDir(project);
    s.all = getResourceSet();
    s.version = ++versionCounter;
    long t0 = System.currentTimeMillis();
    for (String rel : store.files(project)) {
      Path file = s.dir.resolve(rel);
      Resource r = createResource(file.toString());
      byte[] bytes = Files.readAllBytes(file);
      r.load(new ByteArrayInputStream(bytes), getResourceSet().getLoadOptions());
      addInputResource(r);
      addResourceToIndex(r);
      s.resources.put(rel, r);
      s.resourceSet.add(r);
    }
    // Resolve only the real (lazy) cross references; EcoreUtil.resolveAll would also force
    // every derived reference (inherited memberships, ...) and is ~50x slower.
    for (Resource r : s.resources.values()) EcoreUtil2.resolveLazyCrossReferences(r, CancelIndicator.NullImpl);
    long t1 = System.currentTimeMillis();
    List<Dto.Diagnostic> diags = new ArrayList<>();
    for (Map.Entry<String, Resource> e : s.resources.entrySet()) {
      for (Issue i : validator.validate(e.getValue(), CheckMode.ALL, CancelIndicator.NullImpl)) {
        Dto.Diagnostic d = new Dto.Diagnostic();
        d.file = e.getKey();
        d.severity = i.getSeverity().name().toLowerCase(Locale.ROOT);
        d.message = i.getMessage();
        d.line = i.getLineNumber() == null ? 1 : i.getLineNumber();
        d.column = i.getColumn() == null ? 1 : i.getColumn();
        d.offset = i.getOffset() == null ? 0 : i.getOffset();
        d.length = i.getLength() == null ? 0 : i.getLength();
        diags.add(d);
      }
    }
    s.diagnostics = diags;
    s.parseMs = t1 - t0;
    s.validateMs = System.currentTimeMillis() - t1;
    current = s;
    return s;
  }

  private void unloadCurrent() {
    if (current == null) return;
    ResourceDescriptionsData index =
        ResourceDescriptionsData.ResourceSetAdapter.findResourceDescriptionsData(getResourceSet());
    for (Resource r : current.resources.values()) {
      URI uri = r.getURI();
      r.unload();
      getResourceSet().getResources().remove(r);
      if (index != null) index.removeDescription(uri);
    }
    getInputResources().removeAll(current.resources.values());
    current = null;
  }

  /** Parses arbitrary text in isolation (used by the stateless render endpoint). */
  public <T> T withText(String text, Function<Snapshot, T> fn) throws Exception {
    Path tmp = Files.createTempDirectory("sysmlviz-render");
    try {
      Files.writeString(tmp.resolve("model.sysml"), text, StandardCharsets.UTF_8);
      return call(() -> {
        unloadCurrent();
        Snapshot s = new Snapshot();
        s.project = "$render";
        s.fingerprint = "";
        s.dir = tmp;
        s.version = ++versionCounter;
        Resource r = createResource(tmp.resolve("model.sysml").toString());
        r.load(new ByteArrayInputStream(text.getBytes(StandardCharsets.UTF_8)), getResourceSet().getLoadOptions());
        addInputResource(r);
        addResourceToIndex(r);
        EcoreUtil2.resolveLazyCrossReferences(r, CancelIndicator.NullImpl);
        s.resources.put("model.sysml", r);
        s.resourceSet.add(r);
        current = s;
        try {
          return fn.apply(s);
        } finally {
          unloadCurrent();
        }
      });
    } finally {
      Files.deleteIfExists(tmp.resolve("model.sysml"));
      Files.deleteIfExists(tmp);
    }
  }
}
