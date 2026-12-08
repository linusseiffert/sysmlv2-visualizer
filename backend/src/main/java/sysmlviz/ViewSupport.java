package sysmlviz;

import java.util.*;
import java.util.function.Predicate;
import org.omg.sysml.lang.sysml.*;

/** Shared node/edge construction for the view extractors. */
abstract class ViewSupport {
  protected final ModelService.Snapshot snap;
  protected final Predicate<Element> isProject;
  protected final Dto.Diagram diagram = new Dto.Diagram();
  protected final Map<String, Dto.Node> nodes = new LinkedHashMap<>();
  private final Set<String> edgeIds = new HashSet<>();

  ViewSupport(ModelService.Snapshot snap, String view) {
    this.snap = snap;
    this.isProject = e -> e != null && snap.resourceSet.contains(e.eResource());
    diagram.view = view;
    diagram.version = snap.version;
  }

  protected Dto.Node newNode(String id, Element e, String parent, String treeParent, int depth) {
    Dto.Node n = new Dto.Node();
    n.id = id;
    n.elementId = Sysml.id(e);
    n.parent = parent;
    n.treeParent = treeParent;
    n.depth = depth;
    n.kind = Sysml.kind(e);
    n.keyword = Sysml.keyword(e);
    n.name = e.getName();
    n.shortName = e.getShortName();
    n.definition = e instanceof Definition;
    if (e instanceof Type t) n.isAbstract = t.isAbstract();
    if (e instanceof Feature f) {
      n.type = Sysml.typeName(f, isProject);
      n.multiplicity = Sysml.multiplicity(f);
    }
    if (e instanceof Usage u) n.reference = Sysml.isReference(u);
    if (e instanceof PortUsage p) {
      n.conjugated = Sysml.isConjugated(p);
      n.direction = Sysml.portDirection(p);
    }
    n.doc = Sysml.doc(e);
    n.source = Sysml.source(e, snap.dir);
    nodes.put(id, n);
    diagram.nodes.add(n);
    return n;
  }

  protected Dto.Edge edge(String kind, String source, String target, Element e, String label) {
    if (source == null || target == null || source.equals(target)) return null;
    String id = kind + ":" + source + "->" + target + (e == null ? "" : "@" + Sysml.id(e));
    if (!edgeIds.add(id)) return null;
    Dto.Edge ed = new Dto.Edge();
    ed.id = id;
    ed.kind = kind;
    ed.source = source;
    ed.target = target;
    ed.label = label;
    if (e != null) {
      ed.elementId = Sysml.id(e);
      ed.src = Sysml.source(e, snap.dir);
    }
    diagram.edges.add(ed);
    return ed;
  }

  protected static Dto.Compartment compartment(Dto.Node n, String title) {
    for (Dto.Compartment c : n.compartments) if (c.title.equals(title)) return c;
    Dto.Compartment c = new Dto.Compartment();
    c.title = title;
    n.compartments.add(c);
    return c;
  }

  protected void line(Dto.Node n, String title, String text, Element e, boolean inherited) {
    Dto.Line l = new Dto.Line();
    l.text = (inherited ? "^" : "") + text;
    l.elementId = Sysml.id(e);
    l.inherited = inherited;
    l.source = Sysml.source(e, snap.dir);
    compartment(n, title).lines.add(l);
  }

  /** "name : Type [mult]" with direction prefix for parameters. */
  protected String featureText(Feature f) {
    StringBuilder sb = new StringBuilder();
    if (f.getDirection() != null) sb.append(f.getDirection().getLiteral()).append(' ');
    sb.append(f.getName() == null ? "" : f.getName());
    String t = Sysml.typeName(f, isProject);
    if (t != null) sb.append(" : ").append(t);
    String m = Sysml.multiplicity(f);
    if (m != null) sb.append(' ').append(m);
    return sb.toString();
  }

  /** Effective features (owned + inherited) that come from the project, not the library. */
  protected List<Feature> effectiveFeatures(Type t) {
    List<Feature> out = new ArrayList<>();
    for (Feature f : t.getFeature())
      if (isProject.test(f) && !f.isEnd() && !Sysml.removed(f)) out.add(f);
    return out;
  }

  /** Compartment lines for attributes, ports, perform actions, parameters and constraints. */
  protected void addFeatureCompartments(Dto.Node n, Type owner, boolean withPorts, boolean withInheritedUsages) {
    for (Feature f : effectiveFeatures(owner)) {
      boolean inherited = f.getOwningType() != owner;
      if (f instanceof PerformActionUsage p) {
        ActionUsage a = p.getPerformedAction();
        String text = a != null && a != p && a.getName() != null ? qualifiedTail(a) : p.getName();
        line(n, "perform actions", text, p, inherited);
      } else if (f instanceof ExhibitStateUsage x) {
        line(n, "exhibit states", x.getName(), x, inherited);
      } else if (f instanceof AttributeUsage) {
        if (f.getName() != null) line(n, "attributes", featureText(f), f, inherited);
      } else if (f instanceof PortUsage) {
        if (withPorts && f.getName() != null) line(n, "ports", featureText(f), f, inherited);
      } else if (f instanceof ConnectorAsUsage) {
        // drawn as edges by the views
      } else if (f instanceof AssertConstraintUsage a && !(f instanceof SatisfyRequirementUsage)) {
        line(n, "constraints", a.getName() != null ? a.getName() : "assert constraint", a, inherited);
      } else if (f.getDirection() != null && f.getName() != null && (owner instanceof ActionDefinition || owner instanceof ActionUsage)) {
        line(n, "parameters", featureText(f), f, inherited);
      } else if (withInheritedUsages && inherited && f instanceof Usage && f.getName() != null) {
        line(n, plural(Sysml.keyword(f)), featureText(f), f, true);
      }
    }
  }

  /** e.g. monitorTurbine.acquire for a performed action owned by a usage. */
  private static String qualifiedTail(Feature a) {
    Element owner = a.getOwner();
    if (owner instanceof Feature of && of.getName() != null && !(owner instanceof Definition)) return of.getName() + "." + a.getName();
    if (owner instanceof Definition d && d.getName() != null) return d.getName() + "::" + a.getName();
    return a.getName();
  }

  protected static String plural(String keyword) {
    if (keyword.endsWith("s")) return keyword;
    if (keyword.equals("ref")) return "references";
    return keyword + "s";
  }

  /** The type itself, its types and the features it redefines: what counts as "owned" (not inherited). */
  protected static Set<Type> ownTypes(Type t) {
    Set<Type> own = new HashSet<>();
    Deque<Type> q = new ArrayDeque<>(List.of(t));
    while (!q.isEmpty()) {
      Type x = q.poll();
      if (!own.add(x)) continue;
      if (x instanceof Feature f) {
        for (Type ty : f.getType()) {
          own.add(ty);
          if (ty instanceof ConjugatedPortDefinition c && c.getOriginalPortDefinition() != null) own.add(c.getOriginalPortDefinition());
        }
        for (Redefinition r : f.getOwnedRedefinition()) if (r.getRedefinedFeature() != null) q.add(r.getRedefinedFeature());
      }
    }
    return own;
  }

  public Dto.Diagram result() { return diagram; }
}
