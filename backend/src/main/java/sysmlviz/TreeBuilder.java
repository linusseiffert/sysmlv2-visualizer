package sysmlviz;

import java.util.ArrayList;
import java.util.List;
import org.omg.sysml.lang.sysml.*;

/** Builds the navigation tree (packages, definitions, named usages) of a project. */
public final class TreeBuilder {
  private final ModelService.Snapshot snap;

  public TreeBuilder(ModelService.Snapshot snap) { this.snap = snap; }

  public List<Dto.TreeNode> build() {
    List<Dto.TreeNode> out = new ArrayList<>();
    for (Namespace root : snap.roots()) children(root, out);
    return out;
  }

  private void children(Namespace ns, List<Dto.TreeNode> out) {
    for (Element m : ns.getOwnedMember()) {
      if (!include(m)) continue;
      Dto.TreeNode n = new Dto.TreeNode();
      n.id = Sysml.id(m);
      n.name = m.getName();
      n.shortName = m.getShortName();
      n.keyword = Sysml.keyword(m);
      n.kind = Sysml.kind(m);
      n.views = Sysml.views(m);
      n.source = Sysml.source(m, snap.dir);
      if (m instanceof Namespace child) children(child, n.children);
      out.add(n);
    }
  }

  private static boolean include(Element m) {
    if (m instanceof org.omg.sysml.lang.sysml.Package) return true;
    if (m instanceof ConjugatedPortDefinition) return false;
    if (m instanceof Definition) return true;
    if (m instanceof Usage u) {
      if (u.getOwner() instanceof Connector) return false;
      if (u instanceof ConnectorAsUsage) return u.getDeclaredName() != null;
      return u.getName() != null;
    }
    return false;
  }
}
