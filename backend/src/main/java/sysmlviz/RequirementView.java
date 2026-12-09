package sysmlviz;

import java.util.*;
import org.eclipse.emf.common.util.TreeIterator;
import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.resource.Resource;
import org.omg.sysml.lang.sysml.*;

/**
 * Requirements view: requirement trees (each requirement its own box, joined to its parent by a
 * containment edge), with «satisfy» from the satisfying parts, «verify» from verification cases,
 * «derive», «refine» and dependencies. A requirement usage typed by a requirement definition shows
 * the definition's sub-requirements as inherited (^) children, so a satisfy of the usage visibly
 * covers them. Root: the whole project, a package (all requirements inside it) or one requirement.
 */
public final class RequirementView extends ViewSupport {
  /** Model element id → node ids showing it (a requirement can appear owned and inherited). */
  private final Map<String, List<String>> shown = new HashMap<>();

  public RequirementView(ModelService.Snapshot snap) { super(snap, "requirement"); }

  public Dto.Diagram build(String rootId, Element root) {
    diagram.rootId = rootId;
    diagram.title = root == null ? snap.project : root.getName();
    List<Type> tops = new ArrayList<>();
    if (root == null) for (Namespace r : snap.roots()) collect(r, tops);
    else if (isRequirement(root)) tops.add((Type) root);
    else if (root instanceof Namespace ns) collect(ns, tops);
    for (Type r : tops) tree(r, null, null, 1);
    if (root != null && isRequirement(root)) addDefinitions();
    relationships();
    return result();
  }

  /** Requirements (and concerns) drawn as boxes: not satisfy/objective/verified-requirement features. */
  static boolean isRequirement(Element e) {
    if (!(e instanceof RequirementDefinition || e instanceof RequirementUsage)) return false;
    if (e instanceof SatisfyRequirementUsage) return false;
    if (e instanceof Feature f) {
      if (f.getOwningMembership() instanceof ObjectiveMembership) return false;
      if (f.getOwningMembership() instanceof RequirementVerificationMembership) return false;
      if (f.getOwningMembership() instanceof SubjectMembership) return false;
      if (f.getOwningMembership() instanceof FramedConcernMembership) return false;
      if (f.getOwningMembership() instanceof StakeholderMembership) return false;
      if (Sysml.removed(f)) return false;
      if (f.getName() == null && f.getShortName() == null) return false;
    }
    return true;
  }

  /** True if a requirement is declared somewhere below the namespace (not inside another requirement). */
  static boolean containsRequirements(Namespace ns) {
    for (Element m : ns.getOwnedMember()) {
      if (Sysml.isLibrary(m)) continue;
      if (isRequirement(m)) return true;
      if (m instanceof Namespace n && !(m instanceof Feature f && f.isEnd()) && containsRequirements(n)) return true;
    }
    return false;
  }

  /** Outermost requirements below a namespace, in declaration order. */
  private void collect(Namespace ns, List<Type> out) {
    for (Element m : ns.getOwnedMember()) {
      if (Sysml.isLibrary(m)) continue;
      if (isRequirement(m)) out.add((Type) m);
      else if (m instanceof Namespace n && !(m instanceof Feature f && f.isEnd())) collect(n, out);
    }
  }

  // ---------------------------------------------------------------- tree

  private void tree(Type r, String parentNode, String idPrefix, int depth) {
    if (depth > 24) return;
    String eid = Sysml.id(r);
    String id = idPrefix == null ? eid : idPrefix + "/" + eid;
    if (nodes.containsKey(id)) return;
    Dto.Node n = newNode(id, r, null, parentNode, depth);
    n.inherited = idPrefix != null;
    shown.computeIfAbsent(eid, k -> new ArrayList<>()).add(id);
    text(n, r);
    if (parentNode != null) edge("containment", parentNode, id, r, null);
    for (Feature f : r.getFeature()) {
      if (!isProject.test(f) || !isRequirement(f) || f == r) continue;
      boolean inherited = idPrefix != null || f.getOwningType() != r;
      tree((Type) f, id, inherited ? id : null, depth + 1);
    }
  }

  /** Text (doc, wrapped in the box), subject and require/assume constraints of a requirement. */
  private void text(Dto.Node n, Type r) {
    // a usage without its own text states the text of its definition (vehicleMass : MassRequirement)
    if (n.doc == null && r instanceof RequirementUsage)
      for (Type t : ((Feature) r).getType())
        if (t instanceof RequirementDefinition && isProject.test(t) && (n.doc = Sysml.doc(t)) != null) break;
    if (n.doc != null) {
      Dto.Compartment c = compartment(n, "text");
      c.wrap = true;
      Dto.Line l = new Dto.Line();
      l.text = n.doc;
      l.elementId = n.elementId;
      c.lines.add(l);
    }
    Usage subject = r instanceof RequirementDefinition d ? d.getSubjectParameter()
        : r instanceof RequirementUsage u ? u.getSubjectParameter() : null;
    if (subject != null && subject.getName() != null && isProject.test(subject) && subject.getOwningType() == r)
      line(n, "subject", subject.getName() + (Sysml.typeName(subject, isProject) != null ? " : " + Sysml.typeName(subject, isProject) : ""), subject, false);
    for (Feature f : r.getOwnedFeature()) {
      if (!(f instanceof ConstraintUsage c) || f instanceof RequirementUsage) continue;
      if (f.getOwningMembership() instanceof RequirementConstraintMembership m) {
        String kind = m.getKind() == RequirementConstraintKind.ASSUMPTION ? "assume constraints" : "require constraints";
        line(n, kind, c.getName() != null ? c.getName() : constraintText(c), c, false);
      }
    }
  }

