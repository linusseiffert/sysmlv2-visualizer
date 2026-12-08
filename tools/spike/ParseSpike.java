import java.nio.file.*;
import java.util.*;
import java.util.stream.*;
import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.emf.ecore.util.EcoreUtil;
import org.eclipse.xtext.util.CancelIndicator;
import org.eclipse.xtext.validation.*;
import org.omg.sysml.lang.sysml.*;
import com.google.inject.Injector;

/**
 * Phase-0 spike: parse a multi-file SysML v2 project headlessly with the OMG Pilot
 * Implementation, report timings and diagnostics, and dump a compact element tree.
 * Usage: java -cp <pilot-all.jar>:. ParseSpike <sysml.library dir> <file-or-dir>...
 */
public class ParseSpike extends org.omg.sysml.io.SysMLUtil {
  ParseSpike() { super(new org.omg.sysml.interactive.StrictShadowingResourceDescriptionData()); }

  public static void main(String[] a) throws Exception {
    long t0 = System.currentTimeMillis();
    org.omg.kerml.xtext.KerMLStandaloneSetup.doSetup();
    Injector inj = new org.omg.sysml.xtext.SysMLStandaloneSetup().createInjectorAndDoEMFRegistration();
    // EMF's generic EObjectValidator evaluates every derived property of every element
    // (~60% of validation time); the SysML-specific rules live in the Xtext validators.
    for (Object v : org.eclipse.emf.ecore.EValidator.Registry.INSTANCE.values())
      if (v instanceof org.eclipse.xtext.validation.CompositeEValidator c) {
        c.setUseEObjectValidator(false);
        c.getContents().removeIf(e -> e.getDelegate().getClass() == org.eclipse.emf.ecore.util.EObjectValidator.class);
      }
    ParseSpike s = new ParseSpike();
    s.setVerbose(false);
    String lib = Path.of(a[0]).toAbsolutePath().normalize().toString();
    org.omg.sysml.util.SysMLLibraryUtil.setModelLibraryDirectory(lib);
    s.readAll(lib + "/Kernel Libraries", false, ".kerml");
    s.readAll(lib + "/Systems Library", false, ".sysml");
    s.readAll(lib + "/Domain Libraries", false, ".sysml");
    System.out.println("library loaded ms=" + (System.currentTimeMillis() - t0));

    List<Path> files = new ArrayList<>();
    for (int i = 1; i < a.length; i++) {
      Path p = Path.of(a[i]).toAbsolutePath().normalize();
      if (Files.isDirectory(p)) try (Stream<Path> w = Files.walk(p)) {
        w.filter(f -> f.toString().endsWith(".sysml")).sorted().forEach(files::add);
      } else files.add(p);
    }

    IResourceValidator validator = inj.getInstance(IResourceValidator.class);
    for (int run = 0; run < 3; run++) {
      long t1 = System.currentTimeMillis();
      for (Resource old : new ArrayList<>(s.getInputResources())) {
        old.unload(); s.getResourceSet().getResources().remove(old);
      }
      s.getInputResources().clear();
      List<Resource> rs = new ArrayList<>();
      for (Path f : files) {
        Resource r = s.createResource(f.toString());
        r.load(Files.newInputStream(f), s.getResourceSet().getLoadOptions());
        s.addInputResource(r);
        s.addResourceToIndex(r);
        rs.add(r);
      }
      long t2 = System.currentTimeMillis();
      // resolve only real (lazy) cross references, not derived ones
      rs.forEach(r -> org.eclipse.xtext.EcoreUtil2.resolveLazyCrossReferences(r, CancelIndicator.NullImpl));
      long t3 = System.currentTimeMillis();
      List<String> issues = new ArrayList<>();
      for (Resource r : rs)
        for (Issue i : validator.validate(r, CheckMode.ALL, CancelIndicator.NullImpl))
          issues.add("  " + i.getSeverity() + " " + Path.of(r.getURI().toFileString()).getFileName()
              + ":" + i.getLineNumber() + ": " + i.getMessage());
      long t4 = System.currentTimeMillis();
      System.out.println("files=" + files.size() + " parse=" + (t2 - t1) + "ms resolve=" + (t3 - t2)
          + "ms validate=" + (t4 - t3) + "ms issues=" + issues.size());
      if (run == 0) {
        issues.forEach(System.out::println);
        for (Resource r : rs) dump((Namespace) r.getContents().get(0), 0);
      }
    }
  }

