package sysmlviz;

import java.util.*;
import org.omg.sysml.lang.sysml.*;

/**
 * Action flow view: the sub-actions of an action definition or usage, nested to full depth,
 * with parameters as pins on the action border, control nodes (start, done, fork, join,
 * decide, merge), successions (incl. guarded transitions), flows and bindings. Node ids are
 * dotted feature-name paths like in the interconnection view, so connector ends written
 * relative to any context resolve by name. Each action carries the part that performs it
 * (perform statements anywhere in the project) as its swimlane.
 */
public final class ActionFlowView extends ViewSupport {
  private static final int MAX_DEPTH = 10;
  private static final String ROOT = "r";

  private record Pending(Feature connector, String contextNode, boolean inherited) {}
  private final List<Pending> pending = new ArrayList<>();
  private final Map<Feature, Feature> performers;

  public ActionFlowView(ModelService.Snapshot snap) {
    super(snap, "action");
    performers = performers(snap);
  }

  /** Sub-actions shown as nodes: action usages that are not connectors, transitions or library features. */
  public static boolean isAction(Feature f) {
    return f instanceof ActionUsage && !(f instanceof ConnectorAsUsage) && !(f instanceof TransitionUsage)
        && !(f instanceof IncludeUseCaseUsage)
        && !(f instanceof PerformActionUsage && f.getOwningType() instanceof PartUsage)
        && !Sysml.isLibrary(f);
  }

  public Dto.Diagram build(String rootId, Type root) {
    diagram.rootId = rootId;
    diagram.title = root.getName();
    Dto.Node rn = newNode(ROOT, root, null, null, 0);
    rn.container = true;
    rn.kind = "action";
    Deque<Type> stack = new ArrayDeque<>();
    stack.push(root);
    expand(root, rn, 1, stack);
    for (Pending p : pending) connect(p);
    return result();
  }

  private void expand(Type ctx, Dto.Node ctxNode, int depth, Deque<Type> stack) {
    int index = 0;
    Set<Type> own = ownTypes(ctx);
    for (Feature f : effectiveFeatures(ctx)) {
      index++;
      boolean inherited = !own.contains(f.getOwningType());
      if (f instanceof Connector || f instanceof TransitionUsage) {
        pending.add(new Pending(f, ctxNode.id, inherited));
      } else if (f.getDirection() != null && !(f instanceof ActionUsage)) {
        Dto.Node pin = newNode(childId(ctxNode, f, index), f, ctxNode.id, ctxNode.treeParent, ctxNode.depth);
        pin.kind = "port";
        pin.keyword = "parameter";
        pin.direction = f.getDirection().getLiteral();
        pin.inherited = inherited;
      } else if (f instanceof ControlNode c) {
        Dto.Node cn = newNode(childId(ctxNode, f, index), c, ctxNode.id, ctxNode.id, depth);
        cn.inherited = inherited;
      } else if (isAction(f)) {
        ActionUsage a = (ActionUsage) f;
        Dto.Node an = newNode(childId(ctxNode, f, index), a, ctxNode.id, ctxNode.id, depth);
        an.inherited = inherited;
        an.lane = performerOf(a);
        if (depth < MAX_DEPTH && notRecursive(a, stack)) {
          for (Type t : a.getType()) stack.push(t);
          expand(a, an, depth + 1, stack);
          for (int i = 0; i < a.getType().size(); i++) stack.pop();
        }
        an.container = nodes.values().stream().anyMatch(n -> an.id.equals(n.parent) && !"port".equals(n.kind));
      }
    }
  }

  // ---------------------------------------------------------------- connectors

  private void connect(Pending p) {
    Feature c = p.connector();
    String kind;
    String a, b, label = null;
    if (c instanceof TransitionUsage t) {
      // guarded "then" after a decide node, or "first x then y" written as transition
      kind = "succession";
      a = resolveFeature(p.contextNode(), t.getSource());
      b = resolveFeature(p.contextNode(), t.getTarget());
      label = guard(t);
    } else if (c instanceof Connector con) {
      List<Feature> ends = con.getConnectorEnd();
      if (ends.size() < 2) return;
      kind = Sysml.connectorKind(con);
      if (kind.equals("connection") || kind.equals("interface") || kind.equals("allocate")) return;
      List<String> pa = Sysml.endPath(ends.get(0));
      List<String> pb = Sysml.endPath(ends.get(1));
      // "then x" shorthand: the source end is implicit (the preceding feature)
      a = pa.isEmpty() ? resolveFeature(p.contextNode(), con.getSourceFeature()) : resolve(p.contextNode(), pa);
      b = pb.isEmpty() ? resolveFeature(p.contextNode(), con.getTargetFeature().isEmpty() ? null : con.getTargetFeature().get(0))
          : resolve(p.contextNode(), pb);
      if (!kind.equals("succession")) label = Sysml.connectorLabel(con, isProject);
      // flows between parameters: label with the item type of the source pin
      if (label == null && kind.contains("low") && a != null && nodes.get(a).type != null) label = nodes.get(a).type;
    } else return;
    Dto.Edge e = edge(kind, a, b, c, label);
    if (e != null) {
      e.inherited = p.inherited();
      e.id = e.id + "@" + p.contextNode();
    }
  }

