package sysmlviz;

import java.util.*;
import org.eclipse.emf.common.util.TreeIterator;
import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.resource.Resource;
import org.omg.sysml.lang.sysml.*;

/**
 * General (structure) view. The server always emits the SysML v2 canonical form:
 * usages are nodes, connected to their owner by composition/reference edges and to their
 * definition by typing edges. The client can fold usages into compact def-to-def edges.
 */
public final class GeneralView extends ViewSupport {
  public static final String PROJECT_ROOT = "$project";

  public GeneralView(ModelService.Snapshot snap) { super(snap, "general"); }

  public Dto.Diagram build(String rootId, Element root) {
    diagram.rootId = rootId;
    if (root == null) {
      diagram.title = snap.project;
      for (Namespace ns : snap.roots()) members(ns, null, 1);
    } else if (root instanceof org.omg.sysml.lang.sysml.Package p) {
      diagram.title = p.getName();
      members(p, null, 1);
    } else if (root instanceof Type t) {
      diagram.title = t.getName();
      decomposition(t);
    } else {
      throw new HttpError(400, "general view needs a package, definition or usage");
    }
    relationships();
    return result();
  }

  // ------------------------------------------------------------------ model view mode

  /**
   * The exposed elements of a model view: each as its node, nested in exposed packages, owned
   * usages connected to their exposed owner. Features that are compartment lines of a shown owner
   * get no node of their own.
   */
  public Dto.Diagram buildExposed(String rootId, String title, List<Element> exposed) {
    diagram.rootId = rootId;
    diagram.title = title;
    Set<Element> set = new HashSet<>(exposed);
    for (Element e : exposed) exposedNode(e, set);
    relationships();
    return result();
  }

  private Dto.Node exposedNode(Element e, Set<Element> set) {
    String id = Sysml.id(e);
    if (nodes.containsKey(id)) return nodes.get(id);
    Element anc = e.getOwner();
    while (anc != null && !set.contains(anc)) anc = anc.getOwner();
    Dto.Node owner = anc == null ? null : exposedNode(anc, set);
    boolean nodeWorthy = e instanceof org.omg.sysml.lang.sysml.Package || e instanceof Definition
        || e instanceof Usage u && isNodeUsage(u);
    if (!nodeWorthy && (owner != null && anc == e.getOwner() || !(e instanceof Usage) || e.getName() == null)) return null;
    String container = owner == null ? null : owner.container ? owner.id : owner.parent;
    Dto.Node n = newNode(id, e, container, owner == null ? null : owner.id, owner == null ? 1 : owner.depth + 1);
    if (e instanceof org.omg.sysml.lang.sysml.Package) n.container = true;
    else if (e instanceof Definition d) addFeatureCompartments(n, d, true, true);
    else if (e instanceof Type t) ownedCompartments(n, t);
    if (owner != null && !owner.container && e instanceof Usage u)
      edge(u.isReference() || !u.isComposite() ? "reference" : "composition", owner.id, n.id, u, null);
    return n;
  }

  // ------------------------------------------------------------------ package mode

  private void members(Namespace ns, String container, int depth) {
    for (Element m : ns.getOwnedMember()) {
      if (m instanceof org.omg.sysml.lang.sysml.Package p) {
        Dto.Node n = newNode(Sysml.id(p), p, container, container, depth);
        n.container = true;
        members(p, n.id, depth + 1);
      } else if (m instanceof ConjugatedPortDefinition) {
        // shown via its original port definition
      } else if (m instanceof Definition d) {
        Dto.Node n = newNode(Sysml.id(d), d, container, container, depth);
        addFeatureCompartments(n, d, true, true);
        usageTree(d, n, container, depth + 1);
      } else if (m instanceof Usage u && isNodeUsage(u)) {
        Dto.Node n = newNode(Sysml.id(u), u, container, container, depth);
        ownedCompartments(n, u);
        usageTree(u, n, container, depth + 1);
      }
    }
  }

  // ------------------------------------------------------------------ decomposition mode

  private void decomposition(Type root) {
    Dto.Node rn = newNode(Sysml.id(root), root, null, null, 0);
    if (root instanceof Definition) addFeatureCompartments(rn, root, true, true);
    else ownedCompartments(rn, root);
    usageTree(root, rn, null, 1);
    // supertypes of the root
    for (Specialization s : root.getOwnedSpecialization()) {
      if (s instanceof FeatureTyping || s instanceof ReferenceSubsetting) continue;
      Type g = s.getGeneral();
      if (isProject.test(g) && !nodes.containsKey(Sysml.id(g))) {
        Dto.Node n = newNode(Sysml.id(g), g, null, rn.id, 1);
        addFeatureCompartments(n, g, true, true);
      }
    }
    // definitions of the usages, recursively (breadth first, each definition once)
    Deque<Dto.Node> queue = new ArrayDeque<>(diagram.nodes);
    Map<String, Element> byId = new HashMap<>();
    collectElements(byId);
    while (!queue.isEmpty()) {
      Dto.Node un = queue.poll();
      Element e = byId.get(un.elementId);
      if (!(e instanceof Usage u)) continue;
      for (Type t : Sysml.projectTypes(u, isProject)) {
        String id = Sysml.id(t);
        if (nodes.containsKey(id) || !(t instanceof Definition d)) continue;
        Dto.Node dn = newNode(id, d, null, un.id, un.depth + 1);
        addFeatureCompartments(dn, d, true, true);
        int before = diagram.nodes.size();
        usageTree(d, dn, null, un.depth + 2);
        collectElements(byId);
        queue.addAll(diagram.nodes.subList(before, diagram.nodes.size()));
      }
    }
  }

