package sysmlviz;

import java.util.*;
import org.omg.sysml.lang.sysml.*;

/**
 * Sequence view. Explicit when the root declares messages between its parts ("message ... from
 * a.e to b.f"): parts become lifelines and messages are drawn in declaration order.
 * Otherwise the sequence is derived from an action: the parts that perform its (nested) actions
 * become lifelines, each leaf action is an activation on its performer's lifeline in succession
 * order, and flows between actions of different performers become (derived) messages.
 *
 * Node order is significant: activations are emitted in time order, messages in edge order.
 */
public final class SequenceView extends ViewSupport {
  private static final int MAX_DEPTH = 8;
  private static final String UNPERFORMED = "L:?";

  public SequenceView(ModelService.Snapshot snap) { super(snap, "sequence"); }

  /** Messages declared with the "message" keyword between features of the type. */
  public static boolean hasExplicitMessages(Type t) {
    for (Feature f : t.getOwnedFeature()) if (isMessage(f)) return true;
    return false;
  }

  private static boolean isMessage(Feature f) {
    if (!(f instanceof FlowUsage) || f instanceof SuccessionFlowUsage) return false;
    String text = Sysml.text(f);
    return text != null && text.stripLeading().startsWith("message");
  }

  public Dto.Diagram build(String rootId, Type root) {
    diagram.rootId = rootId;
    diagram.title = root.getName();
    if (hasExplicitMessages(root) || !Sysml.hasSubactions(root)) explicit(root);
    else derived(root);
    return result();
  }

  // ---------------------------------------------------------------- explicit messages

  private void explicit(Type root) {
    Map<String, String> lifelineByName = new LinkedHashMap<>();
    for (Feature f : effectiveFeatures(root)) {
      if (f.getName() == null || !(f instanceof OccurrenceUsage) || f instanceof PortUsage || f instanceof ActionUsage
          || f instanceof AttributeUsage || f instanceof ConnectorAsUsage) continue;
      Dto.Node n = newNode("L:" + f.getName(), f, null, null, 0);
      n.kind = "lifeline";
      n.multiplicity = null;
      n.reference = false;
      lifelineByName.put(f.getName(), n.id);
    }
    for (Feature f : effectiveFeatures(root)) {
      if (!isMessage(f)) continue;
      List<Feature> ends = ((Connector) f).getConnectorEnd();
      if (ends.size() < 2) continue;
      List<String> a = Sysml.endPath(ends.get(0));
      List<String> b = Sysml.endPath(ends.get(1));
      if (a.isEmpty() || b.isEmpty()) continue;
      String label = f.getDeclaredName() != null ? f.getName() : Sysml.connectorLabel((Connector) f, isProject);
      edge("message", lifelineByName.get(a.get(0)), lifelineByName.get(b.get(0)), f, label);
    }
  }

  // ---------------------------------------------------------------- derived from actions

  private record Step(String path, ActionUsage action) {}
  private record FlowRef(String source, String target, Connector connector) {}

  private final List<Step> steps = new ArrayList<>();
  private final List<FlowRef> flows = new ArrayList<>();
  private final Map<String, String> bound = new HashMap<>(); // union-find over parameter paths
  private Map<Feature, Feature> performers;

  private void derived(Type root) {
    performers = ActionFlowView.performers(snap);
    Deque<Type> stack = new ArrayDeque<>();
    stack.push(root);
    collect(root, "r", 1, stack);

    Set<String> leafPaths = new HashSet<>();
    for (Step s : steps) leafPaths.add(s.path());
    Map<String, String> lifelineOf = new HashMap<>();
    boolean anyPerformer = false;
    for (Step s : steps) {
      Feature p = ActionFlowView.performer(performers, s.action());
      String lid = p == null ? UNPERFORMED : "L:" + p.getName();
      if (!nodes.containsKey(lid)) {
        Dto.Node l = p == null ? unperformedLifeline() : newNode(lid, p, null, null, 0);
        l.kind = "lifeline";
        l.multiplicity = null;
        l.reference = false;
      }
      anyPerformer |= p != null;
      lifelineOf.put(s.path(), lid);
    }
    // lifelines first (in order of first appearance), then activations in time order
    List<Dto.Node> lifelines = new ArrayList<>(diagram.nodes);
    for (Step s : steps) {
      Dto.Node a = newNode("A:" + s.path(), s.action(), null, lifelineOf.get(s.path()), 1);
      a.kind = "activation";
    }
    diagram.nodes.sort(Comparator.comparingInt(n -> lifelines.contains(n) ? 0 : 1));

    for (FlowRef f : flows) {
      String a = leafFor(f.source(), leafPaths);
      String b = leafFor(f.target(), leafPaths);
      if (a == null || b == null || lifelineOf.get(a).equals(lifelineOf.get(b))) continue;
      String label = Sysml.connectorLabel(f.connector(), isProject);
      if (label == null) label = f.target().substring(f.target().lastIndexOf('.') + 1);
      edge("derivedMessage", "A:" + a, "A:" + b, f.connector(), label);
    }
    diagram.note = anyPerformer
        ? "Derived from the action flow: lifelines are the parts that perform the actions, messages are flows between actions of different parts, ordered by successions."
        : "Derived from the action flow, but no part performs these actions (no perform statements): all actions are on one lifeline.";
  }

