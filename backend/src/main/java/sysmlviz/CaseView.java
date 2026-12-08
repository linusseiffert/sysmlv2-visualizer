package sysmlviz;

import java.util.*;
import org.omg.sysml.lang.sysml.*;

/**
 * Case view: use cases inside a subject boundary per subject type, actors (one per actor type)
 * associated with the use cases they take part in, «include» between use cases, and analysis /
 * verification cases as boxes with subject, actors and objective, with «verify» edges to the
 * verified requirements. Root: the whole project, a package (all cases inside it) or one case
 * (it and the use cases it includes, transitively).
 */
public final class CaseView extends ViewSupport {
  private final Set<Type> cases = new LinkedHashSet<>();

  public CaseView(ModelService.Snapshot snap) { super(snap, "case"); }

  public Dto.Diagram build(String rootId, Element root) {
    diagram.rootId = rootId;
    diagram.title = root == null ? snap.project : root.getName();
    if (root == null) for (Namespace r : snap.roots()) scan(r);
    else if (root instanceof Type t && isCase(t)) addWithIncludes(t);
    else if (root instanceof Namespace ns) scan(ns);
    for (Type c : cases) caseNode(c);
    for (Type c : cases) relations(c);
    return result();
  }

  private static boolean isCase(Element e) {
    return (e instanceof CaseDefinition || e instanceof CaseUsage) && !(e instanceof IncludeUseCaseUsage);
  }

  private void scan(Namespace ns) {
    for (Element m : ns.getOwnedMember()) {
      if (isCase(m)) cases.add((Type) m);
      else if (m instanceof org.omg.sysml.lang.sysml.Package p) scan(p);
    }
  }

  private void addWithIncludes(Type c) {
    if (!cases.add(c)) return;
    for (Feature f : c.getFeature())
      if (f instanceof IncludeUseCaseUsage inc && isProject.test(f)) {
        Type target = includedCase(inc);
        if (target != null) addWithIncludes(target);
      }
  }

  /** The use case definition an include refers to (or the included usage itself). */
  private Type includedCase(IncludeUseCaseUsage inc) {
    UseCaseUsage u = inc.getUseCaseIncluded();
    if (u == null) return null;
    if (u != inc && isProject.test(u)) return u;
    UseCaseDefinition d = u.getUseCaseDefinition();
    return d != null && isProject.test(d) ? d : null;
  }

  // ---------------------------------------------------------------- nodes

  private static Usage subject(Type c) {
    if (c instanceof CaseDefinition d) return d.getSubjectParameter();
    if (c instanceof CaseUsage u) return u.getSubjectParameter();
    return null;
  }

  private static List<PartUsage> actors(Type c) {
    if (c instanceof CaseDefinition d) return d.getActorParameter();
    if (c instanceof CaseUsage u) return u.getActorParameter();
    return List.of();
  }

  private static RequirementUsage objective(Type c) {
    if (c instanceof CaseDefinition d) return d.getObjectiveRequirement();
    if (c instanceof CaseUsage u) return u.getObjectiveRequirement();
    return null;
  }

  private String subjectKey(Usage s) {
    String t = Sysml.typeName(s, isProject);
    return t != null ? t : s.getName();
  }

  private void caseNode(Type c) {
    boolean useCase = c instanceof UseCaseDefinition || c instanceof UseCaseUsage;
    Usage subject = subject(c);
    String parent = null;
    if (useCase && subject != null && subjectKey(subject) != null) {
      String sid = "S:" + subjectKey(subject);
      if (!nodes.containsKey(sid)) {
        Dto.Node s = newNode(sid, subject, null, null, 0);
        s.kind = "subject";
        s.keyword = "subject";
        s.container = true;
        s.inherited = false;
        s.reference = false;
        s.multiplicity = null;
        s.doc = null;
      }
      parent = sid;
    }
    Dto.Node n = newNode(Sysml.id(c), c, parent, parent, parent == null ? 0 : 1);
    RequirementUsage obj = objective(c);
    String objDoc = obj == null ? null : Sysml.doc(obj);
    if (useCase) {
      if (objDoc != null) n.doc = (n.doc == null ? "" : n.doc + "\n\n") + "Objective: " + objDoc;
    } else {
      if (subject != null) line(n, "subject", featureText(subject), subject, false);
      for (PartUsage a : actors(c)) line(n, "actors", featureText(a), a, false);
      if (obj != null) line(n, "objective", objDoc != null ? shorten(objDoc) : obj.getName() != null ? obj.getName() : "objective", obj, false);
    }
  }

  private static String shorten(String s) {
    String one = s.replaceAll("\\s+", " ");
    return one.length() > 60 ? one.substring(0, 57) + "…" : one;
  }

  // ---------------------------------------------------------------- edges

  private void relations(Type c) {
    String cid = Sysml.id(c);
    if (c instanceof UseCaseDefinition || c instanceof UseCaseUsage) {
      for (PartUsage a : actors(c)) {
        if (!isProject.test(a) || a.getOwningType() != c && inheritedFromIncluded(a)) continue;
        String key = Sysml.typeName(a, isProject);
        if (key == null) key = a.getName();
        if (key == null) continue;
        String aid = "A:" + key;
        if (!nodes.containsKey(aid)) {
          Dto.Node an = newNode(aid, a, null, null, 0);
          an.kind = "actor";
          an.keyword = "actor";
          an.name = key;
          an.type = null;
          an.multiplicity = null;
          an.doc = null;
          for (Type t : a.getType()) if (isProject.test(t)) { an.elementId = Sysml.id(t); an.doc = Sysml.doc(t); an.source = Sysml.source(t, snap.dir); break; }
        }
        edge("association", aid, cid, a, null);
      }
    }
    for (Feature f : c.getOwnedFeature()) {
      if (f instanceof IncludeUseCaseUsage inc) {
        Type target = includedCase(inc);
        if (target != null && nodes.containsKey(Sysml.id(target))) edge("include", cid, Sysml.id(target), inc, null);
      }
    }
    List<RequirementUsage> verified = c instanceof VerificationCaseDefinition d ? d.getVerifiedRequirement()
        : c instanceof VerificationCaseUsage u ? u.getVerifiedRequirement() : List.of();
    for (RequirementUsage r : verified) {
      Element target = r;
      for (Type t : r.getType()) if (t instanceof RequirementDefinition && isProject.test(t)) target = t;
      Feature ref = Sysml.referent(r);
      if (ref instanceof RequirementUsage ru && ref != r && isProject.test(ref)) target = ru;
      String rid = Sysml.id(target);
      if (!nodes.containsKey(rid)) newNode(rid, target, null, null, 0);
      edge("verify", cid, rid, r, null);
    }
    if (c instanceof Definition d)
      for (Subclassification s : d.getOwnedSubclassification()) {
        Classifier sup = s.getSuperclassifier();
        if (sup != null && nodes.containsKey(Sysml.id(sup))) edge("specialization", cid, Sysml.id(sup), s, null);
      }
    if (c instanceof Usage u)
      for (Type t : u.getType())
        if (nodes.containsKey(Sysml.id(t))) edge("typing", cid, Sysml.id(t), u, null);
  }

  /** Actors only bound in an include ("actor :>> operator = ...") belong to the included case. */
  private static boolean inheritedFromIncluded(PartUsage a) {
    return a.getOwningType() instanceof IncludeUseCaseUsage;
  }
}