  private void collectElements(Map<String, Element> byId) {
    for (Resource r : snap.resources.values())
      for (TreeIterator<EObject> it = r.getAllContents(); it.hasNext();) {
        EObject o = it.next();
        if (o instanceof Element el && nodes.containsKey(Sysml.id(el))) byId.putIfAbsent(Sysml.id(el), el);
      }
  }

  // ------------------------------------------------------------------ usages

  private void usageTree(Type owner, Dto.Node ownerNode, String container, int depth) {
    if (depth > 24) return;
    for (Feature f : owner.getOwnedFeature()) {
      if (!(f instanceof Usage u) || !isNodeUsage(u)) continue;
      String id = Sysml.id(u);
      if (nodes.containsKey(id)) continue;
      Dto.Node n = newNode(id, u, container, ownerNode.id, depth);
      ownedCompartments(n, u);
      edge(u.isReference() || !u.isComposite() ? "reference" : "composition", ownerNode.id, n.id, u, null);
      usageTree(u, n, container, depth + 1);
    }
  }

  /** Usages drawn as their own nodes; everything else becomes compartment text or edges. */
  private boolean isNodeUsage(Usage u) {
    if (u.getName() == null || u.isEnd() || u.getDirection() != null || Sysml.removed(u)) return false;
    if (u.getOwner() instanceof Connector) return false;
    if (u instanceof PortUsage || u instanceof AttributeUsage || u instanceof ConnectorAsUsage
        || u instanceof PerformActionUsage || u instanceof ExhibitStateUsage || u instanceof TransitionUsage
        || u instanceof AssertConstraintUsage || u instanceof ControlNode || u instanceof EventOccurrenceUsage)
      return false;
    if (u.getOwningMembership() instanceof ObjectiveMembership) return false;
    if (u.getOwningMembership() instanceof StateSubactionMembership) return false;
    return u instanceof OccurrenceUsage || u instanceof ReferenceUsage;
  }

  /** Compartments of a usage node: only what is written in the usage itself. */
  private void ownedCompartments(Dto.Node n, Type u) {
    for (Feature f : u.getOwnedFeature()) {
      if (Sysml.removed(f) || f.getName() == null && !(f instanceof PerformActionUsage)) continue;
      if (f instanceof PerformActionUsage p) {
        ActionUsage a = p.getPerformedAction();
        line(n, "perform actions", a != null && a != p && a.getName() != null && a.getOwner() instanceof Feature of && of.getName() != null
            ? of.getName() + "." + a.getName() : p.getName(), p, false);
      } else if (f instanceof AttributeUsage) line(n, "attributes", featureText(f), f, false);
      else if (f instanceof PortUsage) line(n, "ports", featureText(f), f, false);
      else if (f.getDirection() != null) line(n, "parameters", featureText(f), f, false);
    }
  }

  // ------------------------------------------------------------------ relationships

  private void relationships() {
    Map<String, Element> byId = new HashMap<>();
    List<SatisfyRequirementUsage> satisfies = new ArrayList<>();
    List<Dependency> dependencies = new ArrayList<>();
    List<AllocationUsage> allocations = new ArrayList<>();
    for (Resource r : snap.resources.values())
      for (TreeIterator<EObject> it = r.getAllContents(); it.hasNext();) {
        EObject o = it.next();
        if (o instanceof SatisfyRequirementUsage s) satisfies.add(s);
        else if (o instanceof Dependency d) dependencies.add(d);
        else if (o instanceof AllocationUsage a) allocations.add(a);
        if (o instanceof Element el) {
          String id = Sysml.id(el);
          if (nodes.containsKey(id)) byId.putIfAbsent(id, el);
        }
      }

    for (Dto.Node n : new ArrayList<>(diagram.nodes)) {
      Element e = byId.get(n.elementId);
      if (e instanceof Definition d) {
        for (Specialization s : d.getOwnedSpecialization())
          if (!(s instanceof FeatureTyping)) edge("specialization", n.id, nodeOf(s.getGeneral()), s, null);
      } else if (e instanceof Usage u) {
        for (FeatureTyping t : u.getOwnedTyping()) {
          Type type = t.getType() instanceof ConjugatedPortDefinition c ? c.getOriginalPortDefinition() : t.getType();
          edge("typing", n.id, nodeOf(type), t, null);
        }
        for (Subsetting s : u.getOwnedSubsetting()) {
          if (s instanceof ReferenceSubsetting) continue;
          Dto.Edge ed = edge("specialization", n.id, nodeOf(s.getSubsettedFeature()), s, null);
          if (ed != null) ed.label = s instanceof Redefinition ? "redefines" : "subsets";
        }
      }
    }
    for (SatisfyRequirementUsage s : satisfies)
      edge("satisfy", nodeOf(Sysml.referent(s.getSatisfyingFeature())), nodeOf(s.getSatisfiedRequirement()), s, null);
    for (Dependency d : dependencies)
      for (Element c : d.getClient()) for (Element t : d.getSupplier()) edge("dependency", nodeOf(c), nodeOf(t), d, null);
    for (AllocationUsage a : allocations) {
      List<Feature> ends = a.getRelatedFeature();
      if (ends.size() == 2) edge("allocate", nodeOf(ends.get(0)), nodeOf(ends.get(1)), a, a.getDeclaredName());
    }
  }

  /** Node for an element, walking up redefinition/feature chains when the element itself is not shown. */
  private String nodeOf(Element e) {
    Set<Element> seen = new HashSet<>();
    while (e != null && seen.add(e)) {
      String id = Sysml.id(e);
      if (nodes.containsKey(id)) return id;
      if (e instanceof Feature f && !f.getChainingFeature().isEmpty()) {
        List<Feature> chain = f.getChainingFeature();
        e = chain.get(chain.size() - 1);
        continue;
      }
      return null;
    }
    return null;
  }
}
