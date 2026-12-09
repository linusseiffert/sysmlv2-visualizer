package sysmlviz;

import java.nio.file.*;
import java.util.*;
import org.eclipse.emf.common.util.TreeIterator;
import org.eclipse.emf.ecore.EObject;
import org.eclipse.emf.ecore.resource.Resource;
import org.eclipse.xtext.nodemodel.ICompositeNode;
import org.eclipse.xtext.nodemodel.util.NodeModelUtils;
import org.eclipse.xtext.resource.EObjectAtOffsetHelper;
import org.eclipse.xtext.resource.XtextResource;
import org.omg.sysml.lang.sysml.*;

/** Editor help: names for autocomplete, go to definition and hover info. */
final class EditorSupport {
  private EditorSupport() {}

  /** A name offered by autocomplete: simple name, the namespace it is a member of, kind. */
  static final class Name {
    String name, parent, keyword, kind;
    Name(String name, String parent, String keyword, String kind) {
      this.name = name;
      this.parent = parent;
      this.keyword = keyword;
      this.kind = kind;
    }
  }

  /** All named elements of the project, with the qualified name of their owner. */
  static List<Name> projectNames(ModelService.Snapshot s) {
    List<Name> out = new ArrayList<>();
    for (Resource r : s.resources.values())
      for (TreeIterator<EObject> it = r.getAllContents(); it.hasNext();) {
        EObject o = it.next();
        if (o instanceof Element e && e.getDeclaredName() != null && !(e instanceof Relationship)) add(out, e);
        if (o instanceof Element e && e.getDeclaredShortName() != null && !(e instanceof Relationship))
          out.add(new Name(e.getDeclaredShortName(), owner(e), Sysml.keyword(e), Sysml.kind(e)));
      }
    return out;
  }

  private static List<Name> libraryNames;

  /**
   * Members of the standard library packages (packages, definitions and their direct features
   * such as ISQ::mass), computed once.
   */
  static synchronized List<Name> libraryNames(ModelService.Snapshot s) {
    if (libraryNames != null) return libraryNames;
    List<Name> out = new ArrayList<>();
    for (Resource r : s.libraryResources()) {
      if (r.getContents().isEmpty() || !(r.getContents().get(0) instanceof Namespace root)) continue;
      for (Element m : root.getOwnedMember()) libraryMembers(m, out, 0);
    }
    libraryNames = out;
    return out;
  }

  private static void libraryMembers(Element e, List<Name> out, int depth) {
    if (e.getDeclaredName() == null || depth > 3) return;
    add(out, e);
    if (e instanceof org.omg.sysml.lang.sysml.Package p) {
      for (Element m : p.getOwnedMember()) libraryMembers(m, out, depth + 1);
      // public re-exports, e.g. ISQ publicly imports ISQBase::*, so ISQ::mass is valid
      for (Import imp : p.getOwnedImport()) {
        if (imp.getVisibility() != VisibilityKind.PUBLIC) continue;
        List<Element> members = imp instanceof NamespaceImport ni && ni.getImportedNamespace() != null
            ? ni.getImportedNamespace().getOwnedMember()
            : imp instanceof MembershipImport mi && mi.getImportedMembership() != null && mi.getImportedMembership().getMemberElement() != null
                ? List.of(mi.getImportedMembership().getMemberElement()) : List.of();
        for (Element m : members)
          if (m.getDeclaredName() != null) out.add(new Name(m.getDeclaredName(), p.getQualifiedName(), Sysml.keyword(m), Sysml.kind(m)));
      }
    }
  }

  private static void add(List<Name> out, Element e) {
    out.add(new Name(e.getDeclaredName(), owner(e), Sysml.keyword(e), Sysml.kind(e)));
  }