  /** Resolve a connector end to its dotted feature path, e.g. tank.fuelOut.fuel. */
  static String endPath(Feature end) {
    Feature ref = end.getOwnedReferenceSubsetting() != null
        ? end.getOwnedReferenceSubsetting().getReferencedFeature() : null;
    String base = ref == null ? "?" : ref.getChainingFeature().isEmpty() ? ref.getName()
        : ref.getChainingFeature().stream().map(Feature::getName).collect(Collectors.joining("."));
    for (Feature nested : end.getOwnedFeature())
      if (!nested.getOwnedRedefinition().isEmpty() || !nested.getOwnedSubsetting().isEmpty())
        base += "." + nested.getName();
    return base;
  }

  /** Compact dump: packages, definitions, named usages and connectors only. */
  static void dump(Element e, int d) {
    if (d > 8 || !(e instanceof Namespace ns)) return;
    for (Element m : ns.getOwnedMember()) {
      boolean show = m instanceof org.omg.sysml.lang.sysml.Package || m instanceof Definition
          || m instanceof Connector || m instanceof PerformActionUsage
          || (m instanceof Usage && m.getName() != null);
      if (!show) continue;
      StringBuilder x = new StringBuilder();
      if (m instanceof Feature f && !f.getType().isEmpty() && f.getOwnedTyping().size() > 0)
        x.append(" : ").append(f.getType().get(0).getName());
      if (m instanceof Feature f && !f.getOwnedRedefinition().isEmpty())
        x.append(" :>> ").append(f.getOwnedRedefinition().get(0).getRedefinedFeature().getName());
      if (m instanceof Feature f && f.getMultiplicity() instanceof MultiplicityRange mr && mr.getOwningType() == f)
        x.append(" [").append(mr.getLowerBound() == null ? "" : bound(mr.getLowerBound()))
         .append("..").append(bound(mr.getUpperBound())).append("]");
      if (m instanceof Definition t && !t.getOwnedSpecialization().isEmpty())
        x.append(" :> ").append(t.getOwnedSpecialization().get(0).getGeneral().getName());
      if (m instanceof Connector c)
        x.append(" ends=").append(c.getConnectorEnd().stream().map(ParseSpike::endPath).toList());
      if (m instanceof TransitionUsage t)
        x.append(" ").append(name(t.getSource())).append(" -> ").append(name(t.getTarget()));
      if (m instanceof PerformActionUsage p && p.getPerformedAction() != null)
        x.append(" performs ").append(p.getPerformedAction().getQualifiedName());
      if (m instanceof Type t && t instanceof Usage && !(m instanceof Connector)) {
        long inherited = t.getInheritedMembership().stream()
            .filter(mem -> mem.getMemberElement() instanceof PortUsage || mem.getMemberElement() instanceof PartUsage)
            .map(mem -> String.valueOf(mem.getMemberElement().getQualifiedName()))
            .filter(q -> !q.matches("^(Parts|Items|Occurrences|Objects|Ports|Base|null)\\b.*"))
            .count();
        if (inherited > 0) x.append(" (+").append(inherited).append(" inherited ports/parts)");
      }
      System.out.println("  ".repeat(d) + m.eClass().getName() + " " + m.getName() + x);
      dump(m, d + 1);
    }
  }

  static String bound(Expression e) {
    if (e instanceof LiteralInteger li) return String.valueOf(li.getValue());
    if (e instanceof LiteralInfinity) return "*";
    return e == null ? "" : "?";
  }

  static String name(Element e) { return e == null ? "?" : e.getName(); }
}
