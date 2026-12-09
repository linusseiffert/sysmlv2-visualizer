package sysmlviz;

import java.util.*;
import org.omg.sysml.lang.sysml.*;

/**
 * State machine view: a state definition or usage with its sub-states nested inside (to full
 * depth), entry/do/exit actions as a compartment, the initial transition from a start dot,
 * transitions labelled "trigger [guard] / effect" (self transitions included) and final states.
 * Sub-states of a parallel state are regions. Opened on a part, it shows each state machine the
 * part exhibits. Node ids are dotted name paths, so transition ends resolve by name.
 */
public final class StateView extends ViewSupport {
  private static final int MAX_DEPTH = 12;

  private record Pending(Feature t, String contextNode, boolean inherited) {}
  private final List<Pending> pending = new ArrayList<>();
  private final Set<String> edgeIds = new HashSet<>();

  public StateView(ModelService.Snapshot snap) { super(snap, "state"); }

  /** True for states with sub-states or transitions: the ones that have a state diagram. */
  static boolean isStateMachine(Element e) {
    if (!(e instanceof StateDefinition || e instanceof StateUsage)) return false;
    for (Feature f : ((Type) e).getFeature())
      if (Sysml.isLibrary(f)) continue;
      else if (f instanceof TransitionUsage || isSubstate(f)) return true;
    return false;
  }

  /** Parts that exhibit a state machine get the view too. */
  static boolean exhibitsStates(Element e) {
    if (!(e instanceof PartDefinition || e instanceof PartUsage)) return false;
    for (Feature f : ((Type) e).getFeature()) if (f instanceof ExhibitStateUsage x && !Sysml.isLibrary(x) && !Sysml.removed(x)) return true;
    return false;
  }

  private static boolean isSubstate(Feature f) {
    return f instanceof StateUsage && !(f instanceof ExhibitStateUsage) && !(f.getOwningMembership() instanceof StateSubactionMembership)
        && !Sysml.isLibrary(f) && !Sysml.removed(f);
  }

  public Dto.Diagram build(String rootId, Type root) {
    diagram.rootId = rootId;
    diagram.title = root.getName();
    if (root instanceof StateDefinition || root instanceof StateUsage) {
      machine("s", root, null, 0);
    } else {
      // a part: one frame per exhibited state machine
      int i = 0;
      for (Feature f : root.getFeature())
        if (f instanceof ExhibitStateUsage x && !Sysml.isLibrary(x) && !Sysml.removed(x)) machine("x" + (++i), x, null, 0);
    }
    for (Pending p : pending) connect(p);
    return result();
  }

  private void machine(String id, Type state, String parent, int depth) {
    Dto.Node n = newNode(id, state, parent, parent, depth);
    n.container = true;
    if (state instanceof ExhibitStateUsage) {
      n.keyword = "exhibit state";
      n.reference = false;
    }
    behaviors(n, state);
    Deque<Type> stack = new ArrayDeque<>(List.of(state));
    stack.addAll(state instanceof Feature f ? f.getType() : List.of());
    expand(state, n, depth + 1, stack);
  }

  private void expand(Type ctx, Dto.Node ctxNode, int depth, Deque<Type> stack) {
    int index = 0;
    Set<Type> own = ownTypes(ctx);
    boolean parallel = isParallel(ctx);
    for (Feature f : ctx.getFeature()) {
      index++;
      if (!isProject.test(f) || Sysml.removed(f)) continue;
      boolean inherited = !own.contains(f.getOwningType());
      if (f instanceof TransitionUsage || f instanceof SuccessionAsUsage) {
        // a plain succession is the initial transition ("entry; then off;")
        pending.add(new Pending(f, ctxNode.id, inherited));
      } else if (isSubstate(f)) {
        StateUsage s = (StateUsage) f;
        Dto.Node sn = newNode(childId(ctxNode, f, index), s, ctxNode.id, ctxNode.id, depth);
        sn.inherited = inherited;
        sn.keyword = parallel ? "region" : "";
        sn.kind = parallel ? "region" : "state";
        sn.multiplicity = null;
        behaviors(sn, s);
        if (depth < MAX_DEPTH && notRecursive(s, stack)) {
          for (Type t : s.getType()) stack.push(t);
          expand(s, sn, depth + 1, stack);
          for (int i = 0; i < s.getType().size(); i++) stack.pop();
        }
        sn.container = nodes.values().stream().anyMatch(x -> sn.id.equals(x.parent));
      }
    }
  }

  /** A parallel state (its sub-states are regions), also via the definition of a usage. */
  private static boolean isParallel(Type t) {
    if (t instanceof StateDefinition d) return d.isParallel();
    if (t instanceof StateUsage u) {
      if (u.isParallel()) return true;
      for (Type ty : u.getType()) if (ty instanceof StateDefinition d && d.isParallel()) return true;
    }
    return false;
  }

  /** "entry / checkFuel", "do / run", "exit / cool" lines (owned or inherited). */
  private void behaviors(Dto.Node n, Type state) {
    for (Feature f : state.getFeature()) {
      if (!(f.getOwningMembership() instanceof StateSubactionMembership m) || !isProject.test(f)) continue;
      String text = actionText(f, null);
      if (text == null) continue; // an empty "entry;" only marks the initial transition
      line(n, "actions", m.getKind().getLiteral() + " / " + text, f, f.getOwningType() != state && !ownTypes(state).contains(f.getOwningType()));
    }
  }