  private static String owner(Element e) {
    Element o = e.getOwner();
    while (o != null && !(o instanceof Namespace && ((Namespace) o).getDeclaredName() != null)) {
      if (o instanceof Namespace ns && ns.getOwner() == null) return null; // root namespace of a file
      o = o.getOwner();
    }
    return o == null ? null : o.getQualifiedName();
  }

  // ---------------------------------------------------------------- definition / hover

  /** Target of a reference (or the declared element) at an offset, with hover info. */
  static final class Target {
    String keyword, qualifiedName, type, doc;
    /** "project" (file is project-relative) or "library" (file is relative to the library folder). */
    String where, file;
    int offset, length;
    /** True if the offset is on a reference (not on the element's own declaration). */
    boolean reference;
  }

  static Target at(ModelService.Snapshot s, Path libraryDir, String file, int offset) {
    Resource r = s.resources.get(file);
    if (!(r instanceof XtextResource xr)) throw new HttpError(404, "no such model file: " + file);
    EObjectAtOffsetHelper helper = new EObjectAtOffsetHelper();
    EObject target = helper.resolveCrossReferencedElementAt(xr, offset);
    boolean reference = target != null;
    if (target == null) target = helper.resolveElementAt(xr, offset);
    if (!(target instanceof Element e) || target instanceof Relationship) return null;
    // a reference to a feature chain or an implied element: show what it stands for
    Target t = new Target();
    t.reference = reference;
    t.keyword = Sysml.keyword(e);
    t.qualifiedName = e.getQualifiedName() != null ? e.getQualifiedName() : e.getName();
    if (e instanceof Feature f) {
      String ty = Sysml.typeName(f, x -> true);
      String m = Sysml.multiplicity(f);
      t.type = ty == null ? m : m == null ? ty : ty + " " + m;
    }
    t.doc = Sysml.doc(e);
    ICompositeNode node = NodeModelUtils.findActualNodeFor(e);
    Resource tr = e.eResource();
    if (node != null && tr != null && tr.getURI() != null && tr.getURI().toFileString() != null) {
      Path p = Path.of(tr.getURI().toFileString()).toAbsolutePath().normalize();
      if (s.resourceSet.contains(tr) && s.dir != null && p.startsWith(s.dir)) {
        t.where = "project";
        t.file = s.dir.relativize(p).toString().replace('\\', '/');
      } else if (libraryDir != null && p.startsWith(libraryDir)) {
        t.where = "library";
        t.file = libraryDir.relativize(p).toString().replace('\\', '/');
      }
      // point at the declared name inside the declaration, not the whole element
      String text = node.getText();
      String name = e.getDeclaredName();
      int at = name == null ? -1 : indexOfName(text, name);
      t.offset = at >= 0 ? node.getOffset() + at : node.getOffset();
      t.length = at >= 0 ? name.length() + (text.charAt(at) == '\'' ? 2 : 0) : 0;
    }
    return t;
  }

  /** Position of a name in declaration text, as a whole word or quoted ('MON-01'). */
  private static int indexOfName(String text, String name) {
    int q = text.indexOf("'" + name + "'");
    int from = 0;
    while (true) {
      int i = text.indexOf(name, from);
      if (i < 0) return q;
      boolean before = i == 0 || !Character.isJavaIdentifierPart(text.charAt(i - 1));
      boolean after = i + name.length() >= text.length() || !Character.isJavaIdentifierPart(text.charAt(i + name.length()));
      if (before && after && (q < 0 || i < q)) return text.charAt(Math.max(0, i - 1)) == '\'' ? i - 1 : i;
      from = i + 1;
    }
  }

  /** A library file's text (only .sysml/.kerml files below the library folder). */
  static String libraryFile(Path libraryDir, String rel) throws java.io.IOException {
    Path p = libraryDir.resolve(rel).normalize();
    if (!p.startsWith(libraryDir) || !(rel.endsWith(".sysml") || rel.endsWith(".kerml")) || !Files.isRegularFile(p))
      throw new HttpError(404, "no such library file");
    return Files.readString(p);
  }
}
