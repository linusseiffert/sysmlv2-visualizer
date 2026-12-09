package sysmlviz;

import java.nio.file.Path;
import java.util.*;
import java.util.function.Predicate;
import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.xtext.nodemodel.ICompositeNode;
import org.eclipse.xtext.nodemodel.util.NodeModelUtils;
import org.omg.sysml.lang.sysml.*;

/** Helpers that turn pilot-implementation model elements into display information. */
public final class Sysml {
  private Sysml() {}

  // ---------------------------------------------------------------- identity & source

  /** Stable id: the qualified name, or owner id + member index for unnamed elements. */
  public static String id(Element e) {
    String qn = e.getQualifiedName();
    if (qn != null) return qn;
    Element owner = e.getOwner();
    if (owner == null) {
      Resource r = e.eResource();
      return "$root:" + (r == null ? "?" : r.getURI().lastSegment());
    }
    return id(owner) + "/#" + owner.getOwnedElement().indexOf(e);
  }

  public static Dto.Source source(Element e, Path projectDir) {
    if (e == null || e.eResource() == null) return null;
    ICompositeNode n = NodeModelUtils.findActualNodeFor(e);
    if (n == null) return null;
    String file = e.eResource().getURI().toFileString();
    if (file == null) return null;
    Dto.Source s = new Dto.Source();
    Path p = Path.of(file);
    s.file = projectDir != null && p.startsWith(projectDir) ? projectDir.relativize(p).toString().replace('\\', '/') : p.getFileName().toString();
    s.offset = n.getOffset();
    s.length = n.getLength();
    s.line = n.getStartLine();
    return s;
  }

  /** Source text of an element (e.g. a guard expression), whitespace collapsed. */
  public static String text(Element e) {
    ICompositeNode n = e == null ? null : NodeModelUtils.findActualNodeFor(e);
    return n == null ? null : NodeModelUtils.getTokenText(n).replaceAll("\\s+", " ");
  }

  /** Element of the standard library (not of a user project). */
  public static boolean isLibrary(EObject o) {
    Resource r = o == null ? null : o.eResource();
    return r != null && r.getURI() != null && r.getURI().toString().contains("sysml.library");
  }

  public static String doc(Element e) {
    for (Documentation d : e.getDocumentation()) {
      String body = d.getBody();
      if (body == null) continue;
      StringBuilder sb = new StringBuilder();
      for (String line : body.strip().split("\\R")) {
        String t = line.strip();
        if (t.startsWith("*") && !t.startsWith("*/")) t = t.substring(1).strip();
        if (sb.length() > 0) sb.append(t.isEmpty() ? "\n" : " ");
        sb.append(t);
      }
      return sb.toString().replaceAll("^/\\*+\\s*|\\s*\\*+/$", "").strip();
    }
    return null;
  }

  // ---------------------------------------------------------------- classification

  /**
   * True for usages that are referential in the model: an explicit "ref" or a non-composite feature
   * of a type. The pilot also reports package-level usages (no owning type) as non-composite, but
   * those are top-level parts, not references. Ports and attributes are never drawn as references.
   */
  public static boolean isReference(Usage u) {
    if (u instanceof PortUsage || u instanceof AttributeUsage) return false;
    if (u instanceof ReferenceUsage) return true;
    return u.getOwningType() != null && !u.isComposite();
  }