  private String resolveFeature(String ctx, Feature f) {
    if (f == null) return null;
    List<String> path = new ArrayList<>();
    if (f.getChainingFeature().isEmpty()) path.add(f.getName());
    else for (Feature c : f.getChainingFeature()) path.add(c.getName());
    path.removeIf(Objects::isNull);
    return resolve(ctx, path);
  }

  /**
   * Deepest existing node along ctx + path. "start" and "done" are library features of every
   * action: their control nodes are created in the context on first use.
   */
  private String resolve(String ctx, List<String> path) {
    if (path.isEmpty()) return null;
    for (int len = path.size(); len > 0; len--) {
      String id = ctx + "." + String.join(".", path.subList(0, len));
      if (nodes.containsKey(id)) return id;
    }
    if (path.size() == 1 && (path.get(0).equals("start") || path.get(0).equals("done"))) {
      String id = ctx + "." + path.get(0);
      Dto.Node owner = nodes.get(ctx);
      Dto.Node n = new Dto.Node();
      n.id = id;
      n.elementId = owner.elementId + "/" + path.get(0);
      n.parent = ctx;
      n.treeParent = ctx;
      n.depth = owner.depth + 1;
      n.kind = "control";
      n.keyword = path.get(0);
      n.name = path.get(0);
      nodes.put(id, n);
      diagram.nodes.add(n);
      return id;
    }
    return null;
  }

  private static String guard(TransitionUsage t) {
    for (Expression g : t.getGuardExpression()) {
      String text = Sysml.text(g);
      if (text != null && !text.isBlank()) return "[" + text.trim() + "]";
    }
    return null;
  }

  // ---------------------------------------------------------------- performers (swimlanes)

  private String performerOf(ActionUsage a) {
    Feature p = performer(performers, a);
    return p == null ? null : p.getName();
  }

  /** The part that performs this action (directly, or via a redefined action it performs). */
  static Feature performer(Map<Feature, Feature> performers, Feature a) {
    Feature p = performers.get(a);
    if (p != null) return p;
    for (Redefinition r : a.getOwnedRedefinition())
      if (performers.containsKey(r.getRedefinedFeature())) return performers.get(r.getRedefinedFeature());
    return null;
  }

  /** Performed action feature (last feature of the perform's reference chain) → performing part. */
  static Map<Feature, Feature> performers(ModelService.Snapshot snap) {
    Map<Feature, Feature> out = new HashMap<>();
    for (var r : snap.resources.values())
      for (var it = r.getAllContents(); it.hasNext();) {
        if (!(it.next() instanceof PerformActionUsage p)) continue;
        if (!(p.getOwningType() instanceof Feature performer) || performer instanceof ActionUsage) continue;
        Feature target = performedFeature(p);
        if (target == null || out.containsKey(target)) continue;
        if (performer.getName() == null) continue;
        out.put(target, performer);
      }
    return out;
  }

  static Feature performedFeature(PerformActionUsage p) {
    ReferenceSubsetting rs = p.getOwnedReferenceSubsetting();
    Feature ref = rs == null ? null : rs.getReferencedFeature();
    if (ref == null) return p.getPerformedAction();
    List<Feature> chain = ref.getChainingFeature();
    return chain.isEmpty() ? ref : chain.get(chain.size() - 1);
  }

  // ---------------------------------------------------------------- helpers

  private static boolean notRecursive(Feature f, Deque<Type> stack) {
    for (Type t : f.getType()) if (stack.contains(t)) return false;
    return true;
  }

  private String childId(Dto.Node parent, Feature f, int index) {
    String name = f.getName() != null ? f.getName() : "#" + index;
    String id = parent.id + "." + name;
    return nodes.containsKey(id) ? id + "#" + index : id;
  }
}