  private static String constraintText(ConstraintUsage c) {
    ReferenceSubsetting rs = c.getOwnedReferenceSubsetting();
    if (rs != null && rs.getReferencedFeature() != null && rs.getReferencedFeature().getName() != null)
      return rs.getReferencedFeature().getName();
    // an anonymous constraint: its expression, e.g. "rated >= 5.0"
    String t = Sysml.text(c);
    if (t != null && t.indexOf('{') >= 0 && t.lastIndexOf('}') > t.indexOf('{')) {
      String body = t.substring(t.indexOf('{') + 1, t.lastIndexOf('}')).trim();
      if (!body.isEmpty()) return body.length() > 60 ? body.substring(0, 57) + "…" : body;
    }
    return "constraint";
  }

  /** For a single requirement as root: the definitions its usages are typed by. */
  private void addDefinitions() {
    for (Dto.Node n : new ArrayList<>(diagram.nodes)) {
      if (n.inherited) continue;
      Element e = element(n.elementId);
      if (!(e instanceof RequirementUsage u)) continue;
      for (Type t : Sysml.projectTypes(u, isProject))
        if (t instanceof RequirementDefinition d && !shown.containsKey(Sysml.id(d))) {
          Dto.Node dn = newNode(Sysml.id(d), d, null, n.id, n.depth + 1);
          shown.computeIfAbsent(dn.id, k -> new ArrayList<>()).add(dn.id);
          text(dn, d);
        }
    }
  }

  // ---------------------------------------------------------------- relationships

  private final Map<String, Element> byId = new HashMap<>();

  private Element element(String id) {
    if (byId.isEmpty()) index();
    return byId.get(id);
  }

  private void index() {
    for (Resource r : snap.resources.values())
      for (TreeIterator<EObject> it = r.getAllContents(); it.hasNext();)
        if (it.next() instanceof Element el) byId.putIfAbsent(Sysml.id(el), el);
  }

  private void relationships() {
    List<SatisfyRequirementUsage> satisfies = new ArrayList<>();
    List<Type> verifications = new ArrayList<>();
    List<Dependency> dependencies = new ArrayList<>();
    List<ConnectionUsage> derivations = new ArrayList<>();
    for (Resource r : snap.resources.values())
      for (TreeIterator<EObject> it = r.getAllContents(); it.hasNext();) {
        EObject o = it.next();
        if (o instanceof SatisfyRequirementUsage s) satisfies.add(s);
        else if (o instanceof VerificationCaseDefinition || o instanceof VerificationCaseUsage) verifications.add((Type) o);
        else if (o instanceof Dependency d) dependencies.add(d);
        else if (o instanceof ConnectionUsage c && hasMetadata(c, "DerivationMetadata")) derivations.add(c);
      }

    // typing and specialization between requirements in the diagram
    for (Dto.Node n : new ArrayList<>(diagram.nodes)) {
      if (n.inherited) continue;
      Element e = element(n.elementId);
      if (e instanceof RequirementUsage u)
        for (Type t : Sysml.projectTypes(u, isProject)) for (String target : nodesOf(t)) edge("typing", n.id, target, u, null);
      if (e instanceof RequirementDefinition d)
        for (Subclassification s : d.getOwnedSubclassification()) for (String target : nodesOf(s.getSuperclassifier())) edge("specialization", n.id, target, s, null);
    }

    for (SatisfyRequirementUsage s : satisfies) {
      // the reference subsetting keeps a chain like reqs.'P-02' (getSatisfiedRequirement only its end)
      ReferenceSubsetting rs = s.getOwnedReferenceSubsetting();
      Element satisfied = rs != null && rs.getReferencedFeature() != null ? rs.getReferencedFeature() : s.getSatisfiedRequirement();
      List<String> targets = requirementNodes(satisfied);
      if (targets.isEmpty()) continue;
      Feature by = Sysml.referent(s.getSatisfyingFeature());
      if (by == null || !isProject.test(by)) by = owningUsage(s);
      String src = elementNode(by);
      if (src == null) continue;
      for (String t : targets) edge("satisfy", src, t, s, null);
    }

    for (Type c : verifications) {
      if (!isProject.test(c)) continue;
      List<RequirementUsage> verified = c instanceof VerificationCaseDefinition d ? d.getVerifiedRequirement()
          : ((VerificationCaseUsage) c).getVerifiedRequirement();
      for (RequirementUsage r : verified) {
        List<String> targets = requirementNodes(r);
        if (targets.isEmpty()) continue;
        String src = elementNode(c);
        if (src != null) for (String t : targets) edge("verify", src, t, r, null);
      }
    }

    for (Dependency d : dependencies) {
      if (!isProject.test(d)) continue;
      String kind = hasMetadata(d, "Refinement") ? "refine" : "dependency";
      for (Element client : d.getClient())
        for (Element supplier : d.getSupplier()) {
          List<String> sup = requirementNodes(supplier), cli = requirementNodes(client);
          if (sup.isEmpty() && cli.isEmpty()) continue; // not about a requirement in this diagram
          String c = cli.isEmpty() ? elementNode(client) : cli.get(0);
          String t = sup.isEmpty() ? elementNode(supplier) : sup.get(0);
          edge(kind, c, t, d, null);
        }
    }

    for (ConnectionUsage c : derivations) {
      if (!isProject.test(c)) continue;
      Element original = null;
      List<Element> derived = new ArrayList<>();
      for (Feature end : c.getConnectorEnd()) {
        Element ref = endTarget(end);
        if (hasMetadata(end, "OriginalRequirementMetadata")) original = ref;
        else if (hasMetadata(end, "DerivedRequirementMetadata")) derived.add(ref);
      }
      if (original == null) continue;
      for (String o : requirementNodes(original))
        for (Element d : derived) for (String t : requirementNodes(d)) edge("derive", t, o, c, null);
    }
  }

