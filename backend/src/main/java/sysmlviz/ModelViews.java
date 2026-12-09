package sysmlviz;

import java.util.*;
import org.eclipse.emf.common.util.TreeIterator;
import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.resource.Resource;
import org.omg.sysml.lang.sysml.*;

/**
 * Views defined in the model ({@code view v : GeneralView { expose X::**; filter @PartUsage; }}).
 * The parser evaluates expose and filter (also filters inherited from the view definition); this
 * class maps the view definition to a diagram type and draws the exposed elements.
 */
final class ModelViews {
  private ModelViews() {}

  /** Standard view definitions, most specific first (action flow/state specialize interconnection). */
  private static final Map<String, String> STANDARD = new LinkedHashMap<>();
  static {
    STANDARD.put("StandardViewDefinitions::ActionFlowView", "action");
    STANDARD.put("StandardViewDefinitions::StateTransitionView", "state");
    STANDARD.put("StandardViewDefinitions::InterconnectionView", "interconnection");
    STANDARD.put("StandardViewDefinitions::SequenceView", "sequence");
    STANDARD.put("StandardViewDefinitions::GeneralView", "general");
  }

  /** A model view, listed for the toolbar. */
  static final class Ref {
    String id, name, view, owner;
  }

  /** Diagram type of a view usage or definition: its nearest standard view definition, else general. */
  static String viewType(Type v) {
    Deque<Type> queue = new ArrayDeque<>();
    Set<Type> seen = new HashSet<>();
    queue.add(v);
    while (!queue.isEmpty()) {
      Type t = queue.poll();
      if (!seen.add(t)) continue;
      String view = STANDARD.get(t.getQualifiedName());
      if (view != null) return view;
      if (t instanceof ViewUsage u) queue.addAll(u.getViewDefinition() == null ? List.of() : List.of(u.getViewDefinition()));
      for (Specialization s : t.getOwnedSpecialization()) if (s.getGeneral() != null) queue.add(s.getGeneral());
    }
    return "general";
  }

  /** All view usages of the project, in model order. */
  static List<Ref> list(ModelService.Snapshot s) {
    List<Ref> out = new ArrayList<>();
    for (Resource r : s.resources.values())
      for (TreeIterator<EObject> it = r.getAllContents(); it.hasNext();) {
        EObject o = it.next();
        if (o instanceof ViewUsage v && v.getName() != null && !(o instanceof Relationship)) {
          Ref ref = new Ref();
          ref.id = Sysml.id(v);
          ref.name = v.getName();
          ref.view = viewType(v);
          Element owner = v.getOwner();
          ref.owner = owner == null ? null : owner.getQualifiedName();
          out.add(ref);
        }
      }
    return out;
  }

  /** The exposed project elements that can be drawn (views themselves and library elements are left out). */
  static List<Element> exposed(ModelService.Snapshot s, ViewUsage v) {
    List<Element> out = new ArrayList<>();
    for (Element e : v.getExposedElement()) {
      if (e == null || !s.resourceSet.contains(e.eResource()) || e instanceof Relationship || e.getName() == null) continue;
      if (e instanceof ViewUsage || e instanceof ViewDefinition || e instanceof ViewpointDefinition || e instanceof ViewpointUsage
          || e instanceof RenderingDefinition || e instanceof RenderingUsage)
        continue;
      if (!(e instanceof org.omg.sysml.lang.sysml.Package || e instanceof Definition || e instanceof Usage)) continue;
      if (e instanceof ConnectorAsUsage || e instanceof TransitionUsage || e instanceof PerformActionUsage
          || e instanceof ControlNode || e instanceof ConjugatedPortDefinition || e.getOwner() instanceof Connector)
        continue;
      out.add(e);
    }
    return out;
  }

  /** Exposed elements without an exposed ancestor. */
  static List<Element> outermost(List<Element> exposed) {
    Set<Element> set = new HashSet<>(exposed);
    List<Element> out = new ArrayList<>();
    for (Element e : exposed) {
      Element o = e.getOwner();
      while (o != null && !set.contains(o)) o = o.getOwner();
      if (o == null) out.add(e);
    }
    return out;
  }