  private Dto.Node unperformedLifeline() {
    Dto.Node n = new Dto.Node();
    n.id = UNPERFORMED;
    n.elementId = UNPERFORMED;
    n.depth = 0;
    n.keyword = "lifeline";
    n.name = "(not performed)";
    nodes.put(n.id, n);
    diagram.nodes.add(n);
    return n;
  }

  /** Inlines composite actions; records leaf steps in succession order, flows and bindings. */
  private void collect(Type ctx, String ctxPath, int depth, Deque<Type> stack) {
    List<Feature> children = new ArrayList<>();
    Map<String, Feature> byName = new HashMap<>();
    List<String[]> order = new ArrayList<>(); // succession pairs by child name
    for (Feature f : effectiveFeatures(ctx)) {
      if (f instanceof TransitionUsage t) {
        order.add(new String[] {first(t.getSource()), first(t.getTarget())});
      } else if (f instanceof Connector c && c.getConnectorEnd().size() >= 2) {
        List<String> a = Sysml.endPath(c.getConnectorEnd().get(0));
        List<String> b = Sysml.endPath(c.getConnectorEnd().get(1));
        if (a.isEmpty() && c.getSourceFeature() != null) a = List.of(String.valueOf(first(c.getSourceFeature())));
        if (b.isEmpty() && !c.getTargetFeature().isEmpty()) b = List.of(String.valueOf(first(c.getTargetFeature().get(0))));
        if (a.isEmpty() || b.isEmpty()) continue;
        String kind = Sysml.connectorKind(c);
        if (kind.equals("succession")) order.add(new String[] {a.get(0), b.get(0)});
        else if (kind.equals("flow") || kind.equals("successionFlow"))
          flows.add(new FlowRef(ctxPath + "." + String.join(".", a), ctxPath + "." + String.join(".", b), c));
        else if (kind.equals("binding"))
          union(ctxPath + "." + String.join(".", a), ctxPath + "." + String.join(".", b));
        if (kind.equals("successionFlow")) order.add(new String[] {a.get(0), b.get(0)});
      } else if (f instanceof ControlNode || ActionFlowView.isAction(f)) {
        children.add(f);
        if (f.getName() != null) byName.put(f.getName(), f);
      }
    }
    for (Feature f : topologicalOrder(children, byName, order)) {
      if (!(f instanceof ActionUsage a) || f instanceof ControlNode) continue;
      String path = ctxPath + "." + (f.getName() != null ? f.getName() : "#" + children.indexOf(f));
      if (depth < MAX_DEPTH && Sysml.hasSubactions(a) && notRecursive(a, stack)) {
        for (Type t : a.getType()) stack.push(t);
        collect(a, path, depth + 1, stack);
        for (int i = 0; i < a.getType().size(); i++) stack.pop();
      } else {
        steps.add(new Step(path, a));
      }
    }
  }

  /** Kahn's algorithm over the succession graph; ties and cycles fall back to declaration order. */
  private static List<Feature> topologicalOrder(List<Feature> children, Map<String, Feature> byName, List<String[]> order) {
    Map<Feature, Set<Feature>> succ = new LinkedHashMap<>();
    Map<Feature, Integer> indeg = new HashMap<>();
    for (Feature c : children) { succ.put(c, new LinkedHashSet<>()); indeg.put(c, 0); }
    for (String[] e : order) {
      Feature a = byName.get(e[0]);
      Feature b = byName.get(e[1]);
      if (a == null || b == null || a == b || !succ.get(a).add(b)) continue;
      indeg.merge(b, 1, Integer::sum);
    }
    List<Feature> out = new ArrayList<>();
    Set<Feature> done = new HashSet<>();
    while (out.size() < children.size()) {
      Feature next = null;
      for (Feature c : children) if (!done.contains(c) && indeg.get(c) == 0) { next = c; break; }
      if (next == null) for (Feature c : children) if (!done.contains(c)) { next = c; break; } // cycle
      done.add(next);
      out.add(next);
      for (Feature s : succ.get(next)) indeg.merge(s, -1, Integer::sum);
    }
    return out;
  }

  /** Leaf action owning the parameter, following bindings into composite actions. */
  private String leafFor(String paramPath, Set<String> leaves) {
    String root = find(paramPath);
    List<String> candidates = new ArrayList<>(List.of(paramPath));
    for (String k : bound.keySet()) if (!k.equals(paramPath) && find(k).equals(root)) candidates.add(k);
    for (String c : candidates) {
      // the parameter may also be nested (flow to port.item): walk up to the owning leaf
      for (String owner = parentPath(c); owner != null; owner = parentPath(owner))
        if (leaves.contains(owner)) return owner;
    }
    return null;
  }

  private static String parentPath(String p) {
    int i = p.lastIndexOf('.');
    return i < 0 ? null : p.substring(0, i);
  }

  private String find(String x) {
    String p = bound.getOrDefault(x, x);
    if (p.equals(x)) return x;
    String r = find(p);
    bound.put(x, r);
    return r;
  }

  private void union(String a, String b) {
    bound.putIfAbsent(a, a);
    bound.putIfAbsent(b, b);
    String ra = find(a), rb = find(b);
    if (!ra.equals(rb)) bound.put(ra, rb);
  }

  private static String first(Feature f) {
    if (f == null) return null;
    return f.getChainingFeature().isEmpty() ? f.getName() : f.getChainingFeature().get(0).getName();
  }

  private static boolean notRecursive(Feature f, Deque<Type> stack) {
    for (Type t : f.getType()) if (stack.contains(t)) return false;
    return true;
  }
}