  /** Textual keyword as written in SysML (e.g. "part def", "port", "flow"). */
  public static String keyword(Element e) {
    String c = e.eClass().getName();
    switch (c) {
      case "Package": return "package";
      case "LibraryPackage": return "library package";
      case "BindingConnectorAsUsage": return "binding";
      case "SuccessionAsUsage": return "succession";
      case "FlowUsage": return "flow";
      case "SuccessionFlowUsage": return "succession flow";
      case "SatisfyRequirementUsage": return "satisfy";
      case "AssertConstraintUsage": return "assert constraint";
      case "PerformActionUsage": return "perform";
      case "ExhibitStateUsage": return "exhibit";
      case "IncludeUseCaseUsage": return "include";
      case "ReferenceUsage": return "ref";
      case "AcceptActionUsage": return "accept";
      case "SendActionUsage": return "send";
      case "ForkNode": return "fork";
      case "JoinNode": return "join";
      case "MergeNode": return "merge";
      case "DecisionNode": return "decide";
      case "ConjugatedPortDefinition": return "port def";
      default: break;
    }
    boolean def = c.endsWith("Definition");
    String base = def ? c.substring(0, c.length() - "Definition".length())
        : c.endsWith("Usage") ? c.substring(0, c.length() - "Usage".length()) : c;
    String words = base.replaceAll("([a-z])([A-Z])", "$1 $2").toLowerCase(Locale.ROOT);
    return def ? words + " def" : words;
  }

  /** Coarse category used for the element-kind filter and styling. */
  public static String kind(Element e) {
    if (e instanceof org.omg.sysml.lang.sysml.Package) return "package";
    if (e instanceof UseCaseDefinition || e instanceof UseCaseUsage) return "usecase";
    if (e instanceof CaseDefinition || e instanceof CaseUsage) return "case";
    if (e instanceof ControlNode) return "control";
    if (e instanceof RequirementDefinition || e instanceof RequirementUsage
        || e instanceof ConcernDefinition || e instanceof ConcernUsage) return "requirement";
    if (e instanceof ConstraintDefinition || e instanceof ConstraintUsage) return "constraint";
    if (e instanceof StateDefinition || e instanceof StateUsage) return "state";
    if (e instanceof ActionDefinition || e instanceof ActionUsage
        || e instanceof CalculationDefinition || e instanceof CalculationUsage) return "action";
    if (e instanceof InterfaceDefinition || e instanceof InterfaceUsage) return "interface";
    if (e instanceof AllocationDefinition || e instanceof AllocationUsage) return "allocation";
    if (e instanceof ConnectionDefinition || e instanceof ConnectorAsUsage) return "connection";
    if (e instanceof PortDefinition || e instanceof PortUsage) return "port";
    if (e instanceof PartDefinition || e instanceof PartUsage) return "part";
    if (e instanceof ItemDefinition || e instanceof ItemUsage) return "item";
    if (e instanceof EnumerationDefinition || e instanceof EnumerationUsage
        || e instanceof AttributeDefinition || e instanceof AttributeUsage) return "attribute";
    if (e instanceof ViewDefinition || e instanceof ViewUsage
        || e instanceof ViewpointDefinition || e instanceof ViewpointUsage) return "view";
    if (e instanceof MetadataDefinition || e instanceof MetadataUsage) return "metadata";
    if (e instanceof OccurrenceDefinition || e instanceof OccurrenceUsage) return "occurrence";
    return "other";
  }

  /** Views that can be opened with this element as root. */
  public static List<String> views(Element e) {
    List<String> v = new ArrayList<>();
    if (e instanceof ViewUsage vu) return new ArrayList<>(List.of(ModelViews.viewType(vu)));
    if (e instanceof org.omg.sysml.lang.sysml.Package p) {
      v.add("general");
      if (containsCases(p)) v.add("case");
      if (RequirementView.containsRequirements(p)) v.add("requirement");
    } else if (e instanceof Definition || e instanceof Usage) {
      v.add("general");
      if (e instanceof ConnectorAsUsage || e instanceof ControlNode || e instanceof TransitionUsage) return v;
      if (RequirementView.isRequirement(e)) v.add("requirement");
      if (StateView.isStateMachine(e) || StateView.exhibitsStates(e)) v.add("state");
      if (e instanceof PartDefinition || e instanceof PartUsage || e instanceof ItemDefinition
          || e instanceof ItemUsage || e instanceof InterfaceDefinition) v.add("interconnection");
      if (e instanceof IncludeUseCaseUsage) {
        // an include is a relationship: its use case has its own tree entry
      } else if (e instanceof CaseDefinition || e instanceof CaseUsage) {
        v.add("case");
      } else if ((e instanceof ActionDefinition || e instanceof ActionUsage) && !(e instanceof StateDefinition || e instanceof StateUsage)
          && hasSubactions((Type) e)) {
        // (state machines get their own view)
        v.add("action");
        v.add("sequence");
      } else if ((e instanceof PartDefinition || e instanceof PartUsage || e instanceof OccurrenceDefinition)
          && SequenceView.hasExplicitMessages((Type) e)) v.add("sequence");
    }
    return v;
  }

