package sysmlviz;

import java.util.*;
import org.omg.sysml.lang.sysml.*;

/**
 * A view opened on an element that does not support it itself (the whole model, a package, or a
 * definition that only contains such elements): one frame per outermost element below that
 * supports the view, nested in frames of the packages that contain them. Elements already drawn
 * inside another frame (e.g. the parts of a part) get no frame of their own.
 */
final class OverviewView extends ViewSupport {
  private final String view;
  private int frames;
  private String note;

  OverviewView(ModelService.Snapshot snap, String view) {
    super(snap, view);
    this.view = view;
  }

  Dto.Diagram build(String rootId, Element root) {
    diagram.rootId = rootId;
    diagram.overview = true;
    if (root == null) {
      diagram.title = snap.project;
      for (Namespace ns : snap.roots()) scan(ns, null, false);
    } else {
      diagram.title = root.getName();
      if (root instanceof Namespace ns) scan(ns, null, false);
    }
    diagram.note = note;
    return diagram;
  }

  /** One frame per given element (a model view exposing several elements). */
  Dto.Diagram buildFor(String rootId, List<Element> roots) {
    diagram.rootId = rootId;
    diagram.overview = true;
    for (Element e : roots) if (e instanceof Type t) frame(t, null);
    diagram.note = note;
    return diagram;
  }

  /** Looks for frame candidates among the members; {@code defsOnly} inside an element that has a frame. */
  private void scan(Namespace ns, String group, boolean defsOnly) {
    for (Element m : ns.getOwnedMember()) {
      if (Sysml.isLibrary(m) || m instanceof ConjugatedPortDefinition) continue;
      if (m instanceof org.omg.sysml.lang.sysml.Package p) {
        if (defsOnly) continue;
        int before = diagram.nodes.size();
        Dto.Node pn = newNode("P:" + Sysml.id(p), p, group, group, 0);
        pn.container = true;
        scan(p, pn.id, false);
        if (diagram.nodes.size() == before + 1) { // nothing found inside
          diagram.nodes.remove(pn);
          nodes.remove(pn.id);
        }
      } else if (m instanceof Definition || m instanceof Usage && !defsOnly) {
        if (m instanceof PerformActionUsage || m instanceof IncludeUseCaseUsage || m instanceof ConnectorAsUsage) continue;
        if (m instanceof Usage u && Sysml.isReference(u)) continue;
        if (Sysml.views(m).contains(view)) {
          frame((Type) m, group);
          scan((Namespace) m, group, true); // nested definitions are not drawn inside the frame
        } else {
          scan((Namespace) m, group, defsOnly);
        }
      }
    }
  }

  private void frame(Type e, String group) {
    String id = Sysml.id(e);
    Dto.Diagram d;
    try {
      d = Views.single(snap, view, id, e);
    } catch (HttpError err) {
      return;
    }
    if (!worthShowing(d)) return;
    if (note == null) note = d.note;
    String pre = "F" + (++frames) + "|";
    List<Dto.Node> top = d.nodes.stream().filter(n -> n.parent == null).toList();
    String frameId;
    if (top.size() == 1 && top.get(0).container) {
      frameId = null; // the diagram's own root becomes the frame
    } else {
      Dto.Node f = newNode(pre + "frame", e, group, group, 0);
      f.container = true;
      frameId = f.id;
    }
    for (Dto.Node n : d.nodes) {
      boolean isTop = n.parent == null;
      n.id = pre + n.id;
      n.parent = isTop ? (frameId != null ? frameId : group) : pre + n.parent;
      n.treeParent = n.treeParent == null ? (frameId != null ? frameId : group) : pre + n.treeParent;
      if (frameId == null && isTop) n.treeParent = group;
      diagram.nodes.add(n);
    }
    for (Dto.Edge ed : d.edges) {
      ed.id = pre + ed.id;
      ed.source = pre + ed.source;
      ed.target = pre + ed.target;
      diagram.edges.add(ed);
    }
  }

  /** Leaves out frames that would show nothing beyond their own title. */
  private boolean worthShowing(Dto.Diagram d) {
    return switch (view) {
      case "sequence" -> d.edges.stream().anyMatch(x -> !x.kind.equals("lifeline"));
      case "case", "requirement", "state" -> !d.nodes.isEmpty();
      default -> d.nodes.size() > 1;
    };
  }
}