  /** The part (or other usage) a satisfy without "by" is written in. */
  private Feature owningUsage(Feature f) {
    Element o = f.getOwner();
    while (o != null && !(o instanceof Usage) && !(o instanceof Definition)) o = o.getOwner();
    return o instanceof Feature of ? of : null;
  }

  private static Element endTarget(Feature end) {
    ReferenceSubsetting rs = end.getOwnedReferenceSubsetting();
    if (rs != null && rs.getReferencedFeature() != null) return rs.getReferencedFeature();
    for (Subsetting s : end.getOwnedSubsetting()) if (s.getSubsettedFeature() != null) return s.getSubsettedFeature();
    return end;
  }

  private static boolean hasMetadata(Element e, String name) {
    for (Element m : e.getOwnedElement())
      if (m instanceof MetadataUsage mu)
        for (Type t : mu.getType()) if (name.equals(t.getName())) return true;
    return false;
  }

  private List<String> nodesOf(Element e) {
    if (e == null) return List.of();
    return shown.getOrDefault(Sysml.id(e), List.of());
  }

  /**
   * Requirement nodes a reference points at: the referenced usage, a chain like
   * reqs.'MON-01' (the inherited copy below reqs), or the definition of an implicit usage.
   */
  private List<String> requirementNodes(Element e) {
    if (e == null) return List.of();
    if (e instanceof Feature f && !f.getChainingFeature().isEmpty()) {
      List<Feature> chain = f.getChainingFeature();
      List<String> cur = nodesOf(chain.get(0));
      for (int i = 1; i < chain.size() && !cur.isEmpty(); i++) {
        String next = Sysml.id(chain.get(i));
        List<String> step = new ArrayList<>();
        for (String c : cur) if (nodes.containsKey(c + "/" + next)) step.add(c + "/" + next);
        cur = step.isEmpty() ? nodesOf(chain.get(i)) : step;
      }
      return cur;
    }
    // the element itself (not a chain through a usage): its own box, not inherited copies
    List<String> direct = nodesOf(e).stream().filter(id -> !nodes.get(id).inherited).toList();
    if (direct.isEmpty()) direct = nodesOf(e);
    if (!direct.isEmpty()) return direct.subList(0, 1);
    if (e instanceof Feature f) {
      Feature ref = Sysml.referent(f);
      if (ref != f) {
        List<String> r = requirementNodes(ref);
        if (!r.isEmpty()) return r;
      }
      ReferenceSubsetting rs = f.getOwnedReferenceSubsetting();
      if (rs != null && rs.getReferencedFeature() != null && rs.getReferencedFeature() != f) {
        List<String> r = requirementNodes(rs.getReferencedFeature());
        if (!r.isEmpty()) return r;
      }
      for (Type t : f.getType()) {
        List<String> r = nodesOf(t);
        if (!r.isEmpty()) return r;
      }
    }
    return List.of();
  }

  /** Node for a satisfying part, verification case or other related element (added if missing). */
  private String elementNode(Element e) {
    if (e == null || !isProject.test(e)) return null;
    if (e instanceof Feature f && !f.getChainingFeature().isEmpty()) {
      List<Feature> chain = f.getChainingFeature();
      Feature last = chain.get(chain.size() - 1);
      String id = "R:" + Sysml.id(f);
      if (!nodes.containsKey(id)) {
        Dto.Node n = newNode(id, last, null, null, 1);
        StringBuilder path = new StringBuilder();
        for (Feature c : chain) path.append(path.length() == 0 ? "" : ".").append(c.getName());
        n.name = path.toString();
        n.doc = Sysml.doc(last);
      }
      return id;
    }
    List<String> existing = nodesOf(e);
    if (!existing.isEmpty()) return existing.get(0);
    String id = "R:" + Sysml.id(e);
    if (!nodes.containsKey(id)) newNode(id, e, null, null, 1);
    return id;
  }
}