  public static boolean containsCases(Namespace ns) {
    for (Element m : ns.getOwnedMember()) {
      if ((m instanceof CaseDefinition || m instanceof CaseUsage) && !(m instanceof IncludeUseCaseUsage)) return true;
      if (m instanceof org.omg.sysml.lang.sysml.Package p && containsCases(p)) return true;
    }
    return false;
  }

  /** True if the action has (owned or inherited) sub-actions that are not control nodes. */
  public static boolean hasSubactions(Type t) {
    for (Feature f : t.getFeature())
      if (ActionFlowView.isAction(f)) return true;
    return false;
  }

  // ---------------------------------------------------------------- features

  /** Effective multiplicity bounds {lower, upper}; -1 = '*', null entries = unbounded/unknown. */
  public static Integer[] bounds(Feature f) {
    Deque<Feature> q = new ArrayDeque<>(List.of(f));
    Set<Feature> seen = new HashSet<>();
    while (!q.isEmpty()) {
      Feature x = q.poll();
      if (!seen.add(x)) continue;
      for (Element m : x.getOwnedMember())
        if (m instanceof MultiplicityRange mr)
          return new Integer[] {value(mr.getLowerBound()), value(mr.getUpperBound())};
      for (Redefinition r : x.getOwnedRedefinition())
        if (r.getRedefinedFeature() != null) q.add(r.getRedefinedFeature());
    }
    return null;
  }

  private static Integer value(Expression e) {
    if (e instanceof LiteralInteger li) return li.getValue();
    if (e instanceof LiteralInfinity) return -1;
    return null;
  }

  public static String multiplicity(Feature f) {
    Integer[] b = bounds(f);
    if (b == null || b[1] == null) return null;
    String u = b[1] == -1 ? "*" : String.valueOf(b[1]);
    if (b[0] == null || (b[0].equals(b[1]))) return "[" + u + "]";
    return "[" + b[0] + ".." + u + "]";
  }

  /** Redefined to multiplicity [0]: does not exist in this context. */
  public static boolean removed(Feature f) {
    Integer[] b = bounds(f);
    return b != null && b[1] != null && b[1] == 0;
  }

  /** Display name of the feature's type, preferring project types over library ones. */
  public static String typeName(Feature f, Predicate<Element> isProject) {
    for (FeatureTyping t : f.getOwnedTyping())
      if (t.getType() != null && t.getType().getName() != null) return t.getType().getName();
    String fallback = null;
    for (Type t : f.getType()) {
      if (t == null || t.getName() == null) continue;
      if (isProject.test(t)) return t.getName();
      if (fallback == null && !"Anything".equals(t.getName()) && !(f instanceof PartUsage || f instanceof ItemUsage || f instanceof PortUsage
          || f instanceof ActionUsage || f instanceof StateUsage || f instanceof RequirementUsage)) fallback = t.getName();
    }
    return fallback;
  }

  public static List<Type> projectTypes(Feature f, Predicate<Element> isProject) {
    List<Type> out = new ArrayList<>();
    for (Type t : f.getType()) {
      Type d = t instanceof ConjugatedPortDefinition c ? c.getOriginalPortDefinition() : t;
      if (d != null && isProject.test(d) && !out.contains(d)) out.add(d);
    }
    return out;
  }

