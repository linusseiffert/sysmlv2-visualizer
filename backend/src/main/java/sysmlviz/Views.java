package sysmlviz;

import org.omg.sysml.lang.sysml.*;

/** Builds the diagram for a view and root element. */
final class Views {
  private Views() {}

  /** The element's own diagram if it supports the view, otherwise an overview of the elements below. */
  static Dto.Diagram build(ModelService.Snapshot s, String view, String elementId, Element root) {
    if (root instanceof ViewUsage v) return ModelViews.build(s, view, elementId, v);
    boolean own = root == null ? view.equals("general") : Sysml.views(root).contains(view);
    if (root == null && view.equals("case") && containsCases(s)) own = true;
    if (root == null && view.equals("requirement") && containsRequirements(s)) own = true;
    if (own) return single(s, view, elementId, root);
    return new OverviewView(s, view).build(elementId, root);
  }

  private static boolean containsRequirements(ModelService.Snapshot s) {
    for (Namespace ns : s.roots()) if (RequirementView.containsRequirements(ns)) return true;
    return false;
  }

  private static boolean containsCases(ModelService.Snapshot s) {
    for (Namespace ns : s.roots()) if (Sysml.containsCases(ns)) return true;
    return false;
  }

  /** The diagram of one element (or the whole model, {@code root == null}). */
  static Dto.Diagram single(ModelService.Snapshot s, String view, String elementId, Element root) {
    return switch (view) {
      case "general" -> new GeneralView(s).build(elementId, root);
      case "interconnection" -> {
        if (!(root instanceof Type t)) throw new HttpError(400, "interconnection view needs a part definition or usage");
        yield new InterconnectionView(s).build(elementId, t);
      }
      case "action" -> {
        if (!(root instanceof ActionDefinition || root instanceof ActionUsage))
          throw new HttpError(400, "action flow view needs an action definition or usage");
        yield new ActionFlowView(s).build(elementId, (Type) root);
      }
      case "sequence" -> {
        if (!(root instanceof Type t)) throw new HttpError(400, "sequence view needs an action, part or occurrence");
        yield new SequenceView(s).build(elementId, t);
      }
      case "case" -> new CaseView(s).build(elementId, root);
      case "requirement" -> new RequirementView(s).build(elementId, root);
      case "state" -> {
        if (!(StateView.isStateMachine(root) || StateView.exhibitsStates(root)))
          throw new HttpError(400, "state machine view needs a state with sub-states or a part that exhibits states");
        yield new StateView(s).build(elementId, (Type) root);
      }
      default -> throw new HttpError(400, "unknown view: " + view);
    };
  }
}
