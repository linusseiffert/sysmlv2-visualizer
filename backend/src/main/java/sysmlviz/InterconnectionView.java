package sysmlviz;

import java.util.*;
import org.omg.sysml.lang.sysml.*;

/**
 * Interconnection view: the effective (owned + inherited, redefinitions applied, [0] removed)
 * part structure of a definition or usage, nested to full depth, with ports on the part
 * boundaries and connectors (connections, interfaces, bindings, flows) between them.
 * Node ids are dotted feature-name paths ("r.engine.torqueOut"), so connector ends written
 * relative to any context resolve by name.
 */
public final class InterconnectionView extends ViewSupport {
  private static final int MAX_DEPTH = 12;
  private static final String ROOT = "r";

  private record Pending(Connector connector, String contextNode, boolean inherited) {}
  private final List<Pending> connectors = new ArrayList<>();

  public InterconnectionView(ModelService.Snapshot snap) { super(snap, "interconnection"); }

  public Dto.Diagram build(String rootId, Type root) {
    diagram.rootId = rootId;
    diagram.title = root.getName();
    Dto.Node rn = newNode(ROOT, root, null, null, 0);
    rn.container = true;
    Deque<Type> stack = new ArrayDeque<>();
    stack.push(root);
    expand(root, rn, 1, stack);
    for (Pending p : connectors) connect(p);
    return result();
  }

  private void expand(Type ctx, Dto.Node ctxNode, int depth, Deque<Type> stack) {
    int index = 0;
    Set<Type> own = ownTypes(ctx);
    for (Feature f : effectiveFeatures(ctx)) {
      index++;
      boolean inherited = !own.contains(f.getOwningType());
      if (f instanceof ConnectorAsUsage || f instanceof Connector) {
        connectors.add(new Pending((Connector) f, ctxNode.id, inherited));
      } else if (f instanceof PortUsage p) {
        Dto.Node pn = newNode(childId(ctxNode, f, index), p, ctxNode.id, ctxNode.treeParent, ctxNode.depth);
        pn.inherited = inherited;
      } else if (f instanceof PartUsage || f instanceof ItemUsage && f.getOwningType() instanceof PartDefinition) {
        if (f instanceof ConnectorAsUsage) continue;
        Dto.Node cn = newNode(childId(ctxNode, f, index), f, ctxNode.id, ctxNode.id, depth);
        cn.inherited = inherited;
        cn.container = true;
        compartments(cn, f);
        if (f instanceof Usage u && Sysml.isReference(u)) {
          // references are not composite: show their boundary (ports) but not their insides
          cn.reference = true;
          Set<Type> refOwn = ownTypes(f);
          int pi = 0;
          for (Feature g : effectiveFeatures(f))
            if (g instanceof PortUsage rp) newNode(childId(cn, g, ++pi), rp, cn.id, cn.treeParent, cn.depth).inherited = !refOwn.contains(g.getOwningType());
        } else if (depth < MAX_DEPTH && notRecursive(f, stack)) {
          List<Type> types = Sysml.projectTypes(f, isProject);
          types.forEach(stack::push);
          expand(f, cn, depth + 1, stack);
          types.forEach(t -> stack.pop());
        }
      } else if (f instanceof PerformActionUsage || f instanceof AttributeUsage || f instanceof ExhibitStateUsage) {
        // compartments are filled for the context node in compartments()
      }
    }
  }

  /**
   * Types whose features count as the element's own: the element, its direct definitions and
   * the features it redefines. Features from supertypes of those are "inherited" (^).
   */
  private static Set<Type> ownTypes(Type t) {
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

  private void compartments(Dto.Node n, Feature f) {
    if (f instanceof Type t) {
      Set<Type> own = ownTypes(t);
      for (Feature g : effectiveFeatures(t)) {
        boolean inherited = !own.contains(g.getOwningType());
        if (g instanceof PerformActionUsage p) {
          ActionUsage a = p.getPerformedAction();
          String text = a != null && a != p && a.getName() != null && a.getOwner() instanceof Feature of && of.getName() != null
              ? of.getName() + "." + a.getName() : p.getName();
          line(n, "perform actions", text, p, inherited);
        } else if (g instanceof AttributeUsage && g.getName() != null) {
          line(n, "attributes", featureText(g), g, inherited);
        }
      }
    }
  }

  private static boolean notRecursive(Feature f, Deque<Type> stack) {
    for (Type t : f.getType()) if (stack.contains(t)) return false;
    return true;
  }

  private String childId(Dto.Node parent, Feature f, int index) {
    String name = f.getName() != null ? f.getName() : "#" + index;
    String id = parent.id + "." + name;
    return nodes.containsKey(id) ? id + "#" + index : id;
  }

  private void connect(Pending p) {
    Connector c = p.connector();
    List<Feature> ends = c.getConnectorEnd();
    if (ends.size() < 2) return;
    String kind = Sysml.connectorKind(c);
    String label = Sysml.connectorLabel(c, isProject);
    // n-ary connectors: draw from the first end to each other end
    String a = resolve(p.contextNode(), Sysml.endPath(ends.get(0)));
    for (int i = 1; i < ends.size(); i++) {
      String b = resolve(p.contextNode(), Sysml.endPath(ends.get(i)));
      Dto.Edge e = edge(kind, a, b, c, label);
      if (e != null) {
        e.inherited = p.inherited();
        e.id = e.id + "@" + p.contextNode();
      }
    }
  }

  /** Deepest existing node along ctx + path (e.g. a flow to port.item ends at the port). */
  private String resolve(String ctx, List<String> path) {
    if (path.isEmpty()) return null;
    for (int len = path.size(); len > 0; len--) {
      String id = ctx + "." + String.join(".", path.subList(0, len));
      if (nodes.containsKey(id)) return id;
    }
    return null;
  }
}