  public static boolean isConjugated(PortUsage p) {
    for (Type t : p.getType()) if (t instanceof ConjugatedPortDefinition) return true;
    return false;
  }

  /** Port direction from its port definition's directed features; conjugation flips it. */
  public static String portDirection(PortUsage p) {
    boolean conj = false;
    PortDefinition def = null;
    for (Type t : p.getType()) {
      if (t instanceof ConjugatedPortDefinition c) { conj = true; def = c.getOriginalPortDefinition(); break; }
      if (t instanceof PortDefinition d) def = d;
    }
    if (def == null) return null;
    Set<FeatureDirectionKind> dirs = EnumSet.noneOf(FeatureDirectionKind.class);
    for (Feature f : def.getOwnedFeature()) if (f.getDirection() != null) dirs.add(f.getDirection());
    if (dirs.size() != 1) return dirs.isEmpty() ? null : "inout";
    FeatureDirectionKind d = dirs.iterator().next();
    if (d == FeatureDirectionKind.INOUT) return "inout";
    boolean out = d == FeatureDirectionKind.OUT;
    if (conj) out = !out;
    return out ? "out" : "in";
  }

  /** Connector end as a feature-name path relative to the connector's context, e.g. [tank, fuelOut, fuel]. */
  public static List<String> endPath(Feature end) {
    List<String> path = new ArrayList<>();
    ReferenceSubsetting rs = end.getOwnedReferenceSubsetting();
    Feature ref = rs == null ? null : rs.getReferencedFeature();
    if (ref == null) {
      // e.g. 'end p1 ::> engine.torqueOut' in interface usages or implicit ends
      for (Subsetting s : end.getOwnedSubsetting())
        if (s.getSubsettedFeature() != null) { ref = s.getSubsettedFeature(); break; }
    }
    if (ref == null) return path;
    if (ref.getChainingFeature().isEmpty()) path.add(ref.getName());
    else for (Feature c : ref.getChainingFeature()) path.add(c.getName());
    for (Feature nested : end.getOwnedFeature())
      if (!nested.getOwnedRedefinition().isEmpty() || !nested.getOwnedSubsetting().isEmpty())
        path.add(nested.getName());
    path.removeIf(Objects::isNull);
    return path;
  }

  /** Follows "= expr" bindings of a feature to the referenced feature (e.g. satisfy subjects). */
  public static Feature referent(Feature f) {
    Set<Feature> seen = new HashSet<>();
    while (f != null && seen.add(f)) {
      Feature next = null;
      for (Membership m : f.getOwnedMembership())
        if (m instanceof FeatureValue fv && fv.getValue() instanceof FeatureReferenceExpression fre) next = fre.getReferent();
      if (next == null) return f;
      f = next;
    }
    return f;
  }

  /** Edge kind for a connector usage. */
  public static String connectorKind(Connector c) {
    if (c instanceof SuccessionFlowUsage) return "successionFlow";
    if (c instanceof FlowUsage || c instanceof Flow) return "flow";
    if (c instanceof InterfaceUsage) return "interface";
    if (c instanceof BindingConnector) return "binding";
    if (c instanceof AllocationUsage) return "allocate";
    if (c instanceof Succession) return "succession";
    return "connection";
  }

  public static String connectorLabel(Connector c, Predicate<Element> isProject) {
    if (c instanceof FlowUsage fu) {
      List<String> names = new ArrayList<>();
      for (Classifier t : fu.getPayloadType()) if (t.getName() != null) names.add(t.getName());
      if (!names.isEmpty()) return String.join(", ", names);
    }
    if (c.getDeclaredName() != null) return c.getName();
    if (c instanceof ConnectionUsage cu)
      for (Classifier d : cu.getDefinition()) if (isProject.test(d) && d.getName() != null) return d.getName();
    return null;
  }

  public static boolean isInProject(EObject o, Set<Resource> project) {
    return o != null && project.contains(o.eResource());
  }
}