  static Dto.Diagram build(ModelService.Snapshot s, String view, String elementId, ViewUsage v) {
    List<Element> exposed = exposed(s, v);
    Dto.Diagram d;
    if (view.equals("general")) {
      d = new GeneralView(s).buildExposed(elementId, v.getName(), exposed);
    } else {
      List<Element> roots = outermost(exposed).stream().filter(e -> Sysml.views(e).contains(view)).toList();
      if (roots.size() == 1) {
        d = Views.single(s, view, Sysml.id(roots.get(0)), roots.get(0));
        d.rootId = elementId;
      } else {
        d = new OverviewView(s, view).buildFor(elementId, roots);
      }
      d.title = v.getName();
      if (roots.isEmpty())
        d.note = "This view exposes nothing that can be drawn as " + view + " diagram.";
    }
    if (exposed.isEmpty()) d.note = "This view exposes no elements (check its expose and filter statements).";
    d.viewpoint = viewpoint(v);
    return d;
  }

  /** Text about the view's viewpoints (stakeholders, concerns, doc), for the details panel. */
  static String viewpoint(ViewUsage v) {
    List<RequirementUsage> vps = new ArrayList<>(v.getSatisfiedViewpoint());
    // "satisfy requirement : SomeViewpoint;" inside the view
    for (Feature f : v.getOwnedFeature())
      if (f instanceof SatisfyRequirementUsage sr && sr.getSatisfiedRequirement() != null && isViewpoint(sr.getSatisfiedRequirement()))
        vps.add(sr.getSatisfiedRequirement());
    if (vps.isEmpty()) return null;
    StringBuilder sb = new StringBuilder();
    Set<String> seen = new HashSet<>();
    for (RequirementUsage vp : vps) {
      Type def = vp.getRequirementDefinition() != null ? vp.getRequirementDefinition() : vp;
      String name = def.getName() != null ? def.getName() : vp.getName();
      if (name == null || !seen.add(name)) continue;
      if (sb.length() > 0) sb.append("\n\n");
      sb.append("Viewpoint ").append(name);
      String doc = Sysml.doc(def);
      if (doc == null) doc = Sysml.doc(vp);
      if (doc != null) sb.append("\n").append(doc);
      List<String> stakeholders = new ArrayList<>(), concerns = new ArrayList<>();
      for (Type t : List.of(vp, def))
        for (Feature f : t.getFeature()) {
          if (f.getOwningMembership() instanceof StakeholderMembership && f.getName() != null) {
            String ty = Sysml.typeName(f, x -> true);
            String sh = ty == null ? f.getName() : f.getName() + " : " + ty;
            if (!stakeholders.contains(sh)) stakeholders.add(sh);
          } else if (f.getOwningMembership() instanceof FramedConcernMembership fc) {
            ConcernUsage c = fc.getOwnedConcern();
            Element ref = c == null ? null : c.getConcernDefinition() != null && c.getName() == null ? c.getConcernDefinition() : Sysml.referent(c);
            String cn = ref != null && ref.getName() != null ? ref.getName() : c == null ? null : c.getName();
            if (cn != null && !concerns.contains(cn)) concerns.add(cn);
          }
        }
      if (!stakeholders.isEmpty()) sb.append("\nStakeholders: ").append(String.join(", ", stakeholders));
      if (!concerns.isEmpty()) sb.append("\nConcerns: ").append(String.join(", ", concerns));
    }
    return sb.length() == 0 ? null : sb.toString();
  }

  private static boolean isViewpoint(RequirementUsage r) {
    if (r instanceof ViewpointUsage) return true;
    for (FeatureTyping t : r.getOwnedTyping()) if (t.getType() instanceof ViewpointDefinition) return true;
    return r.getRequirementDefinition() instanceof ViewpointDefinition;
  }
}