  // ---------------------------------------------------------------- transitions

  private void connect(Pending p) {
    Feature t = p.t();
    Feature from, to;
    String label = null;
    if (t instanceof TransitionUsage tu) {
      from = tu.getSource();
      to = tu.getTarget();
      label = label(tu);
    } else {
      Connector c = (Connector) t;
      from = c.getSourceFeature();
      to = c.getTargetFeature().isEmpty() ? null : c.getTargetFeature().get(0);
    }
    String a = end(p.contextNode(), from, true);
    String b = end(p.contextNode(), to, false);
    if (a == null || b == null) return;
    String id = "transition:" + a + "->" + b + "@" + Sysml.id(t) + "@" + p.contextNode();
    if (!edgeIds.add(id)) return;
    Dto.Edge e = new Dto.Edge();
    e.id = id;
    e.kind = "transition";
    e.source = a;
    e.target = b; // a self transition (a == b) is drawn as a loop
    e.label = label;
    e.elementId = Sysml.id(t);
    e.src = Sysml.source(t, snap.dir);
    e.inherited = p.inherited();
    diagram.edges.add(e);
  }

  /** Transition end: a state by name path, the start dot for the entry action, or the final state. */
  private String end(String ctx, Feature f, boolean source) {
    if (f == null) return null;
    if (source && f.getOwningMembership() instanceof StateSubactionMembership m && m.getKind() == StateSubactionKind.ENTRY)
      return control(ownerNode(ctx, f), "start");
    List<String> path = new ArrayList<>();
    if (f.getChainingFeature().isEmpty()) path.add(f.getName());
    else for (Feature c : f.getChainingFeature()) path.add(c.getName());
    path.removeIf(Objects::isNull);
    if (path.isEmpty()) return null;
    for (String c = ctx; c != null; c = nodes.get(c).parent) {
      for (int len = path.size(); len > 0; len--) {
        String id = c + "." + String.join(".", path.subList(0, len));
        if (nodes.containsKey(id)) return id;
      }
    }
    if (!source && path.size() == 1 && path.get(0).equals("done")) return control(ctx, "done");
    return null;
  }

  /** The node of the state that owns an entry action (the context or a sub-state of it). */
  private String ownerNode(String ctx, Feature f) {
    Type owner = f.getOwningType();
    for (Dto.Node n : nodes.values())
      if (n.elementId.equals(Sysml.id(owner)) && (n.id.equals(ctx) || ctx.startsWith(n.id + ".") || n.id.startsWith(ctx + ".")))
        return n.id;
    return ctx;
  }

  private String control(String ctx, String keyword) {
    String id = ctx + ".$" + keyword;
    if (nodes.containsKey(id)) return id;
    Dto.Node owner = nodes.get(ctx);
    Dto.Node n = new Dto.Node();
    n.id = id;
    n.elementId = owner.elementId + "/" + keyword;
    n.parent = ctx;
    n.treeParent = ctx;
    n.depth = owner.depth + 1;
    n.kind = "control";
    n.keyword = keyword;
    n.name = keyword;
    nodes.put(id, n);
    diagram.nodes.add(n);
    return id;
  }

  /** "trigger [guard] / effect", each part only if present. */
  private String label(TransitionUsage t) {
    List<String> parts = new ArrayList<>();
    for (AcceptActionUsage a : t.getTriggerAction()) {
      String s = actionText(a, "accept");
      if (s != null) parts.add(s);
    }
    for (Expression g : t.getGuardExpression()) {
      String s = Sysml.text(g);
      if (s != null && !s.isBlank()) parts.add("[" + s.trim() + "]");
    }
    List<String> effects = new ArrayList<>();
    for (ActionUsage a : t.getEffectAction()) {
      String s = actionText(a, "do");
      if (s != null) effects.add(s);
    }
    if (!effects.isEmpty()) parts.add("/ " + String.join(", ", effects));
    return parts.isEmpty() ? null : String.join(" ", parts);
  }

  /** Name of an action, or its source text without the leading keyword (e.g. "send new StopSignal() to self"). */
  private static String actionText(Feature a, String keyword) {
    if (a.getDeclaredName() != null) return a.getDeclaredName();
    String text = Sysml.text(a);
    if (text != null) {
      text = text.trim();
      for (String kw : new String[] {keyword, "entry", "do", "exit"})
        if (kw != null && text.startsWith(kw + " ")) text = text.substring(kw.length() + 1).trim();
      if (text.startsWith("action ")) text = text.substring(7).trim();
      text = text.replaceAll(";$", "").trim();
      // "checkFuel : CheckFuel" -> keep as written; bodies are shortened
      int brace = text.indexOf('{');
      if (brace > 0) text = text.substring(0, brace).trim();
      if (text.equals("entry") || text.equals("do") || text.equals("exit") || text.isEmpty()) text = null;
    }
    if (text != null && text.length() > 60) text = text.substring(0, 57) + "…";
    return text;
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
